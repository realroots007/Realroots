import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_NAME = 'gemini-4-hydrogen';

const FORBIDDEN_CERT = /\b(certified|certification)\b/i;
const FORBIDDEN_HEALTH = /\b(healthy|cure|immunity|nutritious|detox|medicine)\b/i;
const FORBIDDEN_GUARANTEE = /\b(guaranteed|always fresh)\b/i;

interface DraftGuidePayload {
  photo_check?: { ok?: boolean; reason?: string };
  what_to_expect?: string[];
  looks_like?: string;
  comparison_summary?: string;
  shelf_life_days?: number;
  storage_instructions?: string;
  what_to_know?: string;
}

interface PhotoInput {
  base64: string;
  mimeType: string;
}

function getGeminiClient(): { ai: GoogleGenAI | null; error?: string } {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return {
      ai: null,
      error: 'Gemini API key is not configured. Please check your key in Settings > Secrets.',
    };
  }
  const ai = new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return { ai };
}

function checkSafetyPost(payload: DraftGuidePayload): string | null {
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

function parseJsonObject<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error('Could not parse structured response from Gemini.');
  }
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes('403') || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    return {
      status: 403,
      message: 'Gemini API key was rejected. Please check your key in Settings > Secrets.',
    };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted')) {
    return {
      status: 429,
      message: 'Gemini quota limit reached. Please wait a moment or check Settings > Secrets.',
    };
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return {
      status: 503,
      message: 'The AI drafting service is temporarily busy. Please wait a few seconds and try again.',
    };
  }
  return {
    status: 502,
    message: raw || 'Upstream Gemini request failed.',
  };
}

function isTransientGeminiError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    raw.includes('503') ||
    raw.includes('unavailable') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('429') ||
    raw.includes('resource_exhausted') ||
    raw.includes('econnreset') ||
    raw.includes('etimedout')
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

  app.post('/api/draft-guide', async (req: Request, res: Response) => {
    const { ai, error: keyErr } = getGeminiClient();
    if (!ai) {
      res.status(503).json({ ok: false, error: 'gemini_key_missing', message: keyErr });
      return;
    }

    try {
      const body = (req.body ?? {}) as {
        produceName?: string;
        unit?: string;
        harvestDate?: string;
        farmerNotes?: string | null;
        storeLook?: string;
        redraftReason?: string | null;
        photos?: PhotoInput[];
      };

      const produceName = String(body.produceName ?? 'Produce').trim();
      const unit = String(body.unit ?? 'kg').trim();
      const harvestDate = String(body.harvestDate ?? '').trim();
      const storeLook = String(body.storeLook ?? 'Uniform retail reference look.').trim();
      const photos = Array.isArray(body.photos) ? body.photos.slice(0, 4) : [];

      const systemInstruction = `You write Expectation Guides for small local organic farms on Real Roots.
Rules:
- Describe only what the photos and details support; never invent dates, origin, varieties or facts.
- If something is missing write "Not listed".
- Compare against the store-look reference and explain uniformity differences without implying a defect.
- List normal variation only when evidenced (shape, size, colour, soil).
- Shelf life is one typical integer number of days between 1 and 30 under the stated storage and must never read like a guarantee.
- Strictly NO organic-certification claims (never use "certified" or "certification") and NO health/medical/guarantee words ("healthy", "cure", "immunity", "nutritious", "detox", "medicine", "guaranteed", "always fresh").
- Use plain, short sentences.
- First judge whether the photos are clear and show ${produceName}; if blurry set photo_check_ok=false and photo_check_reason="blurry"; if unrelated set photo_check_ok=false and photo_check_reason="irrelevant"; otherwise photo_check_ok=true and photo_check_reason="ok".`;

      const basePrompt = `Produce: ${produceName} (sold per ${unit})
Harvest date: ${harvestDate || 'Not listed'}
Farmer notes: ${body.farmerNotes || 'Not listed'}
Store-look reference: ${storeLook}
${body.redraftReason ? `Farmer redraft request: ${body.redraftReason}` : ''}`;

      const schema = {
        type: Type.OBJECT,
        properties: {
          photo_check_ok: { type: Type.BOOLEAN },
          photo_check_reason: { type: Type.STRING },
          what_to_expect: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          looks_like: { type: Type.STRING },
          comparison_summary: { type: Type.STRING },
          shelf_life_days: { type: Type.INTEGER },
          storage_instructions: { type: Type.STRING },
          what_to_know: { type: Type.STRING },
        },
        required: [
          'photo_check_ok',
          'photo_check_reason',
          'what_to_expect',
          'looks_like',
          'comparison_summary',
          'shelf_life_days',
          'storage_instructions',
          'what_to_know',
        ],
      };

      const ALLOWED_IMAGE_MIME = new Set([
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif',
      ]);

      const normalizePhoto = (p: PhotoInput): { mimeType: string; data: string } | null => {
        const raw = typeof p?.base64 === 'string' ? p.base64.trim() : '';
        if (!raw) return null;
        let data = raw;
        let detectedMime = typeof p?.mimeType === 'string' ? p.mimeType.trim().toLowerCase() : '';
        const dataUrlMatch = raw.match(/^data:([^;]+);base64,(.+)$/i);
        if (dataUrlMatch) {
          detectedMime = dataUrlMatch[1].trim().toLowerCase();
          data = dataUrlMatch[2].trim();
        }
        if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';
        const mimeType = ALLOWED_IMAGE_MIME.has(detectedMime) ? detectedMime : 'image/jpeg';
        return data ? { mimeType, data } : null;
      };

      const runDraft = async (extraInstruction?: string): Promise<DraftGuidePayload> => {
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
          { text: extraInstruction ? `${basePrompt}\n\n${extraInstruction}` : basePrompt },
        ];
        for (const p of photos) {
          const normalized = normalizePhoto(p);
          if (normalized) {
            parts.push({ inlineData: normalized });
          }
        }

        let response: GenerateContentResponse | null = null;
        let lastErr: unknown = null;
        const modelsToTry = [MODEL_NAME, MODEL_NAME, 'gemini-3.1-flash-lite'];
        for (let i = 0; i < modelsToTry.length; i++) {
          try {
            response = await ai.models.generateContent({
              model: modelsToTry[i],
              contents: { parts },
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: schema,
              },
            });
            break;
          } catch (err) {
            lastErr = err;
            if (!isTransientGeminiError(err) || i === modelsToTry.length - 1) {
              throw err;
            }
            await sleep(700 * (i + 1));
          }
        }
        if (!response) {
          throw lastErr ?? new Error('No response from Gemini.');
        }

        const parsed = parseJsonObject<{
          photo_check_ok: boolean;
          photo_check_reason: string;
          what_to_expect: string[];
          looks_like: string;
          comparison_summary: string;
          shelf_life_days: number;
          storage_instructions: string;
          what_to_know: string;
        }>(response.text);

        return {
          photo_check: {
            ok: parsed.photo_check_ok,
            reason: parsed.photo_check_reason,
          },
          what_to_expect: parsed.what_to_expect,
          looks_like: parsed.looks_like,
          comparison_summary: parsed.comparison_summary,
          shelf_life_days: parsed.shelf_life_days,
          storage_instructions: parsed.storage_instructions,
          what_to_know: parsed.what_to_know,
        };
      };

      let result = await runDraft();

      if (result.photo_check?.ok !== false) {
        const safetyIssue = checkSafetyPost(result);
        if (safetyIssue) {
          result = await runDraft(
            `STRICT CORRECTION: Remove any certification, health, medical, or guarantee words (${safetyIssue}). Return an integer shelf_life_days between 1 and 30.`
          );
          const secondIssue = checkSafetyPost(result);
          if (secondIssue) {
            res.status(422).json({
              ok: false,
              error: 'safety_check_failed',
              message: `Could not generate a compliant guide draft (${secondIssue}). Please try again.`,
            });
            return;
          }
        }
      }

      res.json({
        ok: true,
        model: MODEL_NAME,
        data: result,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        ok: false,
        error: 'draft_failed',
        message: formatted.message,
      });
    }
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
