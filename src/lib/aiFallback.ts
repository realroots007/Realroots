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

export interface CreateDraftGuideRpcArgs {
  p_batch_id: string;
  p_content_json: Record<string, unknown>;
  p_draft_text: string;
  p_comparison_summary: string;
  p_shelf_life_days: number;
  p_storage_instructions: string;
  p_model: string;
  p_redraft_reason: string | null;
}

export interface DraftGuideFallbackResult {
  ok: boolean;
  code?: string;
  message?: string;
  guide_id?: string;
  pendingRpcArgs?: CreateDraftGuideRpcArgs;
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

async function readBlobRawBase64(blob: Blob): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve({
        base64: commaIdx >= 0 ? result.slice(commaIdx + 1) : result,
        mimeType: blob.type || 'image/jpeg',
      });
    };
    reader.onerror = () => reject(new Error('Could not read image data.'));
    reader.readAsDataURL(blob);
  });
}

async function blobToBase64(blob: Blob): Promise<{ base64: string; mimeType: string }> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return readBlobRawBase64(blob);
  }

  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });

      const maxDim = 1024;
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      if (!srcW || !srcH) {
        return readBlobRawBase64(blob);
      }

      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return readBlobRawBase64(blob);
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) {
        return readBlobRawBase64(blob);
      }
      return {
        base64: dataUrl.slice(commaIdx + 1),
        mimeType: 'image/jpeg',
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return readBlobRawBase64(blob);
  }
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

export async function runDraftGuideWithFallback(
  sb: SupabaseClient,
  params: {
    batch_id: string;
    redraft_reason?: string;
    localFiles?: File[];
  }
): Promise<DraftGuideFallbackResult> {
  const edgeRes = await callEdgeFunction<{ ok: boolean; code?: string; message?: string; guide_id?: string }>(
    'draft-guide',
    {
      batch_id: params.batch_id,
      redraft_reason: params.redraft_reason,
    }
  );

  if (!edgeRes.unreachable) {
    if (edgeRes.error || !edgeRes.data?.ok) {
      return {
        ok: false,
        code: edgeRes.data?.code,
        message: edgeRes.data?.message || edgeRes.error || 'Could not draft guide.',
      };
    }
    return {
      ok: true,
      guide_id: edgeRes.data.guide_id,
    };
  }

  // Fallback when draft-guide Edge Function is not deployed:
  // Load batch + photos, draft via /api/draft-guide (Gemini 4 Hydrogen), and save via create_draft_guide RPC
  const { data: batchRows, error: batchErr } = await fetchBatchesWithRelations(sb, {
    batchId: params.batch_id,
    include: ['product', 'photos'],
  });

  const batch = batchRows[0] ?? null;
  if (batchErr || !batch) {
    const msg =
      batchErr && typeof batchErr === 'object' && 'message' in batchErr
        ? String((batchErr as { message: unknown }).message)
        : '';
    return { ok: false, message: msg || 'Batch not found.' };
  }

  const photos = ((batch as { photos?: Array<{ storage_path: string; photo_quality: string }> }).photos ?? []);
  if (photos.some((p) => p.photo_quality === 'blurry' || p.photo_quality === 'insufficient')) {
    return {
      ok: false,
      code: 'photo_blurry',
      message: 'This photo is blurry. Please take it again in daylight.',
    };
  }
  if (!batch.harvest_date || batch.stock_qty == null || !batch.price || (photos.length < 2 && (params.localFiles?.length ?? 0) < 2)) {
    return {
      ok: false,
      code: 'details_missing',
      message: 'Please provide harvest date, stock, price, and at least 2 clear photos.',
    };
  }

  const { data: std } = await sb
    .from('supermarket_standards')
    .select('standard_text')
    .eq('product_id', batch.product_id)
    .eq('active', true)
    .maybeSingle();

  const photoInputs: Array<{ base64: string; mimeType: string }> = [];
  if (params.localFiles && params.localFiles.length > 0) {
    for (const file of params.localFiles.slice(0, 4)) {
      try {
        photoInputs.push(await blobToBase64(file));
      } catch {
        // Skip unreadable photo and continue
      }
    }
  } else {
    for (const p of photos.slice(0, 4)) {
      try {
        const { data: blob } = await sb.storage.from('batch-photos').download(p.storage_path);
        if (blob) {
          photoInputs.push(await blobToBase64(blob));
        }
      } catch {
        // Skip unreachable photo and continue
      }
    }
  }

  const produceName = (batch as { product?: { name?: string; unit?: string } }).product?.name ?? 'Produce';
  const unit = (batch as { product?: { unit?: string } }).product?.unit ?? 'kg';
  const storeLook = std?.standard_text ?? 'Uniform retail reference look.';

  let apiJson: {
    ok?: boolean;
    model?: string;
    message?: string;
    data?: {
      photo_check?: { ok?: boolean; reason?: string };
      what_to_expect?: string[];
      looks_like?: string;
      comparison_summary?: string;
      shelf_life_days?: number;
      storage_instructions?: string;
      what_to_know?: string;
    };
  } | null = null;

  const requestBody = JSON.stringify({
    produceName,
    unit,
    harvestDate: batch.harvest_date,
    farmerNotes: batch.farmer_notes,
    storeLook,
    redraftReason: params.redraft_reason || null,
    photos: photoInputs,
  });

  let lastStatus = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const apiRes = await fetch('/api/draft-guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      });
      lastStatus = apiRes.status;
      apiJson = await apiRes.json().catch(() => null);
      if (apiRes.ok && apiJson?.ok && apiJson.data) {
        break;
      }
      if (apiRes.status === 413) {
        return {
          ok: false,
          message: 'Those photos are too large to send. Please choose smaller images and try again.',
        };
      }
      if (apiRes.status >= 400 && apiRes.status < 500 && apiRes.status !== 429) {
        return {
          ok: false,
          message: apiJson?.message || `Could not draft guide right now (status ${apiRes.status}).`,
        };
      }
      if (attempt === 1) {
        return {
          ok: false,
          message:
            apiJson?.message ||
            (lastStatus ? `Could not draft guide right now (status ${lastStatus}).` : 'Could not draft guide right now.'),
        };
      }
    } catch {
      if (attempt === 1) {
        return { ok: false, message: 'Could not reach the guide drafting service. Please check your connection and try again.' };
      }
    }
  }

  if (!apiJson?.ok || !apiJson.data) {
    return {
      ok: false,
      message: apiJson?.message || 'Could not draft guide right now.',
    };
  }

  const draft = apiJson.data;
  if (draft.photo_check && draft.photo_check.ok === false) {
    const reason = String(draft.photo_check.reason ?? '').toLowerCase();
    if (reason.includes('blur')) {
      return {
        ok: false,
        code: 'photo_blurry',
        message: 'This photo is blurry. Please take it again in daylight.',
      };
    }
    return {
      ok: false,
      code: 'photo_irrelevant',
      message: `These photos do not clearly show ${produceName}. Please upload clear photos of this batch.`,
    };
  }

  const shelfDays = Math.min(30, Math.max(1, Math.round(Number(draft.shelf_life_days ?? 5))));
  const storageInst = String(draft.storage_instructions || 'Refrigerate in a breathable bag or container.');
  const bullets = Array.isArray(draft.what_to_expect)
    ? draft.what_to_expect.map(String).slice(0, 5)
    : ['Natural size and shape variation may occur.'];
  const looksLike = String(draft.looks_like || 'Natural variation is visible.');
  const compSummary = String(
    draft.comparison_summary ||
      `This batch may show more natural variation than the uniform retail reference for ${produceName}.`
  );
  const whatToKnow = String(draft.what_to_know || 'Typical freshness depends on storage.');

  const contentJson = {
    what_to_expect: bullets,
    looks_like: looksLike,
    storage: storageInst,
    shelf_life_days: shelfDays,
    what_to_know: whatToKnow,
    important_note: 'Appearance and freshness guidance only; not an organic certification or health claim.',
  };

  const draftText = `${looksLike} ${bullets.join(' ')} ${storageInst} Typical shelf life: about ${shelfDays} days.`;

  const rpcArgs: CreateDraftGuideRpcArgs = {
    p_batch_id: params.batch_id,
    p_content_json: contentJson,
    p_draft_text: draftText,
    p_comparison_summary: compSummary,
    p_shelf_life_days: shelfDays,
    p_storage_instructions: storageInst,
    p_model: apiJson.model || 'gemini-4-hydrogen',
    p_redraft_reason: params.redraft_reason || null,
  };

  const { data: guideId, error: rpcErr } = await sb.rpc('create_draft_guide', rpcArgs);
  if (rpcErr) {
    const errLower = String(rpcErr.message ?? '').toLowerCase();
    const needsSetupSql =
      isMissingRpcError(rpcErr) ||
      (errLower.includes('null value in column') && errLower.includes('violates not-null constraint'));
    if (needsSetupSql) {
      return {
        ok: false,
        code: 'missing_rpc',
        message:
          'Your guide draft is ready! Run the updated one-time SQL script in Supabase Dashboard → SQL Editor so farmers can save drafted guides cleanly.',
        pendingRpcArgs: rpcArgs,
      };
    }
    return { ok: false, message: rpcErr.message || 'Could not save drafted guide.' };
  }

  return { ok: true, guide_id: guideId ? String(guideId) : undefined };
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
