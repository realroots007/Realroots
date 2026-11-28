import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

const N8N_TIMEOUT_MS = 60_000;
const MAX_FEEDBACK_LENGTH = 2000;

type FarmerDecisionAction = 'APPROVE' | 'REQUEST_CHANGES';

const APPROVE_RECORD_ACTIONS = new Set(['approve', 'approved']);
const CHANGE_REQUEST_RECORD_ACTIONS = new Set([
  'request_changes',
  'changes_requested',
  'redraft_requested',
]);

function parseJsonStrict(raw: string): { ok: true; value: unknown } | { ok: false } {
  if (!raw.trim()) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractStringField(value: unknown, keys: string[], depth = 0): string | null {
  if (depth > 4 || value == null) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractStringField(item, keys, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === 'string' && v.trim()) {
        return v.trim();
      }
    }
    for (const wrapper of ['data', 'json', 'body', 'result', 'payload']) {
      if (wrapper in obj) {
        const found = extractStringField(obj[wrapper], keys, depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

function extractErrorMessage(
  value: unknown,
  depth = 0
): { okFalse?: boolean; code?: string; message?: string } {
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

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')?.trim() || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || '';

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return jsonResponse(
      {
        ok: false,
        code: 'server_not_configured',
        message: 'Required Supabase runtime configuration is missing.',
      },
      503
    );
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse(
      { ok: false, code: 'not_signed_in', message: 'Please sign in as the farm owner to continue.' },
      401
    );
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey);

  try {
    const rawReqText = await req.text();
    const reqJsonResult = parseJsonStrict(rawReqText);
    if (!reqJsonResult.ok || !rawReqText.trim()) {
      return jsonResponse(
        { ok: false, code: 'invalid_request', message: 'Request body must be valid JSON.' },
        400
      );
    }

    const body = reqJsonResult.value;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse(
        { ok: false, code: 'invalid_request', message: 'Request body must be a JSON object.' },
        400
      );
    }

    const payload = body as Record<string, unknown>;
    const batchId = typeof payload.batch_id === 'string' ? payload.batch_id.trim() : '';
    const guideId = typeof payload.guide_id === 'string' ? payload.guide_id.trim() : '';
    const rawAction = typeof payload.action === 'string' ? payload.action.trim().toUpperCase() : '';
    const rawFeedback =
      typeof payload.feedback === 'string'
        ? payload.feedback
        : typeof payload.comment === 'string'
        ? payload.comment
        : typeof payload.redraft_reason === 'string'
        ? payload.redraft_reason
        : '';
    const feedback = rawFeedback.trim().slice(0, MAX_FEEDBACK_LENGTH);
    const idempotencyKey =
      typeof payload.idempotency_key === 'string'
        ? payload.idempotency_key.trim().slice(0, 128)
        : '';

    if (!batchId || !guideId) {
      return jsonResponse(
        {
          ok: false,
          code: 'details_missing',
          message: 'Both batch_id and guide_id are required.',
        },
        400
      );
    }

    if (rawAction !== 'APPROVE' && rawAction !== 'REQUEST_CHANGES') {
      return jsonResponse(
        {
          ok: false,
          code: 'invalid_decision',
          message: 'Unsupported action. Allowed actions are APPROVE and REQUEST_CHANGES.',
        },
        400
      );
    }
    const action: FarmerDecisionAction = rawAction;

    if (action === 'REQUEST_CHANGES' && !feedback) {
      return jsonResponse(
        {
          ok: false,
          code: 'reason_required',
          message:
            'Please enter feedback explaining what needs to be changed before requesting a new draft.',
        },
        400
      );
    }

    // 1. Authenticate caller via Supabase Auth JWT
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return jsonResponse(
        {
          ok: false,
          code: 'not_signed_in',
          message: 'Your session is invalid or expired. Please sign in again.',
        },
        401
      );
    }

    // 2. Verify farmer profile & role
    const { data: profile, error: profileErr } = await serviceClient
      .from('profiles')
      .select('id, role, full_name')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    if (profileErr || !profile) {
      return jsonResponse(
        {
          ok: false,
          code: 'not_allowed',
          message: 'No farmer profile is linked to this signed-in account.',
        },
        403
      );
    }

    if (profile.role !== 'farmer') {
      return jsonResponse(
        {
          ok: false,
          code: 'not_allowed',
          message: 'Only farmer accounts can approve guides or request changes.',
        },
        403
      );
    }

    // 3. Verify batch exists and authenticated farmer owns the farm
    const { data: batch, error: batchErr } = await serviceClient
      .from('batches')
      .select(
        'id, farm_id, product_id, batch_code, status, farm:farms(id, owner_profile_id, name), product:products(id, name, unit)'
      )
      .eq('id', batchId)
      .maybeSingle();

    if (batchErr) {
      return jsonResponse(
        {
          ok: false,
          code: 'batch_lookup_failed',
          message: batchErr.message || 'Could not verify batch.',
        },
        500
      );
    }

    if (!batch) {
      return jsonResponse(
        { ok: false, code: 'batch_not_found', message: 'We could not find that batch.' },
        404
      );
    }

    const batchFarm = Array.isArray(batch.farm) ? batch.farm[0] : batch.farm;
    if (!batchFarm || batchFarm.owner_profile_id !== profile.id) {
      return jsonResponse(
        {
          ok: false,
          code: 'not_allowed',
          message: 'You do not own the farm for this batch.',
        },
        403
      );
    }

    // 4. Verify guide exists, belongs to this batch, and is eligible for this action
    const { data: guide, error: guideErr } = await serviceClient
      .from('expectation_guides')
      .select('id, batch_id, version, status, approved_at, published_at')
      .eq('id', guideId)
      .maybeSingle();

    if (guideErr) {
      return jsonResponse(
        {
          ok: false,
          code: 'guide_lookup_failed',
          message: guideErr.message || 'Could not verify guide.',
        },
        500
      );
    }

    if (!guide) {
      return jsonResponse(
        { ok: false, code: 'guide_not_found', message: 'We could not find that Expectation Guide.' },
        404
      );
    }

    if (guide.batch_id !== batch.id) {
      return jsonResponse(
        {
          ok: false,
          code: 'guide_batch_mismatch',
          message: 'This Expectation Guide does not belong to the selected batch.',
        },
        403
      );
    }

    const normalizedStatus = String(guide.status ?? '').trim().toLowerCase();

    if (action === 'APPROVE') {
      if (normalizedStatus === 'approved' || normalizedStatus === 'published') {
        return jsonResponse(
          {
            ok: false,
            code: 'already_approved',
            message: 'This Expectation Guide is already approved and published.',
            guide_id: guide.id,
            batch_id: batch.id,
            status: guide.status,
          },
          409
        );
      }
      if (normalizedStatus !== 'draft') {
        return jsonResponse(
          {
            ok: false,
            code: 'only_drafts_can_be_approved',
            message: `Only draft guides can be approved (current status: "${guide.status}").`,
          },
          409
        );
      }
    } else {
      if (normalizedStatus !== 'draft' && normalizedStatus !== 'pending_review') {
        return jsonResponse(
          {
            ok: false,
            code: 'invalid_status_transition',
            message: `Changes can only be requested on a draft or pending-review guide (current status: "${guide.status}").`,
          },
          409
        );
      }
    }

    // 5. Load N8N_FARMER_DECISION_WEBHOOK_URL only (no REALROOTS-EX-TOKEN or X-Workflow-Token)
    const webhookUrl = Deno.env.get('N8N_FARMER_DECISION_WEBHOOK_URL')?.trim() || '';
    if (!webhookUrl || !isValidHttpUrl(webhookUrl)) {
      return jsonResponse(
        {
          ok: false,
          code: 'n8n_not_configured',
          message:
            'The farmer decision webhook URL (N8N_FARMER_DECISION_WEBHOOK_URL) is missing or invalid in Supabase Edge Function Secrets.',
        },
        503
      );
    }

    // Snapshot existing guide_approvals IDs for this guide before calling n8n
    const { data: preApprovals, error: preApprovalsErr } = await serviceClient
      .from('guide_approvals')
      .select('id')
      .eq('guide_id', guide.id);

    if (preApprovalsErr) {
      return jsonResponse(
        {
          ok: false,
          code: 'approval_lookup_failed',
          message: preApprovalsErr.message || 'Could not inspect existing approval history.',
        },
        500
      );
    }

    const preApprovalIds = new Set((preApprovals ?? []).map((row) => row.id));

    const batchProduct = Array.isArray(batch.product) ? batch.product[0] : batch.product;
    const n8nPayload = {
      source: 'supabase-edge-function',
      action,
      decision: action,
      guide_id: guide.id,
      batch_id: batch.id,
      farm_id: batch.farm_id,
      product_id: batch.product_id,
      batch_code: batch.batch_code,
      product_name: batchProduct?.name ?? null,
      guide_version: guide.version,
      guide_status: guide.status,
      farmer_profile_id: profile.id,
      reviewer_profile_id: profile.id,
      farmer_auth_user_id: userData.user.id,
      farmer_name: profile.full_name ?? null,
      feedback: action === 'REQUEST_CHANGES' ? feedback : feedback || null,
      redraft_reason: action === 'REQUEST_CHANGES' ? feedback : null,
      comment: feedback || (action === 'APPROVE' ? 'Approved by farmer' : null),
      idempotency_key: idempotencyKey || null,
      requested_at: new Date().toISOString(),
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), N8N_TIMEOUT_MS);

    let n8nRes: Response;
    try {
      n8nRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(n8nPayload),
        signal: controller.signal,
      });
    } catch (fetchErr) {
      const isTimeout = fetchErr instanceof Error && fetchErr.name === 'AbortError';
      return jsonResponse(
        {
          ok: false,
          code: isTimeout ? 'n8n_timeout' : 'n8n_unreachable',
          message: isTimeout
            ? 'The n8n farmer-decision workflow timed out. No changes were lost—please try again.'
            : 'Could not reach the n8n farmer-decision workflow. Please try again.',
        },
        isTimeout ? 504 : 502
      );
    } finally {
      clearTimeout(timeoutId);
    }

    const rawText = await n8nRes.text();
    const parsedResult = parseJsonStrict(rawText);

    if (!parsedResult.ok) {
      return jsonResponse(
        {
          ok: false,
          code: 'n8n_invalid_response',
          message:
            'The n8n farmer-decision workflow returned malformed JSON. Please check the workflow execution and try again.',
        },
        502
      );
    }

    const parsedJson = parsedResult.value;
    const extractedErr = extractErrorMessage(parsedJson);

    if (!n8nRes.ok || extractedErr.okFalse) {
      return jsonResponse(
        {
          ok: false,
          code: extractedErr.code || 'n8n_failed',
          message:
            extractedErr.message ||
            'The n8n farmer-decision workflow could not process this request right now. Please try again.',
        },
        n8nRes.status >= 400 ? n8nRes.status : 502
      );
    }

    // 6. Fail-closed read-only verification against expectation_guides, guide_approvals, and batches
    const [
      { data: updatedGuide, error: updatedGuideErr },
      { data: postApprovals, error: postApprovalsErr },
      { data: updatedBatch, error: updatedBatchErr },
    ] = await Promise.all([
      serviceClient
        .from('expectation_guides')
        .select('id, batch_id, version, status, approved_at, published_at, redraft_reason')
        .eq('id', guide.id)
        .eq('batch_id', batch.id)
        .maybeSingle(),
      serviceClient
        .from('guide_approvals')
        .select('id, guide_id, reviewer_profile_id, action, comment, created_at')
        .eq('guide_id', guide.id)
        .order('created_at', { ascending: false }),
      serviceClient
        .from('batches')
        .select('id, status')
        .eq('id', batch.id)
        .maybeSingle(),
    ]);

    if (
      updatedGuideErr ||
      !updatedGuide ||
      postApprovalsErr ||
      updatedBatchErr ||
      !updatedBatch
    ) {
      return jsonResponse(
        {
          ok: false,
          code: 'persistence_verification_failed',
          message:
            updatedGuideErr?.message ||
            postApprovalsErr?.message ||
            updatedBatchErr?.message ||
            'Could not verify persisted guide and approval records in Supabase. Please refresh and try again.',
        },
        502
      );
    }

    const finalGuideStatus = updatedGuide.status;
    const normalizedFinalStatus = String(finalGuideStatus ?? '').trim().toLowerCase();
    const newApprovals = (postApprovals ?? []).filter((row) => !preApprovalIds.has(row.id));

    if (action === 'APPROVE') {
      if (normalizedFinalStatus !== 'approved' && normalizedFinalStatus !== 'published') {
        return jsonResponse(
          {
            ok: false,
            code: 'approval_not_persisted',
            message: `The approval workflow responded, but the guide status is still "${finalGuideStatus}". It has not been published yet—please retry or check the workflow.`,
          },
          502
        );
      }

      const persistedApproval = newApprovals.find((row) =>
        APPROVE_RECORD_ACTIONS.has(String(row.action ?? '').trim().toLowerCase())
      );

      if (!persistedApproval) {
        return jsonResponse(
          {
            ok: false,
            code: 'approval_record_not_persisted',
            message:
              'The guide status changed, but no new approval record was persisted in guide_approvals. Please check the workflow.',
          },
          502
        );
      }

      if (
        persistedApproval.reviewer_profile_id &&
        persistedApproval.reviewer_profile_id !== profile.id
      ) {
        return jsonResponse(
          {
            ok: false,
            code: 'reviewer_mismatch',
            message: 'Persisted approval record does not match the authenticated farmer profile.',
          },
          502
        );
      }

      const returnedMessage = extractStringField(parsedJson, ['message']);
      return jsonResponse({
        ok: true,
        action,
        guide_id: updatedGuide.id,
        batch_id: updatedGuide.batch_id,
        status: finalGuideStatus,
        batch_status: updatedBatch.status,
        approval_id: persistedApproval.id,
        message: returnedMessage || 'Guide approved and published.',
      });
    }

    // REQUEST_CHANGES verification against guide_approvals
    const persistedChangeRecord = newApprovals.find((row) =>
      CHANGE_REQUEST_RECORD_ACTIONS.has(String(row.action ?? '').trim().toLowerCase())
    );

    if (!persistedChangeRecord) {
      return jsonResponse(
        {
          ok: false,
          code: 'change_request_not_persisted',
          message:
            'The workflow responded, but no new change-request record was persisted in guide_approvals. Please retry or check the workflow.',
        },
        502
      );
    }

    if (
      persistedChangeRecord.reviewer_profile_id &&
      persistedChangeRecord.reviewer_profile_id !== profile.id
    ) {
      return jsonResponse(
        {
          ok: false,
          code: 'reviewer_mismatch',
          message:
            'Persisted change-request record does not match the authenticated farmer profile.',
        },
        502
      );
    }

    const returnedMessage = extractStringField(parsedJson, ['message']);
    return jsonResponse({
      ok: true,
      action,
      guide_id: updatedGuide.id,
      batch_id: updatedGuide.batch_id,
      status: finalGuideStatus,
      batch_status: updatedBatch.status,
      approval_id: persistedChangeRecord.id,
      message: returnedMessage || 'Change request recorded for this guide.',
    });
  } catch {
    return jsonResponse(
      {
        ok: false,
        code: 'farmer_decision_failed',
        message: 'Could not process your guide decision right now. Please try again.',
      },
      500
    );
  }
});
