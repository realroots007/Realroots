import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BatchPhoto,
  BatchWithDetails,
  ExpectationGuide,
  Farm,
  Order,
  OrderItem,
  OrderWithItems,
  Product,
} from '../types/database';

export type BatchInclude = 'product' | 'farm' | 'photos' | 'guides';

export function isEligiblePublishedGuideStatus(status: unknown): boolean {
  const norm = String(status ?? '').trim().toLowerCase();
  return norm === 'approved' || norm === 'published';
}

export function isEligibleShopBatchStatus(
  status: unknown,
  hasApprovedGuide: boolean
): boolean {
  if (!hasApprovedGuide) return false;
  const norm = String(status ?? '').trim().toLowerCase();
  return (
    norm === 'active' ||
    norm === 'sold_out' ||
    norm === 'published' ||
    norm === 'approved' ||
    norm === 'draft'
  );
}

export function isOrderableBatchStatus(
  status: unknown,
  stockQty: number,
  hasApprovedGuide: boolean
): boolean {
  if (!hasApprovedGuide || stockQty <= 0) return false;
  const norm = String(status ?? '').trim().toLowerCase();
  return norm === 'active' || norm === 'published';
}

export function selectLatestPublishedGuide(
  guides: ExpectationGuide[] | null | undefined
): ExpectationGuide | undefined {
  if (!Array.isArray(guides) || guides.length === 0) return undefined;
  return [...guides]
    .filter((g) => isEligiblePublishedGuideStatus(g.status))
    .sort((a, b) => {
      const verDiff = Number(b.version ?? 0) - Number(a.version ?? 0);
      if (verDiff !== 0) return verDiff;
      return String(b.published_at ?? b.approved_at ?? b.created_at ?? '').localeCompare(
        String(a.published_at ?? a.approved_at ?? a.created_at ?? '')
      );
    })[0];
}

export function getValidBatchPhotos(
  photos: BatchPhoto[] | null | undefined
): BatchPhoto[] {
  if (!Array.isArray(photos) || photos.length === 0) return [];
  return [...photos]
    .filter((p) => typeof p?.storage_path === 'string' && p.storage_path.trim().length > 0)
    .sort((a, b) => {
      const primaryDiff = Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary));
      if (primaryDiff !== 0) return primaryDiff;
      return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
    });
}

export function selectPrimaryBatchPhoto(
  photos: BatchPhoto[] | null | undefined
): BatchPhoto | null {
  return getValidBatchPhotos(photos)[0] ?? null;
}

export function isSchemaRelationshipError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(e.code ?? '').trim();
  const text = `${String(e.message ?? '')} ${String(e.details ?? '')}`.toLowerCase();
  return (
    code === 'PGRST200' ||
    text.includes('could not find a relationship between') ||
    (text.includes('relationship') && text.includes('schema cache'))
  );
}

export interface FetchBatchesOptions {
  ids?: string[];
  batchId?: string;
  farmId?: string;
  statuses?: string[];
  minStockGt0?: boolean;
  orderBy?: 'harvest_date' | 'created_at';
  include?: BatchInclude[];
}

export async function fetchBatchesWithRelations(
  sb: SupabaseClient,
  options: FetchBatchesOptions
): Promise<{ data: BatchWithDetails[]; error: unknown }> {
  const include = options.include ?? ['product', 'farm', 'photos', 'guides'];
  const selectParts = ['*'];
  if (include.includes('product')) selectParts.push('product:products(*)');
  if (include.includes('farm')) selectParts.push('farm:farms(*)');
  if (include.includes('photos')) selectParts.push('photos:batch_photos(*)');
  if (include.includes('guides')) selectParts.push('guides:expectation_guides(*)');

  if (options.ids && options.ids.length === 0) {
    return { data: [], error: null };
  }

  // 1. Try native embedded PostgREST query
  let q = sb.from('batches').select(selectParts.join(', '));
  if (options.batchId) q = q.eq('id', options.batchId);
  if (options.ids) q = q.in('id', options.ids);
  if (options.farmId) q = q.eq('farm_id', options.farmId);
  if (options.statuses && options.statuses.length > 0) q = q.in('status', options.statuses);
  if (options.minStockGt0) q = q.gt('stock_qty', 0);
  if (options.orderBy) q = q.order(options.orderBy, { ascending: false });

  const { data: embeddedData, error: embeddedErr } = await q;
  if (!embeddedErr) {
    return { data: (embeddedData ?? []) as unknown as BatchWithDetails[], error: null };
  }

  if (!isSchemaRelationshipError(embeddedErr)) {
    return { data: [], error: embeddedErr };
  }

  // 2. Fallback: fetch flat tables and stitch relationships client-side
  let flatQ = sb.from('batches').select('*');
  if (options.batchId) flatQ = flatQ.eq('id', options.batchId);
  if (options.ids) flatQ = flatQ.in('id', options.ids);
  if (options.farmId) flatQ = flatQ.eq('farm_id', options.farmId);
  if (options.statuses && options.statuses.length > 0) flatQ = flatQ.in('status', options.statuses);
  if (options.minStockGt0) flatQ = flatQ.gt('stock_qty', 0);
  if (options.orderBy) flatQ = flatQ.order(options.orderBy, { ascending: false });

  const { data: batchRows, error: flatErr } = await flatQ;
  if (flatErr) {
    return { data: [], error: flatErr };
  }

  const rawBatches = (batchRows ?? []) as BatchWithDetails[];
  if (rawBatches.length === 0) {
    return { data: [], error: null };
  }

  const batchIds = rawBatches.map((b) => b.id);
  const productIds = Array.from(new Set(rawBatches.map((b) => b.product_id).filter(Boolean)));
  const farmIds = Array.from(new Set(rawBatches.map((b) => b.farm_id).filter(Boolean)));

  const [prodRes, farmRes, photoRes, guideRes] = await Promise.all([
    include.includes('product') && productIds.length > 0
      ? sb.from('products').select('*').in('id', productIds)
      : Promise.resolve({ data: [], error: null }),
    include.includes('farm') && farmIds.length > 0
      ? sb.from('farms').select('*').in('id', farmIds)
      : Promise.resolve({ data: [], error: null }),
    include.includes('photos') && batchIds.length > 0
      ? sb.from('batch_photos').select('*').in('batch_id', batchIds)
      : Promise.resolve({ data: [], error: null }),
    include.includes('guides') && batchIds.length > 0
      ? sb.from('expectation_guides').select('*').in('batch_id', batchIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (prodRes.error) return { data: [], error: prodRes.error };
  if (farmRes.error) return { data: [], error: farmRes.error };
  if (photoRes.error) return { data: [], error: photoRes.error };
  if (guideRes.error) return { data: [], error: guideRes.error };

  const productsById = new Map<string, Product>();
  for (const p of (prodRes.data ?? []) as Product[]) productsById.set(p.id, p);

  const farmsById = new Map<string, Farm>();
  for (const f of (farmRes.data ?? []) as Farm[]) farmsById.set(f.id, f);

  const photosByBatchId = new Map<string, BatchPhoto[]>();
  for (const ph of (photoRes.data ?? []) as BatchPhoto[]) {
    const arr = photosByBatchId.get(ph.batch_id) ?? [];
    arr.push(ph);
    photosByBatchId.set(ph.batch_id, arr);
  }

  const guidesByBatchId = new Map<string, ExpectationGuide[]>();
  for (const g of (guideRes.data ?? []) as ExpectationGuide[]) {
    const arr = guidesByBatchId.get(g.batch_id) ?? [];
    arr.push(g);
    guidesByBatchId.set(g.batch_id, arr);
  }

  const stitched: BatchWithDetails[] = rawBatches.map((b) => ({
    ...b,
    ...(include.includes('product') ? { product: productsById.get(b.product_id) } : {}),
    ...(include.includes('farm') ? { farm: farmsById.get(b.farm_id) } : {}),
    ...(include.includes('photos') ? { photos: photosByBatchId.get(b.id) ?? [] } : {}),
    ...(include.includes('guides') ? { guides: guidesByBatchId.get(b.id) ?? [] } : {}),
  }));

  return { data: stitched, error: null };
}

export interface FetchOrdersOptions {
  shopperProfileId?: string;
  orderIds?: string[];
  orderId?: string;
  includeBatchGuides?: boolean;
}

export async function fetchOrdersWithRelations(
  sb: SupabaseClient,
  options: FetchOrdersOptions
): Promise<{ data: OrderWithItems[]; error: unknown }> {
  if (options.orderIds && options.orderIds.length === 0) {
    return { data: [], error: null };
  }

  const batchEmbed = options.includeBatchGuides
    ? 'batch:batches(*, product:products(*), farm:farms(*), guides:expectation_guides(*))'
    : 'batch:batches(*, product:products(*), farm:farms(*))';

  let q = sb.from('orders').select(
    `*,
     items:order_items(
       *,
       ${batchEmbed},
       guide:expectation_guides(*)
     )`
  );
  if (options.shopperProfileId) q = q.eq('shopper_profile_id', options.shopperProfileId);
  if (options.orderIds) q = q.in('id', options.orderIds);
  if (options.orderId) q = q.eq('id', options.orderId);
  q = q.order('created_at', { ascending: false });

  const { data: embeddedData, error: embeddedErr } = await q;
  if (!embeddedErr) {
    return { data: (embeddedData ?? []) as unknown as OrderWithItems[], error: null };
  }

  if (!isSchemaRelationshipError(embeddedErr)) {
    return { data: [], error: embeddedErr };
  }

  let flatQ = sb.from('orders').select('*');
  if (options.shopperProfileId) flatQ = flatQ.eq('shopper_profile_id', options.shopperProfileId);
  if (options.orderIds) flatQ = flatQ.in('id', options.orderIds);
  if (options.orderId) flatQ = flatQ.eq('id', options.orderId);
  flatQ = flatQ.order('created_at', { ascending: false });

  const { data: orderRows, error: orderErr } = await flatQ;
  if (orderErr) return { data: [], error: orderErr };

  const rawOrders = (orderRows ?? []) as Order[];
  if (rawOrders.length === 0) return { data: [], error: null };

  const orderIds = rawOrders.map((o) => o.id);
  const { data: itemRows, error: itemErr } = await sb
    .from('order_items')
    .select('*')
    .in('order_id', orderIds);
  if (itemErr) return { data: [], error: itemErr };

  const rawItems = (itemRows ?? []) as OrderItem[];
  const batchIds = Array.from(new Set(rawItems.map((i) => i.batch_id).filter(Boolean)));
  const guideIds = Array.from(
    new Set(rawItems.map((i) => i.guide_id).filter((g): g is string => Boolean(g)))
  );

  const batchIncludes: BatchInclude[] = options.includeBatchGuides
    ? ['product', 'farm', 'guides']
    : ['product', 'farm'];

  const [batchesRes, guidesRes] = await Promise.all([
    batchIds.length > 0
      ? fetchBatchesWithRelations(sb, { ids: batchIds, include: batchIncludes })
      : Promise.resolve({ data: [] as BatchWithDetails[], error: null }),
    guideIds.length > 0
      ? sb.from('expectation_guides').select('*').in('id', guideIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (batchesRes.error) return { data: [], error: batchesRes.error };
  if (guidesRes.error) return { data: [], error: guidesRes.error };

  const batchesById = new Map<string, BatchWithDetails>();
  for (const b of batchesRes.data) batchesById.set(b.id, b);

  const guidesById = new Map<string, ExpectationGuide>();
  for (const g of (guidesRes.data ?? []) as ExpectationGuide[]) guidesById.set(g.id, g);

  const itemsByOrderId = new Map<string, OrderItem[]>();
  for (const it of rawItems) {
    const stitchedItem: OrderItem = {
      ...it,
      batch: batchesById.get(it.batch_id),
      guide: it.guide_id ? guidesById.get(it.guide_id) ?? null : null,
    };
    const arr = itemsByOrderId.get(it.order_id) ?? [];
    arr.push(stitchedItem);
    itemsByOrderId.set(it.order_id, arr);
  }

  const stitchedOrders: OrderWithItems[] = rawOrders.map((o) => ({
    ...o,
    items: itemsByOrderId.get(o.id) ?? [],
  }));

  return { data: stitchedOrders, error: null };
}

export async function fetchFarmerOrderItemsWithRelations(
  sb: SupabaseClient,
  farmId: string
): Promise<{
  data: Array<OrderItem & { order?: Order }>;
  error: unknown;
}> {
  const { data: embeddedData, error: embeddedErr } = await sb
    .from('order_items')
    .select(
      `*,
       batch:batches!inner(*, product:products(*)),
       order:orders(*)`
    )
    .eq('batch.farm_id', farmId);

  if (!embeddedErr) {
    return {
      data: (embeddedData ?? []) as unknown as Array<OrderItem & { order?: Order }>,
      error: null,
    };
  }

  if (!isSchemaRelationshipError(embeddedErr)) {
    return { data: [], error: embeddedErr };
  }

  const farmBatchesRes = await fetchBatchesWithRelations(sb, {
    farmId,
    include: ['product'],
  });
  if (farmBatchesRes.error) return { data: [], error: farmBatchesRes.error };
  if (farmBatchesRes.data.length === 0) return { data: [], error: null };

  const batchesById = new Map<string, BatchWithDetails>();
  for (const b of farmBatchesRes.data) batchesById.set(b.id, b);

  const { data: itemRows, error: itemErr } = await sb
    .from('order_items')
    .select('*')
    .in('batch_id', Array.from(batchesById.keys()));
  if (itemErr) return { data: [], error: itemErr };

  const rawItems = (itemRows ?? []) as OrderItem[];
  if (rawItems.length === 0) return { data: [], error: null };

  const orderIds = Array.from(new Set(rawItems.map((i) => i.order_id).filter(Boolean)));
  const { data: orderRows, error: orderErr } = await sb
    .from('orders')
    .select('*')
    .in('id', orderIds);
  if (orderErr) return { data: [], error: orderErr };

  const ordersById = new Map<string, Order>();
  for (const o of (orderRows ?? []) as Order[]) ordersById.set(o.id, o);

  const stitched = rawItems.map((it) => ({
    ...it,
    batch: batchesById.get(it.batch_id),
    order: ordersById.get(it.order_id),
  }));

  return { data: stitched, error: null };
}
