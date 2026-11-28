import type { SupabaseClient } from '@supabase/supabase-js';
import { callEdgeFunction } from './supabase';
import { fetchBatchesWithRelations, isEligiblePublishedGuideStatus } from './supabaseQueries';
import type { BatchWithDetails, ExpectationGuide, SupportMessage } from '../types/database';

export interface ChatEdgeResponse {
  conversation_id: string;
  reply: string;
  source_line?: string;
  handoff?: {
    needed: boolean;
    ticket_id?: string;
    category?: string;
    summary?: string;
  } | null;
  action?: {
    type: 'offer_cancel';
    order_id: string;
  } | null;
  messages_masked?: {
    shopper_text: string;
    pii_detected: boolean;
    pii_types?: string[];
  };
}

export interface DraftGuideResult {
  ok: boolean;
  code?: string;
  message?: string;
  guide_id?: string;
  batch_id?: string;
  guide?: ExpectationGuide;
}

export type FarmerDecisionAction = 'APPROVE' | 'REQUEST_CHANGES';

export interface FarmerDecisionResult {
  ok: boolean;
  code?: string;
  message?: string;
  action?: FarmerDecisionAction;
  guide_id?: string;
  batch_id?: string;
  status?: string;
  batch_status?: string;
  approval_id?: string;
  guide?: ExpectationGuide;
}

const SUPPORT_CACHE_PREFIX = 'rr_support_msgs_';

export function getCachedSupportMessages(conversationId: string): SupportMessage[] {
  try {
    const raw = window.localStorage.getItem(`${SUPPORT_CACHE_PREFIX}${conversationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SupportMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedSupportMessages(conversationId: string, messages: SupportMessage[]): void {
  if (!conversationId) return;
  try {
    window.localStorage.setItem(`${SUPPORT_CACHE_PREFIX}${conversationId}`, JSON.stringify(messages));
  } catch {
    // Ignore storage quota errors
  }
}

export function isMissingRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(e.code ?? '');
  const msg = `${String(e.message ?? '')} ${String(e.details ?? '')}`.toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

export async function runSupportChatWithFallback(
  _sb: SupabaseClient,
  profileId: string,
  params: {
    conversation_id?: string;
    message: string;
    order_id?: string;
    batch_id?: string;
    photo_path?: string;
    previousMessagesCount?: number;
  }
): Promise<{ data: ChatEdgeResponse | null; error: string | null }> {
  const activeSessionId = params.conversation_id || profileId;
  try {
    const apiRes = await fetch('/api/support-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'google-ai-studio',
        sessionId: activeSessionId,
        orderId: params.order_id || '',
        userMessage: params.message,
        timestamp: new Date().toISOString(),
      }),
    });

    const apiJson = (await apiRes.json().catch(() => null)) as {
      ok?: boolean;
      reply?: unknown;
      sessionId?: unknown;
      message?: unknown;
    } | null;

    if (!apiRes.ok || !apiJson?.ok) {
      const errMsg =
        typeof apiJson?.message === 'string' && apiJson.message.trim()
          ? apiJson.message.trim()
          : 'Support assistant could not reach the n8n workflow right now.';
      return { data: null, error: errMsg };
    }

    const replyText = typeof apiJson.reply === 'string' ? apiJson.reply.trim() : '';
    if (!replyText) {
      return { data: null, error: 'The support workflow responded without a message.' };
    }

    return {
      data: {
        conversation_id:
          typeof apiJson.sessionId === 'string' && apiJson.sessionId.trim()
            ? apiJson.sessionId.trim()
            : activeSessionId,
        reply: replyText,
        handoff: { needed: false },
        action: null,
      },
      error: null,
    };
  } catch {
    return { data: null, error: 'Could not reach the support chat service right now.' };
  }
}

async function parseEdgeInvokeError(
  error: unknown,
  fallbackMessage: string
): Promise<{ code: string; message: string }> {
  let parsedErrBody: { ok?: boolean; code?: string; message?: string; error?: string } | null = null;
  const ctx = (error as { context?: unknown } | null)?.context;
  if (ctx && typeof (ctx as Response).clone === 'function') {
    try {
      parsedErrBody = (await (ctx as Response).clone().json()) as {
        ok?: boolean;
        code?: string;
        message?: string;
        error?: string;
      };
    } catch {
      try {
        const rawText = await (ctx as Response).text();
        if (rawText.trim()) parsedErrBody = { message: rawText.trim() };
      } catch {
        // Ignore unreadable response stream
      }
    }
  }

  const errMessage =
    (typeof parsedErrBody?.message === 'string' && parsedErrBody.message.trim()) ||
    (typeof parsedErrBody?.error === 'string' && parsedErrBody.error.trim()) ||
    (error instanceof Error && error.message ? error.message : '') ||
    fallbackMessage;

  return {
    code: parsedErrBody?.code || 'edge_function_error',
    message: errMessage,
  };
}

/**
 * Triggers Expectation Guide generation exclusively through the authenticated
 * `draft-guide` Supabase Edge Function (`supabase.functions.invoke`).
 * Never falls back to client-side or application-side AI generation.
 */
export async function runDraftGuideWithFallback(
  sb: SupabaseClient,
  params: {
    batch_id: string;
    redraft_reason?: string;
  }
): Promise<DraftGuideResult> {
  try {
    const { data: sessionData } = await sb.auth.getSession();
    if (!sessionData.session?.access_token) {
      return {
        ok: false,
        code: 'not_signed_in',
        message: 'Please sign in as the farm owner to generate an Expectation Guide.',
      };
    }

    const body: { batch_id: string; redraft_reason?: string } = {
      batch_id: params.batch_id,
    };
    if (params.redraft_reason?.trim()) {
      body.redraft_reason = params.redraft_reason.trim();
    }

    const { data, error } = await sb.functions.invoke<{
      ok?: boolean;
      code?: string;
      message?: string;
      guide_id?: string;
      batch_id?: string;
    }>('draft-guide', { body });

    if (error) {
      const parsed = await parseEdgeInvokeError(
        error,
        'Could not generate the Expectation Guide through draft-guide right now. Please try again.'
      );
      return {
        ok: false,
        code: parsed.code,
        message: parsed.message,
      };
    }

    if (!data?.ok) {
      return {
        ok: false,
        code: data?.code,
        message:
          data?.message ||
          'Could not generate the Expectation Guide through n8n right now. Please try again.',
      };
    }

    const returnedGuideId = typeof data.guide_id === 'string' ? data.guide_id.trim() : '';
    if (!returnedGuideId) {
      return {
        ok: false,
        code: 'invalid_edge_response',
        message:
          'The draft-guide service succeeded without returning a saved guide ID. Please try again.',
      };
    }

    const returnedBatchId =
      data.batch_id !== undefined && data.batch_id !== null ? String(data.batch_id).trim() : '';
    if (returnedBatchId && returnedBatchId !== params.batch_id) {
      return {
        ok: false,
        code: 'invalid_edge_response',
        message:
          'The draft-guide service returned a mismatched batch ID. Please retry for this batch.',
      };
    }

    const verifiedBatchId = returnedBatchId || params.batch_id;
    const { data: savedGuide, error: guideLookupErr } = await sb
      .from('expectation_guides')
      .select('*')
      .eq('id', returnedGuideId)
      .eq('batch_id', verifiedBatchId)
      .maybeSingle();

    if (guideLookupErr || !savedGuide) {
      return {
        ok: false,
        code: 'guide_not_found',
        message:
          guideLookupErr?.message ||
          'The drafted Expectation Guide could not be verified in Supabase for this batch. Please retry.',
      };
    }

    const normalizedSavedStatus = String(savedGuide.status ?? '').trim().toLowerCase();
    if (normalizedSavedStatus !== 'draft' && normalizedSavedStatus !== 'pending_review') {
      return {
        ok: false,
        code: 'invalid_guide_status',
        message: `Retrieved Expectation Guide has status "${savedGuide.status}" instead of "draft" or "pending_review". Please retry.`,
      };
    }

    return {
      ok: true,
      guide_id: savedGuide.id,
      batch_id: savedGuide.batch_id,
      guide: savedGuide as ExpectationGuide,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'n8n_service_unavailable',
      message:
        err instanceof Error && err.message
          ? err.message
          : 'Could not reach the draft-guide Edge Function. Please check your connection and try again.',
    };
  }
}

/**
 * Sends a verified farmer guide decision (APPROVE or REQUEST_CHANGES) through
 * the authenticated `farmer-decision` Supabase Edge Function to the second n8n workflow.
 * Never approves/publishes directly in the browser or invents a guide.
 */
export async function runFarmerDecision(
  sb: SupabaseClient,
  params: {
    action: FarmerDecisionAction;
    batch_id: string;
    guide_id: string;
    feedback?: string;
    idempotency_key?: string;
  }
): Promise<FarmerDecisionResult> {
  try {
    const { data: sessionData } = await sb.auth.getSession();
    if (!sessionData.session?.access_token) {
      return {
        ok: false,
        code: 'not_signed_in',
        message: 'Please sign in as the farm owner to continue.',
      };
    }

    const batchId = params.batch_id.trim();
    const guideId = params.guide_id.trim();
    const feedback = params.feedback?.trim() || '';

    if (!batchId || !guideId) {
      return {
        ok: false,
        code: 'details_missing',
        message: 'Batch ID and Guide ID are required.',
      };
    }

    if (params.action === 'REQUEST_CHANGES' && !feedback) {
      return {
        ok: false,
        code: 'reason_required',
        message: 'Please enter feedback explaining what needs to be changed before submitting.',
      };
    }

    const body: {
      action: FarmerDecisionAction;
      batch_id: string;
      guide_id: string;
      feedback?: string;
      idempotency_key?: string;
    } = {
      action: params.action,
      batch_id: batchId,
      guide_id: guideId,
    };
    if (feedback) {
      body.feedback = feedback;
    }
    if (params.idempotency_key?.trim()) {
      body.idempotency_key = params.idempotency_key.trim();
    }

    const { data, error } = await sb.functions.invoke<{
      ok?: boolean;
      code?: string;
      message?: string;
      action?: FarmerDecisionAction;
      guide_id?: string;
      batch_id?: string;
      status?: string;
      batch_status?: string;
      approval_id?: string;
    }>('farmer-decision', { body });

    if (error) {
      const parsed = await parseEdgeInvokeError(
        error,
        'Could not process your Expectation Guide decision right now. Please try again.'
      );
      return {
        ok: false,
        code: parsed.code,
        message: parsed.message,
      };
    }

    if (!data?.ok) {
      return {
        ok: false,
        code: data?.code,
        message:
          data?.message ||
          'The farmer-decision workflow could not complete your request. Please try again.',
      };
    }

    const returnedGuideId = typeof data.guide_id === 'string' ? data.guide_id.trim() : guideId;
    const returnedBatchId = typeof data.batch_id === 'string' ? data.batch_id.trim() : batchId;

    if (returnedGuideId !== guideId || returnedBatchId !== batchId) {
      return {
        ok: false,
        code: 'invalid_edge_response',
        message: 'The farmer-decision service returned a mismatched guide or batch ID. Please retry.',
      };
    }

    const { data: refreshedGuide, error: lookupErr } = await sb
      .from('expectation_guides')
      .select('*')
      .eq('id', guideId)
      .eq('batch_id', batchId)
      .maybeSingle();

    if (lookupErr || !refreshedGuide) {
      return {
        ok: false,
        code: 'guide_not_found',
        message:
          lookupErr?.message ||
          'Could not verify the updated Expectation Guide in Supabase. Please refresh and try again.',
      };
    }

    const normalizedStatus = String(refreshedGuide.status ?? '').trim().toLowerCase();
    if (
      params.action === 'APPROVE' &&
      normalizedStatus !== 'approved' &&
      normalizedStatus !== 'published'
    ) {
      return {
        ok: false,
        code: 'approval_not_persisted',
        message: `Approval did not persist as published (current status: "${refreshedGuide.status}"). Please try again.`,
      };
    }

    return {
      ok: true,
      action: params.action,
      guide_id: refreshedGuide.id,
      batch_id: refreshedGuide.batch_id,
      status: refreshedGuide.status,
      batch_status: data.batch_status,
      approval_id: data.approval_id,
      guide: refreshedGuide as ExpectationGuide,
      message: data.message,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'n8n_unreachable',
      message:
        err instanceof Error && err.message
          ? err.message
          : 'Could not reach the farmer-decision Edge Function. Please check your connection and try again.',
    };
  }
}

export async function runRecommendWithFallback(
  sb: SupabaseClient,
  profileId: string
): Promise<Array<{ batch_id: string; reason: string }>> {
  const edgeRes = await callEdgeFunction<{
    recommendations?: Array<{ batch_id: string; reason: string }>;
  }>('recommend');

  if (!edgeRes.unreachable && !edgeRes.error && edgeRes.data?.recommendations?.length) {
    return edgeRes.data.recommendations;
  }

  const [{ data: pref }, { data: batchRows }] = await Promise.all([
    sb
      .from('shopper_preferences')
      .select('location, produce_preferences')
      .eq('profile_id', profileId)
      .maybeSingle(),
    fetchBatchesWithRelations(sb, {
      statuses: ['active'],
      minStockGt0: true,
      orderBy: 'harvest_date',
      include: ['product', 'guides'],
    }),
  ]);

  const prefTokens = (pref?.produce_preferences ?? '')
    .split(',')
    .map((s: string) => s.trim())
    .filter(Boolean);

  const eligible = ((batchRows ?? []) as Array<
    BatchWithDetails & { guides?: Array<{ status: string }> }
  >).filter((b) => (b.guides ?? []).some((g) => isEligiblePublishedGuideStatus(g.status)));

  const scored = eligible.map((b) => {
    const pname = (b.product?.name ?? '').toLowerCase();
    const pcat = (b.product?.category ?? '').toLowerCase();
    const matchedPrefs = prefTokens.filter(
      (tok: string) =>
        pname.includes(tok.toLowerCase()) ||
        tok.toLowerCase().includes(pname) ||
        pcat.includes(tok.toLowerCase())
    );
    return { batch: b, matchedPrefs, score: matchedPrefs.length > 0 ? 1 : 0 };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.batch.harvest_date ?? '').localeCompare(a.batch.harvest_date ?? '');
  });

  const top4 = scored.slice(0, 4);
  const allMatchedNames = Array.from(
    new Set(
      top4.flatMap((x) =>
        x.matchedPrefs.length > 0 ? [x.batch.product?.name ?? x.matchedPrefs[0]] : []
      )
    )
  );

  const items = top4.map((x) => ({
    batch_id: x.batch.id,
    reason:
      x.matchedPrefs.length > 0 && allMatchedNames.length > 0
        ? `Matches your preference for ${allMatchedNames.join(', ')} and what is in season now.`
        : 'Fresh this week from farms near you.',
  }));

  if (items.length > 0) {
    try {
      await sb.rpc('save_recommendations', { p_items: items });
    } catch {
      // Optional RPC not installed yet
    }
  }

  return items;
}
