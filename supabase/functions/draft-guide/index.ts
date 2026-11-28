import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callModel, ImageInput } from '../_shared/ai.ts';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

const FORBIDDEN_CERT = /\b(certified|certification)\b/gi;
const FORBIDDEN_HEALTH = /\b(healthy|cure|immunity|nutritious|detox|medicine)\b/gi;
const FORBIDDEN_GUARANTEE = /\b(guaranteed|always fresh)\b/gi;

function checkSafetyPost(payload: {
  what_to_expect?: string[];
  looks_like?: string;
  comparison_summary?: string;
  shelf_life_days?: unknown;
  storage_instructions?: string;
  what_to_know?: string;
}): string | null {
  const combined = [
    ...(payload.what_to_expect ?? []),
    payload.looks_like ?? '',
    payload.comparison_summary ?? '',
    payload.storage_instructions ?? '',
    payload.what_to_know ?? '',
  ].join(' ');

  if (FORBIDDEN_CERT.test(combined)) return 'Contains certification wording';
  if (FORBIDDEN_HEALTH.test(combined)) return 'Contains health or medical wording';
  if (FORBIDDEN_GUARANTEE.test(combined)) return 'Contains guarantee wording';

  const days = Number(payload.shelf_life_days);
  if (!Number.isInteger(days) || days < 1 || days > 30) {
    return 'Invalid shelf_life_days';
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const startedAt = Date.now();
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey);

  try {
    const body = await req.json().catch(() => ({}));
    const batchId = String(body.batch_id ?? '').trim();
    const redraftReason = body.redraft_reason ? String(body.redraft_reason).trim() : null;
    if (!batchId) {
      return jsonResponse({ ok: false, code: 'details_missing', message: 'Batch ID is required.' }, 400);
    }

    const { data: userData } = await userClient.auth.getUser();
    if (!userData.user) {
      return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);
    }

    const { data: profile } = await userClient
      .from('profiles')
      .select('id, role')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    const { data: batch } = await userClient
      .from('batches')
      .select(`*, product:products(*), farm:farms(*), photos:batch_photos(*)`)
      .eq('id', batchId)
      .maybeSingle();

    if (!batch || !profile || batch.farm?.owner_profile_id !== profile.id) {
      return jsonResponse({ ok: false, code: 'not_allowed', message: 'Only the farm owner can draft a guide for this batch.' }, 403);
    }

    const photos = (batch.photos ?? []) as Array<{
      id: string;
      storage_path: string;
      photo_quality: string;
      is_primary: boolean;
    }>;

    // 1. Validate batch details and photos
    const hasBlurry = photos.some((p) => p.photo_quality === 'blurry' || p.photo_quality === 'insufficient');
    if (hasBlurry) {
      await serviceClient.from('batches').update({ status: 'needs_attention' }).eq('id', batchId);
      return jsonResponse({
        ok: false,
        code: 'photo_blurry',
        message: 'This photo is blurry. Please take it again in daylight.',
      });
    }

    if (!batch.harvest_date || batch.stock_qty == null || !batch.price || photos.length < 2) {
      await serviceClient.from('batches').update({ status: 'needs_attention' }).eq('id', batchId);
      return jsonResponse({
        ok: false,
        code: 'details_missing',
        message: 'Please provide harvest date, stock, price, and at least 2 clear photos.',
      });
    }

    // 2. Download photos with service client and fetch supermarket standard
    const images: ImageInput[] = [];
    for (const p of photos.slice(0, 4)) {
      const { data: blob } = await serviceClient.storage.from('batch-photos').download(p.storage_path);
      if (blob) {
        const buf = new Uint8Array(await blob.arrayBuffer());
        images.push({
          base64: toBase64(buf),
          mimeType: blob.type || 'image/jpeg',
        });
      }
    }

    const { data: std } = await userClient
      .from('supermarket_standards')
      .select('standard_text')
      .eq('product_id', batch.product_id)
      .eq('active', true)
      .maybeSingle();

    const produceName = batch.product?.name ?? 'Produce';
    const unit = batch.product?.unit ?? 'kg';
    const storeLook = std?.standard_text ?? 'Uniform retail reference look.';

    const systemPrompt = `You write Expectation Guides for small local organic farms on Real Roots.
Rules:
- Describe only what the photos and details support; never invent dates, origin, varieties or facts.
- If something is missing write "Not listed".
- Compare against the store-look reference and explain uniformity differences without implying a defect.
- List normal variation only when evidenced (shape, size, colour, soil).
- Shelf life is one typical whole number of days under the stated storage and must never read like a guarantee.
- No organic-certification claims and no health or medical claims.
- Use plain, short sentences for a reader with limited English.
- First judge whether the photos are clear and actually show ${produceName}; if blurry set photo_check.ok=false and reason="blurry"; if unrelated set photo_check.ok=false and reason="irrelevant".

Output JSON schema:
{
  "photo_check": { "ok": true, "reason": "ok" },
  "what_to_expect": ["3 to 5 short bullets"],
  "looks_like": "short plain description",
  "comparison_summary": "one calm sentence comparing this batch to Store look without implying a defect",
  "shelf_life_days": 5,
  "storage_instructions": "short plain storage advice",
  "what_to_know": "one short helpful note about normal variation"
}`;

    const userPrompt = `Produce: ${produceName} (sold per ${unit})
Harvest date: ${batch.harvest_date}
Farmer notes: ${batch.farmer_notes || 'Not listed'}
Store-look reference: ${storeLook}
${redraftReason ? `Farmer redraft request: ${redraftReason}` : ''}`;

    const mockBuilder = () => ({
      photo_check: { ok: true, reason: 'ok' },
      what_to_expect: [
        'Natural variation in size and shape is normal for this harvest.',
        'Minor surface marks or light soil traces may be visible.',
        batch.farmer_notes ? batch.farmer_notes : 'Freshly harvested in small batches.',
      ],
      looks_like: `This ${produceName.toLowerCase()} batch shows natural farm variation in shape and surface.`,
      comparison_summary: `This batch may show more natural variation than the uniform retail reference for ${produceName}.`,
      shelf_life_days: unit === 'bunch' ? 3 : 7,
      storage_instructions:
        unit === 'bunch'
          ? 'Refrigerate and keep leaves dry in a breathable bag.'
          : 'Refrigerate in a breathable bag or container.',
      what_to_know: 'Estimated freshness is typical and depends on home storage.',
    });

    let result = await callModel<{
      photo_check?: { ok?: boolean; reason?: string };
      what_to_expect?: string[];
      looks_like?: string;
      comparison_summary?: string;
      shelf_life_days?: number;
      storage_instructions?: string;
      what_to_know?: string;
    }>({
      system: systemPrompt,
      user: userPrompt,
      images,
      json: true,
      mockBuilder,
    });

    // Check photo validation from vision model
    if (result.data.photo_check && result.data.photo_check.ok === false) {
      const reason = String(result.data.photo_check.reason ?? '').toLowerCase();
      await serviceClient.from('batches').update({ status: 'needs_attention' }).eq('id', batchId);
      if (reason.includes('blur')) {
        return jsonResponse({
          ok: false,
          code: 'photo_blurry',
          message: 'This photo is blurry. Please take it again in daylight.',
        });
      }
      return jsonResponse({
        ok: false,
        code: 'photo_irrelevant',
        message: `These photos do not clearly show ${produceName}. Please upload clear photos of this batch.`,
      });
    }

    // 4. Server post-check with 1 retry if forbidden words appear
    let safetyIssue = checkSafetyPost(result.data);
    if (safetyIssue && !result.isMock) {
      result = await callModel({
        system: systemPrompt,
        user: `${userPrompt}\n\nSTRICT CORRECTION: Remove any certification, health, medical, or guarantee words (${safetyIssue}). Return valid JSON with integer shelf_life_days between 1 and 30.`,
        images,
        json: true,
        mockBuilder,
      });
      safetyIssue = checkSafetyPost(result.data);
      if (safetyIssue) {
        result = { data: mockBuilder(), model: 'mock', isMock: true };
      }
    }

    // 5. Insert draft guide
    const { data: existingGuides } = await serviceClient
      .from('expectation_guides')
      .select('id, version, status')
      .eq('batch_id', batchId)
      .order('version', { ascending: false });

    const maxVersion = existingGuides?.[0]?.version ?? 0;
    const prevDraft = (existingGuides ?? []).find((g) => g.status === 'draft');

    if (prevDraft) {
      await serviceClient
        .from('expectation_guides')
        .update({ status: 'superseded' })
        .eq('id', prevDraft.id);
      await serviceClient.from('guide_approvals').insert({
        guide_id: prevDraft.id,
        reviewer_profile_id: profile.id,
        action: 'redraft_requested',
        comment: redraftReason || 'Farmer requested a new draft.',
      });
    }

    const shelfDays = Math.min(30, Math.max(1, Math.round(Number(result.data.shelf_life_days ?? 5))));
    const storageInst = String(result.data.storage_instructions || 'Refrigerate in a breathable bag or container.');
    const bullets = Array.isArray(result.data.what_to_expect)
      ? result.data.what_to_expect.map(String).slice(0, 5)
      : ['Natural size and shape variation may occur.'];
    const looksLike = String(result.data.looks_like || 'Natural variation is visible.');
    const compSummary = String(
      result.data.comparison_summary ||
        `This batch may show more natural variation than the uniform retail reference for ${produceName}.`
    );
    const whatToKnow = String(result.data.what_to_know || 'Typical freshness depends on storage.');

    const contentJson = {
      what_to_expect: bullets,
      looks_like: looksLike,
      storage: storageInst,
      shelf_life_days: shelfDays,
      what_to_know: whatToKnow,
      important_note: 'Appearance and freshness guidance only; not an organic certification or health claim.',
    };

    const draftText = `${looksLike} ${bullets.join(' ')} ${storageInst} Typical shelf life: about ${shelfDays} days.`;

    const { data: insertedGuide, error: insGuideErr } = await serviceClient
      .from('expectation_guides')
      .insert({
        batch_id: batchId,
        version: maxVersion + 1,
        status: 'draft',
        content_json: contentJson,
        draft_text: draftText,
        comparison_summary: compSummary,
        shelf_life_days: shelfDays,
        storage_instructions: storageInst,
        generated_by_model: result.model,
        generated_at: new Date().toISOString(),
        redraft_reason: redraftReason,
        previous_guide_id: prevDraft?.id ?? null,
      })
      .select('id')
      .single();

    if (insGuideErr) throw insGuideErr;

    await serviceClient.from('ai_runs').insert({
      workflow_name: 'expectation_guide',
      entity_type: 'guide',
      entity_id: insertedGuide.id,
      model: result.model,
      status: 'succeeded',
      input_reference: { batch_id: batchId, redraft_reason: redraftReason },
      output_reference: { guide_id: insertedGuide.id, version: maxVersion + 1 },
      latency_ms: Date.now() - startedAt,
    });

    return jsonResponse({ ok: true, guide_id: insertedGuide.id });
  } catch (err) {
    await serviceClient.from('ai_runs').insert({
      workflow_name: 'expectation_guide',
      entity_type: 'batch',
      status: 'failed',
      error_code: String(err),
      latency_ms: Date.now() - startedAt,
    });
    return jsonResponse({ ok: false, code: 'draft_failed', message: 'Could not draft guide right now.' }, 500);
  }
});
