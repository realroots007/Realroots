import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

const N8N_TIMEOUT_MS = 60_000;

function cleanOptionalString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseNestedJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  let current: unknown = raw.trim();
  if (!current) return { ok: false };

  try {
    current = JSON.parse(current as string);
  } catch {
    return { ok: false };
  }

  for (let i = 0; i < 3 && typeof current === 'string'; i++) {
    const trimmed = current.trim();
    if (!trimmed) break;
    try {
      current = JSON.parse(trimmed);
    } catch {
      break;
    }
  }

  return { ok: true, value: current };
}

function extractReplyFromN8n(value: unknown, depth = 0): string | null {
  if (depth > 6 || value == null) return null;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"')) {
      const parsed = parseNestedJson(trimmed);
      if (parsed.ok && parsed.value !== value) {
        if (typeof parsed.value === 'string') {
          return parsed.value.trim() || null;
        }
        return extractReplyFromN8n(parsed.value, depth + 1);
      }
    }
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractReplyFromN8n(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;

    const directReplyKeys = ['reply', 'output', 'text', 'answer', 'response', 'message'];
    for (const key of directReplyKeys) {
      if (key in obj && obj[key] != null) {
        const val = obj[key];
        if (typeof val === 'string') {
          const trimmedReply = val.trim();
          if (trimmedReply) {
            if (trimmedReply.startsWith('{') || trimmedReply.startsWith('[') || trimmedReply.startsWith('"')) {
              const parsedReply = parseNestedJson(trimmedReply);
              if (parsedReply.ok) {
                if (typeof parsedReply.value === 'string' && parsedReply.value.trim()) {
                  return parsedReply.value.trim();
                }
                const innerReply = extractReplyFromN8n(parsedReply.value, depth + 1);
                if (innerReply) return innerReply;
              }
            }
            return trimmedReply;
          }
        } else {
          const nestedReply = extractReplyFromN8n(val, depth + 1);
          if (nestedReply) return nestedReply;
        }
      }
    }

    const wrapperKeys = ['data', 'json', 'body', 'result', 'payload'];
    for (const key of wrapperKeys) {
      if (key in obj && obj[key] != null) {
        const found = extractReplyFromN8n(obj[key], depth + 1);
        if (found) return found;
      }
    }
  }

  return null;
}

export async function supportChat(req: Pick<Request, 'body'>, res: Pick<Response, 'status' | 'json'>) {
  const webhookUrl = process.env.N8N_WEBHOOK_URL?.trim()
    || process.env.N8N_SUPPORT_WEBHOOK_URL?.trim();
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET?.trim();
  const workflowToken = process.env.N8N_WORKFLOW_TOKEN?.trim();
  const secret = webhookSecret || workflowToken;
  if (!webhookUrl || !secret) {
    res.status(503).json({
      ok: false,
      error: 'n8n_configuration_missing',
      message: 'The support workflow is not configured.',
    });
    return;
  }

  try {
    const body = (req.body ?? {}) as {
      source?: unknown;
      sessionId?: unknown;
      customerName?: unknown;
      customerEmail?: unknown;
      phoneNumber?: unknown;
      orderId?: unknown;
      productName?: unknown;
      batchId?: unknown;
      userMessage?: unknown;
      message?: unknown;
      timestamp?: unknown;
    };

    const userMessage = cleanOptionalString(body.userMessage) || cleanOptionalString(body.message);
    if (!userMessage) {
      res.status(400).json({
        ok: false,
        error: 'empty_message',
        message: 'Please enter a message.',
      });
      return;
    }

    const sessionId = cleanOptionalString(body.sessionId) || randomUUID();
    const timestamp = cleanOptionalString(body.timestamp) || new Date().toISOString();

    const n8nPayload = {
      source: 'google-ai-studio',
      sessionId,
      customerName: cleanOptionalString(body.customerName),
      customerEmail: cleanOptionalString(body.customerEmail),
      phoneNumber: cleanOptionalString(body.phoneNumber),
      orderId: cleanOptionalString(body.orderId),
      productName: cleanOptionalString(body.productName),
      batchId: cleanOptionalString(body.batchId),
      batch_id: cleanOptionalString(body.batchId),
      userMessage,
      timestamp,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), N8N_TIMEOUT_MS);

    let upstreamRes: globalThis.Response;
    let rawText: string;
    try {
      upstreamRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [webhookSecret ? 'X-Webhook-Secret' : 'X-Workflow-Token']: secret,
        },
        body: JSON.stringify(n8nPayload),
        signal: controller.signal,
        redirect: 'error',
      });
      rawText = await upstreamRes.text();
    } finally {
      clearTimeout(timeoutId);
    }

    const contentType = upstreamRes.headers.get('content-type') || '';
    const trimmedRaw = rawText.trim();
    const unfencedRaw = trimmedRaw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = parseNestedJson(unfencedRaw);
    let reply = parsed.ok ? extractReplyFromN8n(parsed.value) : null;

    if (!reply && upstreamRes.ok && !parsed.ok && trimmedRaw) {
      const looksLikeJson = trimmedRaw.startsWith('{') || trimmedRaw.startsWith('[');
      const looksLikeHtml = /^<!doctype\s+html|^<html\b/i.test(trimmedRaw);
      if (!looksLikeJson && !looksLikeHtml) {
        reply = trimmedRaw;
      }
    }

    console.log('[api/support-chat] n8n response', {
      status: upstreamRes.status,
      ok: upstreamRes.ok,
      contentType,
      validJson: parsed.ok,
      hasReply: Boolean(reply),
      bodyLength: rawText.length,
    });

    if (!upstreamRes.ok) {
      res.status(upstreamRes.status >= 400 ? upstreamRes.status : 502).json({
        ok: false,
        error: 'n8n_upstream_error',
        message: 'The support workflow could not process your request right now. Please try again.',
        sessionId,
      });
      return;
    }

    if (!trimmedRaw) {
      res.status(502).json({
        ok: false,
        error: 'n8n_empty_response',
        message: 'The support workflow responded without a message.',
        sessionId,
      });
      return;
    }

    if (!parsed.ok && !reply) {
      res.status(502).json({
        ok: false,
        error: 'n8n_invalid_response',
        message: 'The support workflow returned an unexpected response format.',
        sessionId,
      });
      return;
    }

    if (!reply) {
      res.status(502).json({
        ok: false,
        error: 'n8n_empty_response',
        message: 'The support workflow responded without a message.',
        sessionId,
      });
      return;
    }

    res.json({
      ok: true,
      reply,
      sessionId,
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    console.error('[api/support-chat] n8n request error', {
      type: isTimeout ? 'timeout' : 'network_or_runtime_error',
    });
    res.status(502).json({
      ok: false,
      error: isTimeout ? 'n8n_timeout' : 'n8n_unreachable',
      message: isTimeout
        ? 'The support workflow took too long to respond. Please try again.'
        : 'Could not reach the support chat service right now. Please try again.',
    });
  }
}
