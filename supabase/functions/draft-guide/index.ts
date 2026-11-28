import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

const N8N_TIMEOUT_MS = 90_000;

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

function extractErrorMessage(value: unknown, depth = 0): { code?: string; message?: string } {
  if (depth > 4 || value == null) return {};
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractErrorMessage(item, depth + 1);
      if (found.message || found.code) return found;
    }
    return {};
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const okVal = obj.ok;
    const msg =
      typeof obj.message === 'string' && obj.message.trim()
        ? obj.message.trim()
        : typeof obj.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : undefined;
    const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : undefined;
    if (okVal === false || msg || code) {
      return { code, message: msg };
    }
    for (const key of ['data', 'json', 'body', 'result', 'payload']) {
      if (key in obj) {
        const nested = extractErrorMessage(obj[key], depth + 1);
        if (nested.message || nested.code) return nested;
      }
    }
  }
  return {};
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
  if (!authHeader) {
    return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey);

  let batchId = '';

  const logRunSafe = async (row: Record<string, unknown>) => {
    try {
      await serviceClient.from('ai_runs').insert(row);
    } catch {
      // Never mask primary error if telemetry table logging fails
    }
  };

  try {
    const body = await req.json().catch(() => ({}));
    batchId = String(body.batch_id ?? '').trim();
    const redraftReason = body.redraft_reason ? String(body.redraft_reason).trim() : null;
    if (!batchId) {
      return jsonResponse({ ok: false, code: 'details_missing', message: 'Batch ID is required.' }, 400);
    }

    // 1. Verify farmer authentication & batch ownership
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
      .select('*, product:products(*), farm:farms(*), photos:batch_photos(*)')
      .eq('id', batchId)
      .maybeSingle();

    if (!batch || !profile || batch.farm?.owner_profile_id !== profile.id) {
      return jsonResponse(
        { ok: false, code: 'not_allowed', message: 'Only the farm owner can draft a guide for this batch.' },
        403
      );
    }

    // 2. Validate required batch details and photos (non-destructive)
    const photos = (batch.photos ?? []) as Array<{
      id: string;
      storage_path: string;
      photo_quality: string;
      is_primary: boolean;
    }>;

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

    // 3. Load server-side n8n Expectation Guide webhook config
    const webhookUrl =
      Deno.env.get('N8N_DRAFT_GUIDE_WEBHOOK_URL')?.trim() ||
      Deno.env.get('N8N_GUIDE_WEBHOOK_URL')?.trim() ||
      Deno.env.get('N8N_WEBHOOK_URL')?.trim();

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

    const workflowToken =
      Deno.env.get('N8N_WORKFLOW_TOKEN')?.trim() ||
      Deno.env.get('N8N_DRAFT_GUIDE_TOKEN')?.trim() ||
      '';

    // Read-only version context so n8n can maintain version history without duplicates
    const { data: existingGuides } = await serviceClient
      .from('expectation_guides')
      .select('id, version, status')
      .eq('batch_id', batchId)
      .order('version', { ascending: false });

    const maxVersion = existingGuides?.[0]?.version ?? 0;
    const prevDraft = (existingGuides ?? []).find((g) => g.status === 'draft') ?? null;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (workflowToken) {
      headers['X-Workflow-Token'] = workflowToken;
    }

    const n8nPayload = {
      source: 'supabase-edge-function',
      batch_id: batchId,
      batch_code: batch.batch_code,
      farm_id: batch.farm_id,
      product_id: batch.product_id,
      farmer_profile_id: profile.id,
      redraft_reason: redraftReason,
      previous_draft_guide_id: prevDraft?.id ?? null,
      existing_max_version: maxVersion,
      next_version: maxVersion + 1,
      requested_at: new Date().toISOString(),
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), N8N_TIMEOUT_MS);

    let n8nRes: Response;
    try {
      n8nRes = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(n8nPayload),
        signal: controller.signal,
      });
    } catch (fetchErr) {
      const isTimeout = fetchErr instanceof Error && fetchErr.name === 'AbortError';
      await logRunSafe({
        workflow_name: 'expectation_guide',
        entity_type: 'batch',
        entity_id: batchId,
        model: 'n8n',
        status: 'failed',
        error_code: isTimeout ? 'n8n_timeout' : 'n8n_unreachable',
        latency_ms: Date.now() - startedAt,
      });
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
    let parsedJson: unknown = null;
    if (rawText.trim()) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        parsedJson = null;
      }
    }

    const n8nFlagFalse =
      Boolean(
        parsedJson &&
          typeof parsedJson === 'object' &&
          !Array.isArray(parsedJson) &&
          (parsedJson as { ok?: unknown }).ok === false
      );

    if (!n8nRes.ok || n8nFlagFalse) {
      const extractedErr = extractErrorMessage(parsedJson);
      await logRunSafe({
        workflow_name: 'expectation_guide',
        entity_type: 'batch',
        entity_id: batchId,
        model: 'n8n',
        status: 'failed',
        error_code: extractedErr.code || `n8n_http_${n8nRes.status}`,
        latency_ms: Date.now() - startedAt,
      });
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

    // 4. Locate the draft guide saved in Supabase by n8n (read-only lookup)
    let resolvedGuideId = extractGuideId(parsedJson);
    if (!resolvedGuideId) {
      const { data: latestDraft } = await serviceClient
        .from('expectation_guides')
        .select('id, version')
        .eq('batch_id', batchId)
        .eq('status', 'draft')
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestDraft && (!prevDraft || latestDraft.id !== prevDraft.id || latestDraft.version > maxVersion)) {
        resolvedGuideId = latestDraft.id;
      } else if (latestDraft) {
        resolvedGuideId = latestDraft.id;
      }
    }

    return jsonResponse({
      ok: true,
      guide_id: resolvedGuideId ?? undefined,
    });
  } catch (err) {
    await logRunSafe({
      workflow_name: 'expectation_guide',
      entity_type: 'batch',
      entity_id: batchId || null,
      model: 'n8n',
      status: 'failed',
      error_code: String(err),
      latency_ms: Date.now() - startedAt,
    });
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
