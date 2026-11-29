import { getNow } from '../config';
import { DeliverySlot, OrderStatus, ProduceUnit } from '../types/database';

export function formatINR(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(num)}`;
}

export function formatProduceUnit(price: number, unit: ProduceUnit | string = 'kg'): string {
  return `${formatINR(price)} per ${unit}`;
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return 'Not listed';
  const d = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function daysSinceHarvest(harvestDateStr: string | null | undefined): number | null {
  if (!harvestDateStr) return null;
  const now = getNow();
  const nowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const h = new Date(`${harvestDateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(h.getTime())) return null;
  const diffMs = nowDate.getTime() - h.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function formatRelativeHarvest(harvestDateStr: string | null | undefined): string {
  const diff = daysSinceHarvest(harvestDateStr);
  if (diff === null) return 'Harvest date not listed';
  if (diff <= 0) return 'Harvested today';
  if (diff === 1) return 'Harvested yesterday';
  return `Harvested ${diff} days ago`;
}

export function formatSlotLabel(slot: DeliverySlot | string | null | undefined): string {
  if (!slot) return 'Not scheduled';
  if (slot === '8 AM-12 PM') return '8 AM to 12 PM';
  if (slot === '4 PM-8 PM') return '4 PM to 8 PM';
  return slot;
}

export function getTodayDateString(): string {
  // Use the user's local calendar date; avoid UTC date shifts from toISOString().
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTomorrowDateString(): string {
  // Delivery scheduling must use the real current date, not the frozen demo clock.
  // Otherwise the checkout calendar eventually offers dates that are already in the past.
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const y = tomorrow.getFullYear();
  const m = String(tomorrow.getMonth() + 1).padStart(2, '0');
  const d = String(tomorrow.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDeliveryLateness(
  deliveryDate: string | null,
  deliverySlot: DeliverySlot | null,
  status: OrderStatus
): 'none' | 'late_4_to_6' | 'late_over_6' {
  if (!deliveryDate || !deliverySlot) return 'none';
  if (status === 'delivered' || status === 'cancelled' || status === 'rejected') return 'none';

  const endHour = deliverySlot === '8 AM-12 PM' ? '12:00:00' : '20:00:00';
  const slotEnd = new Date(`${deliveryDate}T${endHour}+05:30`);
  if (Number.isNaN(slotEnd.getTime())) return 'none';

  const diffHours = (getNow().getTime() - slotEnd.getTime()) / (1000 * 60 * 60);
  if (diffHours > 6) return 'late_over_6';
  if (diffHours > 4) return 'late_4_to_6';
  return 'none';
}

export function producePluralTitle(name: string): string {
  const lower = name.trim().toLowerCase();
  const map: Record<string, string> = {
    carrot: 'carrots',
    tomato: 'tomatoes',
    spinach: 'spinach',
    beetroot: 'beetroot',
    cucumber: 'cucumbers',
    beans: 'beans',
    okra: 'okra',
    capsicum: 'capsicum',
    brinjal: 'brinjals',
    coriander: 'coriander',
    'bottle gourd': 'bottle gourd',
    'green peas': 'green peas',
  };
  return map[lower] ?? lower;
}

export const ORDER_STATUS_MEANING: Record<OrderStatus, string> = {
  placed: 'Order received',
  confirmed: 'Farm has accepted',
  packed: 'Being packed',
  out_for_delivery: 'On the way',
  delivered: 'Arrived',
  rejected: 'Refused at the door',
  cancelled: 'Cancelled before packing',
};

function extractErrorText(error: unknown): {
  raw: string;
  details: string;
  hint: string;
  codeStr: string;
  combinedLower: string;
} {
  const errObj =
    error && typeof error === 'object'
      ? (error as {
          message?: unknown;
          error_description?: unknown;
          error?: unknown;
          details?: unknown;
          hint?: unknown;
          code?: unknown;
        })
      : null;

  const raw = (
    typeof error === 'string'
      ? error
      : errObj && typeof errObj.message === 'string' && errObj.message.trim()
      ? errObj.message
      : errObj && typeof errObj.error_description === 'string' && errObj.error_description.trim()
      ? errObj.error_description
      : errObj && typeof errObj.error === 'string' && errObj.error.trim()
      ? errObj.error
      : ''
  ).trim();

  const details = errObj && typeof errObj.details === 'string' ? errObj.details.trim() : '';
  const hint = errObj && typeof errObj.hint === 'string' ? errObj.hint.trim() : '';
  const codeStr = errObj && typeof errObj.code === 'string' ? errObj.code.trim() : '';
  const combinedLower = `${raw} ${details} ${hint} ${codeStr}`.toLowerCase();
  return { raw, details, hint, codeStr, combinedLower };
}

export function isMissingRelationOrFunctionError(error: unknown): boolean {
  if (!error) return false;
  const { codeStr, combinedLower } = extractErrorText(error);
  return (
    codeStr === '42P01' ||
    codeStr === 'PGRST202' ||
    codeStr === 'PGRST205' ||
    combinedLower.includes('could not find the function') ||
    combinedLower.includes('could not find the table') ||
    (combinedLower.includes('relation') && combinedLower.includes('does not exist')) ||
    (combinedLower.includes('function') && combinedLower.includes('does not exist'))
  );
}

export function isSupabaseSetupNeededError(error: unknown): boolean {
  if (!error) return false;
  const { combinedLower } = extractErrorText(error);
  return (
    isMissingRelationOrFunctionError(error) ||
    combinedLower.includes('bucket not found') ||
    combinedLower.includes('required supabase tables or functions are missing') ||
    combinedLower.includes('photo storage bucket is not set up') ||
    combinedLower.includes('supabase setup sql')
  );
}

function extractMissingObjectName(raw: string): string | null {
  const fnMatch = raw.match(/could not find the function\s+([a-z0-9_.]+)/i);
  if (fnMatch?.[1]) return fnMatch[1].replace(/^public\./i, '');
  const tblMatch = raw.match(/could not find the table\s+['"]?([a-z0-9_.]+)['"]?/i);
  if (tblMatch?.[1]) return tblMatch[1].replace(/^public\./i, '');
  const relMatch = raw.match(/relation\s+["']?([a-z0-9_.]+)["']?\s+does not exist/i);
  if (relMatch?.[1]) return relMatch[1].replace(/^public\./i, '');
  return null;
}

export function friendlyErrorMessage(error: unknown): string {
  const { raw, combinedLower } = extractErrorText(error);

  const code = raw.split(':')[0].trim();

  const map: Record<string, string> = {
    not_signed_in: 'Please sign in to continue.',
    shoppers_only: 'Only shopper accounts can place orders.',
    basket_empty: 'Your basket is empty. Add a batch before checking out.',
    invalid_delivery: 'Please choose a valid delivery date and time slot.',
    guide_not_shown: 'Please review the Expectation Guide before placing your order.',
    invalid_quantity: 'Please choose a valid quantity for each item.',
    batch_unavailable: 'One of the batches in your basket is no longer available.',
    guide_not_approved: 'A batch in your basket does not have an approved guide yet.',
    stock_changed: 'Stock changed while you were ordering. Please review your basket.',
    cannot_cancel_after_packing: 'This order is already packed or on the way, so it can no longer be cancelled.',
    cannot_reject_now: 'You can only reject an order while it is out for delivery.',
    photo_required: 'Please upload a photo taken at delivery to continue.',
    order_not_delivered: 'You can only report a delivery problem after the order arrives.',
    already_claimed: 'A refund request is already open for this item.',
    item_not_in_order: 'That item was not found on this order.',
    invalid_transition: 'That order status step is not allowed right now.',
    not_allowed: 'You do not have permission to perform this action.',
    shelf_life_required: 'Please enter the estimated shelf life in days before publishing.',
    storage_required: 'Please enter storage instructions before publishing.',
    only_drafts_can_be_approved: 'Only draft guides can be approved.',
    only_drafts_can_be_edited: 'Only draft guides can be edited.',
    reason_required: 'Please enter a short reason before submitting.',
    details_missing: 'Please fill in harvest date, stock, price, and add at least 2 photos.',
    photo_blurry: 'This photo is blurry. Please take it again in daylight.',
    photo_irrelevant: 'One of the photos does not seem to show this produce clearly. Please upload clear photos of the batch.',
    invalid_issue: 'Please choose a valid issue type.',
    invalid_decision: 'Please choose Approve or Request Changes.',
    guide_not_found: 'We could not find that guide.',
    batch_not_found: 'We could not find that batch.',
    guide_batch_mismatch: 'This Expectation Guide does not belong to the selected batch.',
    already_approved: 'This Expectation Guide is already approved and published.',
    invalid_status_transition: 'This guide status cannot perform that action right now.',
    approval_not_persisted: 'The workflow responded, but the guide has not been marked approved yet.',
    guide_not_saved: 'The n8n workflow responded, but no new draft guide was saved for this batch. Please try again.',
    ambiguous_guide_created: 'Multiple new draft guides were created concurrently for this batch. Please refresh and check your guide versions.',
    stale_guide_returned: 'An older guide was matched instead of a new draft. Please try again.',
    invalid_guide_status: 'The retrieved guide status is not valid for this step. Please refresh and try again.',
    photo_download_failed: 'Could not read one of the uploaded batch photos from storage. Please retry.',
    n8n_not_configured: 'The n8n workflow webhook URL is not configured yet.',
    n8n_token_missing: 'The n8n authentication token secret is not configured yet.',
    n8n_timeout: 'The n8n workflow took too long to respond. Please try again.',
    n8n_unreachable: 'Could not reach the n8n workflow. Please try again.',
    order_not_found: 'We could not find that order.',
  };

  if (map[code]) return map[code];
  for (const [k, msg] of Object.entries(map)) {
    if (raw.includes(k)) return msg;
  }

  if (combinedLower.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please check and try again.';
  }
  if (combinedLower.includes('email not confirmed')) {
    return 'Your email address is not confirmed yet.';
  }
  if (combinedLower.includes('already registered')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (combinedLower.includes('bucket not found')) {
    return 'Photo storage bucket is not set up in Supabase (delivery-photos / batch-photos). Use "Copy setup SQL" below and click Run in Supabase SQL Editor.';
  }
  if (
    combinedLower.includes('row-level security') ||
    combinedLower.includes('permission denied')
  ) {
    return 'Permission denied by Supabase security policy. Please ensure you are signed in with a linked profile and the Supabase setup SQL policies are applied.';
  }
  if (
    combinedLower.includes('maximum allowed size') ||
    combinedLower.includes('payload too large') ||
    combinedLower.includes('entity too large')
  ) {
    return 'This photo is too large to upload. Please choose a smaller image.';
  }
  if (combinedLower.includes('mime type') || combinedLower.includes('invalid mime')) {
    return 'Unsupported image format. Please choose a JPG, PNG, or WebP photo.';
  }
  if (
    combinedLower.includes('jwt expired') ||
    combinedLower.includes('invalid jwt') ||
    combinedLower.includes('refresh_token_not_found') ||
    combinedLower.includes('session_not_found')
  ) {
    return 'Your session has expired. Please sign out and sign in again.';
  }
  if (isMissingRelationOrFunctionError(error)) {
    const missingName = extractMissingObjectName(raw);
    return missingName
      ? `One-time Supabase setup needed (missing: ${missingName}). Click "Copy setup SQL" below, paste it into Supabase SQL Editor, and click Run.`
      : 'One-time Supabase setup needed (some tables or functions are missing). Click "Copy setup SQL" below, paste it into Supabase SQL Editor, and click Run.';
  }
  if (combinedLower.includes('network') || combinedLower.includes('failed to fetch')) {
    return 'Could not reach the server. Please check your connection and try again.';
  }

  if (raw && raw.includes(' ')) {
    return raw.length > 260 ? `${raw.slice(0, 257)}...` : raw;
  }

  return 'Something went wrong. Please try again in a moment.';
}
