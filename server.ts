import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const N8N_SUPPORT_WEBHOOK_URL =
  process.env.N8N_SUPPORT_WEBHOOK_URL?.trim() ||
  'https://realroots.app.n8n.cloud/webhook-test/real-roots-chat';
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.post('/api/support-chat', async (req: Request, res: Response) => {
    const workflowToken = process.env.N8N_WORKFLOW_TOKEN?.trim();
    if (!workflowToken) {
      res.status(503).json({
        ok: false,
        error: 'n8n_token_missing',
        message: 'Support chat workflow token (N8N_WORKFLOW_TOKEN) is not configured yet. Please add it in Settings > Secrets and try again.',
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

      const sessionId = cleanOptionalString(body.sessionId) || crypto.randomUUID();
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
      try {
        upstreamRes = await fetch(N8N_SUPPORT_WEBHOOK_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Workflow-Token': workflowToken,
          },
          body: JSON.stringify(n8nPayload),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }

      const rawText = await upstreamRes.text();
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

      const safePreview = rawText
        .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]')
        .replace(/(?:\+?\d[\d\s-]{8,}\d)/g, '[number]')
        .slice(0, 500);

      console.log('[api/support-chat] n8n response', {
        status: upstreamRes.status,
        ok: upstreamRes.ok,
        contentType,
        sessionId,
        validJson: parsed.ok,
        hasReply: Boolean(reply),
        bodyLength: rawText.length,
        preview: safePreview,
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
  });

  app.post('/api/draft-guide', (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      error: 'app_side_guide_generation_disabled',
      message:
        'Application-side Expectation Guide generation is disabled. Guides are generated exclusively by n8n through the draft-guide Supabase Edge Function.',
    });
  });

  app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const e = err as { type?: string; status?: number; message?: string };
    if (e.type === 'entity.too.large' || e.status === 413) {
      res.status(413).json({
        ok: false,
        error: 'payload_too_large',
        message: 'The uploaded photos are too large. Please try smaller images.',
      });
      return;
    }
    if (err instanceof SyntaxError || e.type === 'entity.parse.failed') {
      res.status(400).json({
        ok: false,
        error: 'invalid_json',
        message: 'Invalid request body sent to server.',
      });
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(e.status && e.status >= 400 ? e.status : 500).json({
        ok: false,
        error: 'server_error',
        message: e.message || 'Server error processing request.',
      });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : { server: httpServer },
      },
      plugins: [
        {
          name: 'safe-vite-client-ws',
          transform(code, id) {
            if (id.endsWith('/vite/dist/client/client.mjs')) {
              if (hmrDisabled) {
                return code.replace(
                  'transport.connect(createHMRHandler(handleMessage));',
                  '/* HMR disabled: skip WebSocket transport.connect */'
                );
              }
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                'Promise.resolve(transport.connect(createHMRHandler(handleMessage))).catch(() => {});'
              );
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Real Roots server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
