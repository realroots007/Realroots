import type { ExpectationGuide, GuideContentJson } from '../types/database';

export interface ResolvedGuideContent {
  whatToExpect: string[];
  shelfLifeDays: number | null;
  freshnessSummary: string;
  storageInstructions: string;
  comparisonSummary: string;
  looksLike: string;
  whatToKnow: string;
  importantNote: string;
  draftText: string;
}

type SectionKey =
  | 'whatToExpect'
  | 'shelfLife'
  | 'freshnessSummary'
  | 'storage'
  | 'comparisonSummary'
  | 'looksLike'
  | 'whatToKnow'
  | 'importantNote';

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parsePositiveIntDays(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.round(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d{1,3}$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    const dayMatch = trimmed.match(/(\d{1,3})(?:\s*[-–to]+\s*\d{1,3})?\s*(?:day|days|d)\b/i);
    if (dayMatch?.[1]) {
      const n = Number(dayMatch[1]);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
  }
  return null;
}

function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  if (typeof val === 'string') {
    return val
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').trim())
      .filter(Boolean);
  }
  return [];
}

function tryParseJsonObject(raw: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 3 || raw == null) return null;

  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced?.[1]?.trim() || trimmed;
    if (!candidate.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) return null;

  for (const wrapperKey of [
    'expectation_guide',
    'expectationGuide',
    'guide',
    'content_json',
    'content',
    'data',
    'result',
    'payload',
  ]) {
    const nested = obj[wrapperKey];
    if (nested && (typeof nested === 'object' || typeof nested === 'string')) {
      const unwrapped = tryParseJsonObject(nested, depth + 1);
      if (unwrapped && hasAnyGuideKeys(unwrapped)) {
        return { ...unwrapped, ...obj };
      }
    }
  }

  return obj;
}

function hasAnyGuideKeys(obj: Record<string, unknown>): boolean {
  const keys = [
    'what_to_expect',
    'whatToExpect',
    'normal_variation',
    'looks_like',
    'looksLike',
    'storage',
    'storage_instructions',
    'storageInstructions',
    'shelf_life_days',
    'shelfLifeDays',
    'shelf_life',
    'comparison_summary',
    'comparisonSummary',
    'what_to_know',
    'whatToKnow',
    'important_note',
    'importantNote',
  ];
  return keys.some((k) => k in obj);
}

function pickFirstString(obj: Record<string, unknown> | null, keys: string[]): string | null {
  if (!obj) return null;
  for (const k of keys) {
    const v = nonEmptyString(obj[k]);
    if (v) return v;
  }
  return null;
}

function pickFirstBullets(obj: Record<string, unknown> | null, keys: string[]): string[] {
  if (!obj) return [];
  for (const k of keys) {
    if (k in obj) {
      const parsed = parseStringArray(obj[k]);
      if (parsed.length > 0) return parsed;
    }
  }
  return [];
}

function pickFirstDays(obj: Record<string, unknown> | null, keys: string[]): number | null {
  if (!obj) return null;
  for (const k of keys) {
    if (k in obj) {
      const parsed = parsePositiveIntDays(obj[k]);
      if (parsed != null) return parsed;
    }
  }
  return null;
}

const HEADING_PATTERNS: Array<{ key: SectionKey; pattern: RegExp }> = [
  {
    key: 'whatToExpect',
    pattern:
      /^(?:what to expect(?: from this batch)?|normal variations?|natural variations?|expected variations?|key expectations)$/i,
  },
  {
    key: 'shelfLife',
    pattern:
      /^(?:shelf[\s-]?life(?:\s*\(?(?:in\s+)?days\)?)?|estimated shelf[\s-]?life)$/i,
  },
  {
    key: 'freshnessSummary',
    pattern: /^(?:freshness(?:\s*&\s*storage)?|freshness summary)$/i,
  },
  {
    key: 'storage',
    pattern: /^(?:storage(?:\s+(?:instructions|guidance|guide|tips))?|how to store)$/i,
  },
  {
    key: 'comparisonSummary',
    pattern:
      /^(?:(?:this\s+)?batch\s+vs\.?\s+store\s+look(?:\s+(?:comparison|sentence|summary))?|store\s+look\s+comparison|comparison(?:\s+summary)?|vs\.?\s+store\s+look|how it compares)$/i,
  },
  {
    key: 'looksLike',
    pattern: /^(?:this batch|what (?:this batch|it) looks like|looks like|batch appearance|appearance)$/i,
  },
  {
    key: 'whatToKnow',
    pattern:
      /^(?:what to know(?:\s*\/\s*shopper takeaway)?|shopper takeaway|good to know|things to know|key notes)$/i,
  },
  {
    key: 'importantNote',
    pattern: /^(?:important note|guidance note|disclaimer)$/i,
  },
];

function matchSectionHeading(line: string): { key: SectionKey; remainder: string } | null {
  const cleaned = line
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/^(?:\d+[.)]|[-*•])\s*/, '')
    .trim();

  if (!cleaned) return null;

  // Case 1: Labelled inline or trailing colon (`**Storage:** Keep cool` or `Storage: Keep cool`)
  const colonIdx = cleaned.indexOf(':');
  if (colonIdx > 0) {
    const labelPart = cleaned
      .slice(0, colonIdx)
      .replace(/^[*_`]+|[*_`]+$/g, '')
      .trim();
    const restPart = cleaned
      .slice(colonIdx + 1)
      .replace(/^[*_`]+\s*/, '')
      .trim();

    for (const entry of HEADING_PATTERNS) {
      if (entry.pattern.test(labelPart)) {
        return { key: entry.key, remainder: restPart };
      }
    }
  }

  // Case 2: Standalone heading line (`## What to expect` or `**What to know**`)
  const standaloneLabel = cleaned.replace(/^[*_`]+|[*_`]+$/g, '').trim();
  for (const entry of HEADING_PATTERNS) {
    if (entry.pattern.test(standaloneLabel)) {
      return { key: entry.key, remainder: '' };
    }
  }

  return null;
}

function parseDraftTextSections(draftText: string): {
  matchedAnyHeading: boolean;
  whatToExpect: string[];
  shelfLifeDays: number | null;
  freshnessSummary: string | null;
  storageInstructions: string | null;
  comparisonSummary: string | null;
  looksLike: string | null;
  whatToKnow: string | null;
  importantNote: string | null;
} {
  const lines = draftText.split(/\r?\n/);
  const buckets: Record<SectionKey, string[]> = {
    whatToExpect: [],
    shelfLife: [],
    freshnessSummary: [],
    storage: [],
    comparisonSummary: [],
    looksLike: [],
    whatToKnow: [],
    importantNote: [],
  };

  let activeKey: SectionKey | null = null;
  let matchedAnyHeading = false;

  for (const line of lines) {
    const heading = matchSectionHeading(line);
    if (heading) {
      matchedAnyHeading = true;
      activeKey = heading.key;
      if (heading.remainder) {
        buckets[activeKey].push(heading.remainder);
      }
      continue;
    }

    if (activeKey) {
      const trimmed = line.trim();
      if (trimmed) {
        buckets[activeKey].push(trimmed);
      }
    }
  }

  const whatToExpect = buckets.whatToExpect
    .map((l) => l.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').trim())
    .filter(Boolean);

  const shelfLifeRaw = buckets.shelfLife.join(' ').trim();
  const shelfLifeDays = parsePositiveIntDays(shelfLifeRaw);

  const joinSection = (arr: string[]): string | null => {
    const joined = arr.join('\n').trim();
    return joined.length > 0 ? joined : null;
  };

  // AI guide drafts commonly put both observations under "Freshness & Storage".
  // Split explicit storage guidance from freshness observations so both render
  // in their own fields on the farmer, shop and product pages.
  const freshnessLines: string[] = [];
  const combinedStorageLines: string[] = [];
  for (const rawLine of buckets.freshnessSummary) {
    const line = rawLine.trim();
    if (!line) continue;
    if (
      /^(?:specific\s+)?storage instructions?\b/i.test(line) ||
      /^(?:storage|how to store)\s*:/i.test(line) ||
      /^(?:store|keep|refrigerate|freeze|avoid storing)\b/i.test(line)
    ) {
      combinedStorageLines.push(line.replace(/^(?:storage|how to store)\s*:\s*/i, ''));
    } else {
      freshnessLines.push(line);
    }
  }

  return {
    matchedAnyHeading,
    whatToExpect,
    shelfLifeDays,
    freshnessSummary: joinSection(freshnessLines),
    storageInstructions: joinSection([...buckets.storage, ...combinedStorageLines]),
    comparisonSummary: joinSection(buckets.comparisonSummary),
    looksLike: joinSection(buckets.looksLike),
    whatToKnow: joinSection(buckets.whatToKnow),
    importantNote: joinSection(buckets.importantNote),
  };
}

/**
 * Deterministically maps an `ExpectationGuide` row (`content_json`, flat columns,
 * and saved `draft_text`) into structured fields without inventing missing values
 * or mutating `draft_text`.
 */
export function resolveGuideContent(
  guide: Pick<
    ExpectationGuide,
    'content_json' | 'draft_text' | 'comparison_summary' | 'shelf_life_days' | 'storage_instructions'
  > | null | undefined
): ResolvedGuideContent {
  if (!guide) {
    return {
      whatToExpect: [],
      shelfLifeDays: null,
      freshnessSummary: '',
      storageInstructions: '',
      comparisonSummary: '',
      looksLike: '',
      whatToKnow: '',
      importantNote: '',
      draftText: '',
    };
  }

  const draftText = typeof guide.draft_text === 'string' ? guide.draft_text : '';
  const contentObj = tryParseJsonObject(guide.content_json as GuideContentJson | unknown);
  const draftJsonObj = tryParseJsonObject(draftText);
  const draftSections = draftText.trim() ? parseDraftTextSections(draftText) : null;

  const whatToExpect =
    pickFirstBullets(contentObj, [
      'what_to_expect',
      'whatToExpect',
      'normal_variation',
      'normalVariation',
      'expected_variation',
      'expectations',
    ]);
  const resolvedWhatToExpect =
    whatToExpect.length > 0
      ? whatToExpect
      : (() => {
          const fromDraftJson = pickFirstBullets(draftJsonObj, [
            'what_to_expect',
            'whatToExpect',
            'normal_variation',
            'normalVariation',
            'expected_variation',
            'expectations',
          ]);
          if (fromDraftJson.length > 0) return fromDraftJson;
          return draftSections?.whatToExpect ?? [];
        })();

  const shelfLifeDays =
    parsePositiveIntDays(guide.shelf_life_days) ??
    pickFirstDays(contentObj, ['shelf_life_days', 'shelfLifeDays', 'shelf_life', 'shelfLife']) ??
    pickFirstDays(draftJsonObj, ['shelf_life_days', 'shelfLifeDays', 'shelf_life', 'shelfLife']) ??
    draftSections?.shelfLifeDays ??
    null;

  const freshnessSummary =
    pickFirstString(contentObj, ['freshness', 'freshness_summary', 'freshnessSummary']) ??
    pickFirstString(draftJsonObj, ['freshness', 'freshness_summary', 'freshnessSummary']) ??
    draftSections?.freshnessSummary ??
    '';

  const storageInstructions =
    nonEmptyString(guide.storage_instructions) ??
    pickFirstString(contentObj, [
      'storage',
      'storage_instructions',
      'storageInstructions',
      'how_to_store',
    ]) ??
    pickFirstString(draftJsonObj, [
      'storage',
      'storage_instructions',
      'storageInstructions',
      'how_to_store',
    ]) ??
    draftSections?.storageInstructions ??
    '';

  const comparisonSummary =
    nonEmptyString(guide.comparison_summary) ??
    pickFirstString(contentObj, [
      'comparison_summary',
      'comparisonSummary',
      'batch_vs_store_look',
      'batchVsStoreLook',
      'comparison',
    ]) ??
    pickFirstString(draftJsonObj, [
      'comparison_summary',
      'comparisonSummary',
      'batch_vs_store_look',
      'batchVsStoreLook',
      'comparison',
    ]) ??
    draftSections?.comparisonSummary ??
    '';

  const looksLikeFromSources =
    pickFirstString(contentObj, ['looks_like', 'looksLike', 'batch_appearance', 'appearance']) ??
    pickFirstString(draftJsonObj, ['looks_like', 'looksLike', 'batch_appearance', 'appearance']) ??
    draftSections?.looksLike;

  // Only fall back to raw `draft_text` for `looksLike` if `draft_text` is unstructured prose
  // (i.e. neither JSON nor multi-section formatted guide text).
  const looksLike =
    looksLikeFromSources ??
    (!draftJsonObj && !draftSections?.matchedAnyHeading ? nonEmptyString(draftText) ?? '' : '');

  const whatToKnow =
    pickFirstString(contentObj, ['what_to_know', 'whatToKnow', 'good_to_know', 'notes']) ??
    pickFirstString(draftJsonObj, ['what_to_know', 'whatToKnow', 'good_to_know', 'notes']) ??
    draftSections?.whatToKnow ??
    '';

  const importantNote =
    pickFirstString(contentObj, ['important_note', 'importantNote', 'disclaimer']) ??
    pickFirstString(draftJsonObj, ['important_note', 'importantNote', 'disclaimer']) ??
    draftSections?.importantNote ??
    '';

  return {
    whatToExpect: resolvedWhatToExpect,
    shelfLifeDays,
    freshnessSummary,
    storageInstructions,
    comparisonSummary,
    looksLike,
    whatToKnow,
    importantNote,
    draftText,
  };
}
