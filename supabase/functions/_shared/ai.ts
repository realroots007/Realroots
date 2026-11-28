export interface ImageInput {
  base64: string;
  mimeType: string;
}

export interface CallModelParams {
  system: string;
  user: string;
  images?: ImageInput[];
  json?: boolean;
  mockBuilder: () => Record<string, unknown>;
}

export interface CallModelResult<T = Record<string, unknown>> {
  data: T;
  model: string;
  isMock: boolean;
}

function stripCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function parseJsonStrict(raw: string): Record<string, unknown> {
  const cleaned = stripCodeFences(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('json_parse_failed');
  }
}

async function invokeAnthropic(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  images?: ImageInput[]
): Promise<string> {
  const content: Array<Record<string, unknown>> = [];
  if (images?.length) {
    for (const img of images) {
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: img.mimeType || 'image/jpeg',
          data: img.base64,
        },
      });
    }
  }
  content.push({ type: 'text', text: user });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      system,
      messages: [{ role: 'user', content }],
    }),
  });

  if (!res.ok) {
    throw new Error(`anthropic_http_${res.status}`);
  }
  const payload = await res.json();
  const textBlock = (payload.content ?? []).find((b: { type: string }) => b.type === 'text');
  return String(textBlock?.text ?? '');
}

async function invokeGemini(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  images?: ImageInput[],
  json?: boolean
): Promise<string> {
  const parts: Array<Record<string, unknown>> = [{ text: user }];
  if (images?.length) {
    for (const img of images) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType || 'image/jpeg',
          data: img.base64,
        },
      });
    }
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: json ? { responseMimeType: 'application/json' } : undefined,
    }),
  });

  if (!res.ok) {
    throw new Error(`gemini_http_${res.status}`);
  }
  const payload = await res.json();
  return String(payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
}

export async function callModel<T = Record<string, unknown>>(
  params: CallModelParams
): Promise<CallModelResult<T>> {
  const provider = (Deno.env.get('AI_PROVIDER') ?? '').toLowerCase().trim();
  const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
  const geminiKey = Deno.env.get('GEMINI_API_KEY')?.trim();

  const useAnthropic =
    (provider === 'anthropic' && Boolean(anthropicKey)) ||
    (!provider && Boolean(anthropicKey) && !geminiKey);
  const useGemini =
    (provider === 'gemini' && Boolean(geminiKey)) ||
    (!provider && Boolean(geminiKey));

  if (!useAnthropic && !useGemini) {
    return {
      data: params.mockBuilder() as T,
      model: 'mock',
      isMock: true,
    };
  }

  const model = useAnthropic
    ? Deno.env.get('AI_MODEL')?.trim() || 'claude-sonnet-5-5'
    : Deno.env.get('AI_MODEL')?.trim() || 'gemini-2.5-flash';

  const systemPrompt = params.json
    ? `${params.system}\n\nRespond with strict valid JSON only. No markdown code fences.`
    : params.system;

  for (let attempt = 0; attempt < 2; attempt++) {
    const userPrompt =
      attempt === 0
        ? params.user
        : `${params.user}\n\nIMPORTANT: Your previous response was not valid JSON. Output ONLY a single valid JSON object.`;

    const raw = useAnthropic
      ? await invokeAnthropic(anthropicKey!, model, systemPrompt, userPrompt, params.images)
      : await invokeGemini(geminiKey!, model, systemPrompt, userPrompt, params.images, params.json);

    if (!params.json) {
      return { data: { text: raw } as unknown as T, model, isMock: false };
    }

    try {
      const parsed = parseJsonStrict(raw);
      return { data: parsed as T, model, isMock: false };
    } catch {
      if (attempt === 1) throw new Error('model_invalid_json');
    }
  }

  throw new Error('model_failed');
}
