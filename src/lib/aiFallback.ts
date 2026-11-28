import type { SupabaseClient } from '@supabase/supabase-js';
import { callEdgeFunction } from './supabase';
import { fetchBatchesWithRelations } from './supabaseQueries';
import type { BatchWithDetails, SupportMessage } from '../types/database';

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

/**
 * Triggers Expectation Guide generation exclusively through the authenticated
 * `draft-guide` Supabase Edge Function, which invokes the n8n workflow.
 * Never falls back to client-side or application-side AI generation.
 */
export async function runDraftGuideWithFallback(
  _sb: SupabaseClient,
  params: {
    batch_id: string;
    redraft_reason?: string;
  }
): Promise<DraftGuideResult> {
  const edgeRes = await callEdgeFunction<{
    ok: boolean;
    code?: string;
    message?: string;
    guide_id?: string;
  }>('draft-guide', {
    batch_id: params.batch_id,
    redraft_reason: params.redraft_reason,
  });

  if (edgeRes.unreachable) {
    return {
      ok: false,
      code: 'n8n_service_unavailable',
      message:
        'Could not reach the Expectation Guide workflow service (Supabase draft-guide Edge Function / n8n). Your batch details are saved—please try again in a moment.',
    };
  }

  if (edgeRes.error || !edgeRes.data?.ok) {
    return {
      ok: false,
      code: edgeRes.data?.code,
      message:
        edgeRes.data?.message ||
        edgeRes.error ||
        'Could not generate the Expectation Guide through n8n right now. Please try again.',
    };
  }

  return {
    ok: true,
    guide_id: edgeRes.data.guide_id,
  };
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
  >).filter((b) => (b.guides ?? []).some((g) => g.status === 'approved'));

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
