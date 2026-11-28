import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const N8N_TIMEOUT_MS = 90_000;
const MAX_MULTIPART_PHOTOS = 4;
const ALLOWED_SAVED_GUIDE_STATUSES = ['draft', 'pending_review'] as const;

function parseJsonSafe(raw: string): unknown {
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function extractGuideId(value: unknown, depth = 0): string | null {
  if (depth > 4 || value == null) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractGuideId(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.guide_id === 'string' && obj.guide_id.trim()) return obj.guide_id.trim();
    if (typeof obj.guideId === 'string' && obj.guideId.trim()) return obj.guideId.trim();
    for (const key of ['data', 'json', 'body', 'result', 'payload']) {
      if (key in obj) {
        const found = extractGuideId(obj[key], depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

function extractErrorMessage(value: unknown, depth = 0): { okFalse?: boolean; code?: string; message?: string } {
  if (depth > 4 || value == null) return {};
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractErrorMessage(item, depth + 1);
      if (found.okFalse || found.message || found.code) return found;
    }
    return {};
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const okFalse = obj.ok === false || obj.success === false;
    const msg =
      typeof obj.message === 'string' && obj.message.trim()
        ? obj.message.trim()
        : typeof obj.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : undefined;
    const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : undefined;
    if (okFalse || msg || code) {
      return { okFalse, code, message: msg };
    }
    for (const key of ['data', 'json', 'body', 'result', 'payload']) {
      if (key in obj) {
        const nested = extractErrorMessage(obj[key], depth + 1);
        if (nested.okFalse || nested.message || nested.code) return nested;
      }
    }
  }
  return {};
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      { ok: false, code: 'method_not_allowed', message: 'Only POST requests are supported.' },
      405
    );
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey);

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const batchId = String(body.batch_id ?? '').trim();
    const redraftReason =
      typeof body.redraft_reason === 'string' && body.redraft_reason.trim()
        ? body.redraft_reason.trim()
        : '';

    if (!batchId) {
      return jsonResponse(
        { ok: false, code: 'details_missing', message: 'Batch ID is required.' },
        400
      );
    }

    // 1. Verify farmer authentication & batch ownership
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);
    }

    const { data: profile } = await userClient
      .from('profiles')
      .select('id, role')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    const { data: batch, error: batchErr } = await userClient
      .from('batches')
      .select('*, product:products(*), farm:farms(*), photos:batch_photos(*)')
      .eq('id', batchId)
      .maybeSingle();

    if (batchErr) {
      return jsonResponse(
        { ok: false, code: 'batch_lookup_failed', message: batchErr.message || 'Could not load batch.' },
        500
      );
    }

    const batchFarm = Array.isArray(batch?.farm) ? batch.farm[0] : batch?.farm;
    const batchProduct = Array.isArray(batch?.product) ? batch.product[0] : batch?.product;

    if (!batch || !profile || profile.role !== 'farmer' || batchFarm?.owner_profile_id !== profile.id) {
      return jsonResponse(
        {
          ok: false,
          code: 'not_allowed',
          message: 'Only the farm owner can draft a guide for this batch.',
        },
        403
      );
    }

    // 2. Non-destructive validation of batch details & photos (never modifies batch status)
    const photos = (batch.photos ?? []) as Array<{
      id: string;
      storage_path: string;
      photo_quality: string;
      is_primary: boolean;
      created_at?: string;
    }>;

    const hasBlurry = photos.some(
      (p) => p.photo_quality === 'blurry' || p.photo_quality === 'insufficient'
    );
    if (hasBlurry) {
      return jsonResponse(
        {
          ok: false,
          code: 'photo_blurry',
          message: 'This photo is blurry. Please take it again in daylight.',
        },
        400
      );
    }

    const validPhotos = photos
      .filter((p) => typeof p.storage_path === 'string' && p.storage_path.trim().length > 0)
      .sort((a, b) => {
        if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
        return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
      })
      .slice(0, MAX_MULTIPART_PHOTOS);

    if (!batch.harvest_date || batch.stock_qty == null || !batch.price || validPhotos.length < 2) {
      return jsonResponse(
        {
          ok: false,
          code: 'details_missing',
          message: 'Please provide harvest date, stock, price, and at least 2 clear photos.',
        },
        400
      );
    }

    // 3. Load server-side n8n webhook URL and existing auth secret
    const webhookUrl = Deno.env.get('N8N_DRAFT_GUIDE_WEBHOOK_URL')?.trim() || '';
    if (!webhookUrl) {
      return jsonResponse(
        {
          ok: false,
          code: 'n8n_not_configured',
          message:
            'The n8n Expectation Guide workflow webhook is not configured yet. Please set N8N_DRAFT_GUIDE_WEBHOOK_URL in Supabase Edge Function Secrets.',
        },
        503
      );
    }

    const workflowToken = Deno.env.get('N8N_FARMERWORKFLOW_TOKEN')?.trim() || '';
    if (!workflowToken) {
      return jsonResponse(
        {
          ok: false,
          code: 'n8n_token_missing',
          message:
            'The n8n authentication token secret (N8N_FARMERWORKFLOW_TOKEN) is not configured in Supabase Edge Function Secrets.',
        },
        503
      );
    }

    // 4. Download photo binaries from existing `batch-photos` bucket and construct FormData
    const formData = new FormData();
    formData.append('batch_id', String(batch.id));
    formData.append('farm_id', String(batch.farm_id));
    formData.append('product_id', String(batch.product_id));
    formData.append('batch_code', String(batch.batch_code ?? ''));
    formData.append('harvest_date', String(batch.harvest_date ?? ''));
    formData.append('available_from_date', String(batch.available_from ?? ''));
    formData.append('quantity', batch.stock_qty != null ? String(batch.stock_qty) : '');
    formData.append('unit', String(batchProduct?.unit ?? ''));
    formData.append('farmer_notes', String(batch.farmer_notes ?? ''));
    formData.append('product_name', String(batchProduct?.name ?? ''));
    formData.append('redraft_reason', redraftReason);

    for (let i = 0; i < validPhotos.length; i += 1) {
      const photo = validPhotos[i];
      const { data: blob, error: downloadErr } = await serviceClient.storage
        .from('batch-photos')
        .download(photo.storage_path);

      if (downloadErr || !blob || blob.size === 0) {
        return jsonResponse(
          {
            ok: false,
            code: 'photo_download_failed',
            message:
              downloadErr?.message ||
              `Could not read uploaded photo ${i + 1} from batch-photos storage. Please check your photos and retry.`,
          },
          502
        );
      }

      const rawName = photo.storage_path.split('/').pop()?.trim() || `photo_${i}.jpg`;
      formData.append(`photos${i}`, blob, rawName);
    }

    // 5. Snapshot existing guides before invoking n8n so old drafts can never be mistaken for new ones
    const { data: preGuides, error: preLookupErr } = await serviceClient
      .from('expectation_guides')
      .select('id, version, status')
      .eq('batch_id', batchId);

    if (preLookupErr) {
      return jsonResponse(
        {
          ok: false,
          code: 'guide_lookup_failed',
          message: preLookupErr.message || 'Could not inspect existing guide versions.',
        },
        500
      );
    }

    const preExistingIds = new Set((preGuides ?? []).map((g) => g.id));
    const maxVersionBefore = (preGuides ?? []).reduce(
      (max, g) => Math.max(max, Number(g.version ?? 0)),
      0
    );

    // 6. Invoke existing n8n Expectation Guide workflow with multipart/form-data
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), N8N_TIMEOUT_MS);

    let n8nRes: Response;
    try {
      n8nRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'REALROOTS-EX-TOKEN': workflowToken,
        },
        body: formData,
        signal: controller.signal,
      });
    } catch (fetchErr) {
      const isTimeout = fetchErr instanceof Error && fetchErr.name === 'AbortError';
      return jsonResponse(
        {
          ok: false,
          code: isTimeout ? 'n8n_timeout' : 'n8n_unreachable',
          message: isTimeout
            ? 'The n8n Expectation Guide workflow timed out. Your batch is saved—please retry in a moment.'
            : 'Could not reach the n8n Expectation Guide workflow. Your batch is saved—please try again.',
        },
        isTimeout ? 504 : 502
      );
    } finally {
      clearTimeout(timeoutId);
    }

    const rawText = await n8nRes.text();
    const parsedJson = parseJsonSafe(rawText);
    const extractedErr = extractErrorMessage(parsedJson);

    if (!n8nRes.ok || extractedErr.okFalse) {
      return jsonResponse(
        {
          ok: false,
          code: extractedErr.code || 'n8n_failed',
          message:
            extractedErr.message ||
            'The n8n Expectation Guide workflow could not generate a draft right now. Please try again.',
        },
        n8nRes.status >= 400 ? n8nRes.status : 502
      );
    }

    // 7. Identify ONLY the newly created guide for this batch (supporting draft & pending_review)
    const explicitGuideId = extractGuideId(parsedJson);
    let verifiedGuide: { id: string; batch_id: string; version: number; status: string } | null = null;

    if (explicitGuideId) {
      const { data: matched, error: matchedErr } = await serviceClient
        .from('expectation_guides')
        .select('id, batch_id, version, status')
        .eq('id', explicitGuideId)
        .eq('batch_id', batchId)
        .maybeSingle();

      if (matchedErr) {
        return jsonResponse(
          {
            ok: false,
            code: 'guide_lookup_failed',
            message: matchedErr.message || 'Could not verify the generated Expectation Guide.',
          },
          500
        );
      }

      if (!matched) {
        return jsonResponse(
          {
            ok: false,
            code: 'guide_not_saved',
            message:
              'The workflow responded with a guide ID, but no matching guide exists in Supabase for this batch.',
          },
          502
        );
      }

      const normalizedStatus = String(matched.status ?? '').trim().toLowerCase();
      if (
        !ALLOWED_SAVED_GUIDE_STATUSES.includes(
          normalizedStatus as (typeof ALLOWED_SAVED_GUIDE_STATUSES)[number]
        )
      ) {
        return jsonResponse(
          {
            ok: false,
            code: 'invalid_guide_status',
            message: `Retrieved guide has status "${matched.status}" instead of "draft" or "pending_review".`,
          },
          502
        );
      }

      if (preExistingIds.has(matched.id) && Number(matched.version ?? 0) <= maxVersionBefore) {
        return jsonResponse(
          {
            ok: false,
            code: 'stale_guide_returned',
            message:
              'The workflow returned an older guide instead of a newly created draft. Please retry.',
          },
          409
        );
      }

      verifiedGuide = matched;
    } else {
      const { data: postGuides, error: postLookupErr } = await serviceClient
        .from('expectation_guides')
        .select('id, batch_id, version, status, created_at')
        .eq('batch_id', batchId)
        .in('status', [...ALLOWED_SAVED_GUIDE_STATUSES])
        .order('version', { ascending: false })
        .order('created_at', { ascending: false });

      if (postLookupErr) {
        return jsonResponse(
          {
            ok: false,
            code: 'guide_lookup_failed',
            message: postLookupErr.message || 'Could not look up the newly saved Expectation Guide.',
          },
          500
        );
      }

      const newCandidates = (postGuides ?? []).filter(
        (g) => !preExistingIds.has(g.id) || Number(g.version ?? 0) > maxVersionBefore
      );

      if (newCandidates.length === 0) {
        return jsonResponse(
          {
            ok: false,
            code: 'guide_not_saved',
            message:
              'The n8n workflow responded, but no new draft Expectation Guide was saved for this batch. Please try again.',
          },
          502
        );
      }

      if (newCandidates.length > 1) {
        return jsonResponse(
          {
            ok: false,
            code: 'ambiguous_guide_created',
            message:
              'Multiple new draft guides were created concurrently for this batch, so the result could not be matched safely. Please refresh and review your guide versions.',
          },
          409
        );
      }

      verifiedGuide = newCandidates[0];
    }

    // The batch's linked product is authoritative; never trust a product name returned by n8n.
    const canonicalProductName = String(batchProduct?.name ?? '').trim();
    if (!canonicalProductName) {
      return jsonResponse(
        { ok: false, code: 'product_lookup_failed', message: 'Could not resolve the product linked to this batch.' },
        500
      );
    }

    // Re-save draft_text explicitly after n8n completes. This invokes the database
    // synchronisation trigger even if n8n inserted the row first and populated
    // structured columns later (or inserted content_json as NULL).
    const { data: guideBeforeSync, error: guideBeforeSyncErr } = await serviceClient
      .from('expectation_guides')
      .select('draft_text')
      .eq('id', verifiedGuide.id)
      .eq('batch_id', batchId)
      .maybeSingle();

    if (guideBeforeSyncErr || !guideBeforeSync) {
      return jsonResponse(
        { ok: false, code: 'guide_content_lookup_failed', message: guideBeforeSyncErr?.message || 'Could not read the saved Expectation Guide content.' },
        500
      );
    }

    const { error: productSyncErr } = await serviceClient
      .from('expectation_guides')
      .update({
        product_name: canonicalProductName,
        draft_text: guideBeforeSync.draft_text,
      })
      .eq('id', verifiedGuide.id)
      .eq('batch_id', batchId);

    if (productSyncErr) {
      return jsonResponse(
        { ok: false, code: 'guide_product_sync_failed', message: 'The guide was generated but its product link and structured sections could not be synchronised. Please retry.' },
        500
      );
    }

    // Verify all six shopper-facing sections before telling the farmer generation
    // succeeded. The database trigger extracts these from the saved guide text.
    const { data: syncedGuide, error: syncedGuideErr } = await serviceClient
      .from('expectation_guides')
      .select('id, batch_id, status, content_json, comparison_summary, storage_instructions')
      .eq('id', verifiedGuide.id)
      .eq('batch_id', batchId)
      .maybeSingle();

    if (syncedGuideErr || !syncedGuide) {
      return jsonResponse(
        { ok: false, code: 'guide_verification_failed', message: syncedGuideErr?.message || 'Could not verify the saved Expectation Guide sections.' },
        500
      );
    }

    const guideContent = (syncedGuide.content_json ?? {}) as Record<string, unknown>;
    const hasText = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
    const hasVariations = Array.isArray(guideContent.what_to_expect) &&
      guideContent.what_to_expect.some((item) => typeof item === 'string' && item.trim().length > 0);
    const missingSections = [
      !hasText(guideContent.looks_like) ? 'What this batch looks like' : null,
      !hasVariations ? 'Normal variation' : null,
      !hasText(guideContent.freshness) ? 'Freshness' : null,
      !hasText(syncedGuide.storage_instructions) ? 'Storage' : null,
      !hasText(syncedGuide.comparison_summary) ? 'This batch vs store look' : null,
      !hasText(guideContent.what_to_know) ? 'What to know' : null,
    ].filter((section): section is string => Boolean(section));

    if (missingSections.length > 0) {
      return jsonResponse(
        {
          ok: false,
          code: 'guide_sections_incomplete',
          message: `The Expectation Guide was saved, but these sections are missing: ${missingSections.join(', ')}. Please regenerate the guide or review the n8n Expectation Guide workflow output.`,
          guide_id: syncedGuide.id,
          batch_id: syncedGuide.batch_id,
          missing_sections: missingSections,
        },
        422
      );
    }

    return jsonResponse({
      ok: true,
      guide_id: syncedGuide.id,
      batch_id: syncedGuide.batch_id,
      status: syncedGuide.status,
      sections_verified: true,
    });
  } catch {
    return jsonResponse(
      {
        ok: false,
        code: 'draft_failed',
        message: 'Could not trigger the n8n Expectation Guide workflow right now. Please try again.',
      },
      500
    );
  }
});
