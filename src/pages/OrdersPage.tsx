import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Camera, CheckCircle2, Clock, Headphones, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  formatDate,
  formatINR,
  formatSlotLabel,
  getDeliveryLateness,
  ORDER_STATUS_MEANING,
} from '../lib/formatters';
import { getSupabaseClient } from '../lib/supabase';
import { fetchOrdersWithRelations } from '../lib/supabaseQueries';
import {
  ExpectationGuide,
  OrderItem,
  OrderStatus,
  OrderWithItems,
} from '../types/database';
import {
  ErrorBanner,
  GuideCard,
  PageSkeleton,
  RoleGate,
  StatusChip,
} from '../components/SharedUI';

const TIMELINE_STEPS: OrderStatus[] = [
  'placed',
  'confirmed',
  'packed',
  'out_for_delivery',
  'delivered',
];

export function OrdersPage() {
  return (
    <RoleGate allowed={['shopper']}>
      <OrdersView />
    </RoleGate>
  );
}

function OrdersView() {
  const { profile } = useAuth();
  const [orders, setOrders] = useState<OrderWithItems[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<unknown>(null);

  const [guideModal, setGuideModal] = useState<{
    guide: ExpectationGuide | null;
    produceName: string;
    guideShown: boolean;
  } | null>(null);

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('Appearance');

  const [problemOpen, setProblemOpen] = useState(false);
  const [problemStep, setProblemStep] = useState<1 | 2 | 3>(1);
  const [issueType, setIssueType] = useState<'spoiled' | 'wrong_item' | 'missing_item'>('spoiled');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [uploadedPhotoPath, setUploadedPhotoPath] = useState<string>('');
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [affectedQty, setAffectedQty] = useState<number>(1);

  const loadOrders = useCallback(async () => {
    if (!profile) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error: qErr } = await fetchOrdersWithRelations(sb, {
        shopperProfileId: profile.id,
      });

      if (qErr) throw qErr;
      const list = data;
      setOrders(list);
      if (!selectedId && list.length > 0) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [profile, selectedId]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const selectedOrder = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;

  const openGuideForItem = async (item: OrderItem) => {
    const produceName = item.batch?.product?.name ?? 'Produce';
    if (!item.guide_shown) {
      setGuideModal({ guide: null, produceName, guideShown: false });
      return;
    }
    if (item.guide) {
      setGuideModal({ guide: item.guide, produceName, guideShown: true });
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) return;
    const { data } = await sb
      .from('expectation_guides')
      .select('*')
      .eq('batch_id', item.batch_id)
      .eq('status', 'approved')
      .maybeSingle();
    setGuideModal({
      guide: (data as ExpectationGuide | null) ?? null,
      produceName,
      guideShown: true,
    });
  };

  const handleCancelOrder = async (orderId: string) => {
    const sb = getSupabaseClient();
    if (!sb) return;
    setActionBusy(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      const { error: rpcErr } = await sb.rpc('cancel_order', { p_order_id: orderId });
      if (rpcErr) throw rpcErr;
      setActionMsg('Order cancelled before packing. A full refund has been approved automatically.');
      await loadOrders();
    } catch (err) {
      setActionErr(err);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    setActionBusy(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      const { error: rpcErr } = await sb.rpc('reject_order', {
        p_order_id: selectedOrder.id,
        p_reason: rejectReason,
      });
      if (rpcErr) throw rpcErr;
      setRejectOpen(false);
      setActionMsg(
        'Your rejection is recorded. It is not a refund decision. Appearance alone is not a refund reason when the approved guide describes it.'
      );
      await loadOrders();
    } catch (err) {
      setActionErr(err);
    } finally {
      setActionBusy(false);
    }
  };

  const handleUploadDeliveryPhoto = async () => {
    if (!profile || !selectedOrder || !photoFile) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    if (photoFile.type && !photoFile.type.startsWith('image/')) {
      setActionErr('Please choose an image file (JPG, PNG, or WebP).');
      return;
    }
    if (photoFile.size > 10 * 1024 * 1024) {
      setActionErr('Please choose a photo smaller than 10 MB.');
      return;
    }
    setActionBusy(true);
    setActionErr(null);
    try {
      const rawExt = photoFile.name.includes('.') ? photoFile.name.split('.').pop()?.toLowerCase() : '';
      const extFromMime = photoFile.type.split('/')[1]?.toLowerCase().replace(/[^a-z0-9]/g, '');
      const ext = (rawExt && /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : extFromMime) || 'jpg';
      const path = `${profile.id}/${selectedOrder.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await sb.storage
        .from('delivery-photos')
        .upload(path, photoFile, {
          upsert: true,
          contentType: photoFile.type || 'image/jpeg',
        });
      if (upErr) throw upErr;
      setUploadedPhotoPath(path);
      if (selectedOrder.items.length > 0) {
        setSelectedItemId(selectedOrder.items[0].id);
        setAffectedQty(selectedOrder.items[0].quantity);
      }
      setProblemStep(3);
    } catch (err) {
      setActionErr(err);
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitProblem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder || !selectedItemId || !uploadedPhotoPath) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    setActionBusy(true);
    setActionErr(null);
    try {
      const { error: rpcErr } = await sb.rpc('report_problem', {
        p_order_id: selectedOrder.id,
        p_issue: issueType,
        p_order_item_id: selectedItemId,
        p_quantity: affectedQty,
        p_photo_path: uploadedPhotoPath,
      });
      if (rpcErr) throw rpcErr;
      setProblemOpen(false);
      setProblemStep(1);
      setPhotoFile(null);
      setUploadedPhotoPath('');
      setActionMsg('Your request is recorded. Our team will decide within 2 to 24 hours.');
      await loadOrders();
    } catch (err) {
      setActionErr(err);
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <PageSkeleton />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h1 className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#1e341d]">
        Your orders
      </h1>

      {Boolean(error) && <ErrorBanner error={error} onRetry={loadOrders} />}
      {Boolean(actionErr) && <ErrorBanner error={actionErr} />}
      {actionMsg && (
        <div role="status" className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 text-sm text-[#1e341d] font-medium">
          {actionMsg}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-8 text-center space-y-4">
          <p className="font-serif-brand text-xl font-bold text-[#1e341d]">
            You have no orders yet.
          </p>
          <Link
            to="/shop"
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium"
          >
            Browse this week&apos;s batches
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-3">
            {orders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => {
                  setSelectedId(o.id);
                  setActionMsg(null);
                  setActionErr(null);
                }}
                className={`w-full text-left rounded-2xl border p-4 space-y-2 cursor-pointer transition-colors ${
                  selectedOrder?.id === o.id
                    ? 'bg-[#e3ecd9] border-[#1e341d]'
                    : 'bg-[#f7e7d0] border-[#a89074]/40 hover:border-[#1e341d]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-[#1e341d]">{o.id}</span>
                  <span className="text-sm font-bold text-[#1e341d] tabular-nums">
                    {formatINR(o.total_amount)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip kind="order" status={o.status} />
                  {o.refund_status !== 'none' && <StatusChip kind="refund" status={o.refund_status} />}
                </div>
                <div className="text-xs text-[#3d1a06]/80">
                  Ordered {formatDate(o.created_at)}
                  {o.delivery_date ? ` · Slot ${formatDate(o.delivery_date)} (${formatSlotLabel(o.delivery_slot)})` : ''}
                </div>
              </button>
            ))}
          </div>

          {selectedOrder && (
            <div className="lg:col-span-7 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 sm:p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#a89074]/40">
                <div>
                  <div className="font-mono text-sm text-[#3d1a06]/80">{selectedOrder.id}</div>
                  <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
                    {ORDER_STATUS_MEANING[selectedOrder.status]}
                  </h2>
                  <p className="text-sm text-[#3d1a06]/85 mt-1">
                    Delivery: {formatDate(selectedOrder.delivery_date)} · {formatSlotLabel(selectedOrder.delivery_slot)}
                    {selectedOrder.delivery_area ? ` · ${selectedOrder.delivery_area}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusChip kind="order" status={selectedOrder.status} />
                  {selectedOrder.refund_status !== 'none' && (
                    <StatusChip kind="refund" status={selectedOrder.refund_status} />
                  )}
                </div>
              </div>

              {(() => {
                const lateness = getDeliveryLateness(
                  selectedOrder.delivery_date,
                  selectedOrder.delivery_slot,
                  selectedOrder.status
                );
                if (lateness === 'late_over_6') {
                  return (
                    <div className="rounded-xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 flex items-start gap-3 text-sm text-[#3d1a06]">
                      <AlertTriangle className="w-5 h-5 text-[#a8431f] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Running late — more than 6 hours late</div>
                        <p>More than 6 hours late. Our team will review a full refund.</p>
                      </div>
                    </div>
                  );
                }
                if (lateness === 'late_4_to_6') {
                  return (
                    <div className="rounded-xl bg-[#f6dcc8] border border-[#a89074] p-4 flex items-start gap-3 text-sm text-[#3d1a06]">
                      <Clock className="w-5 h-5 text-[#a8431f] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Running late</div>
                        <p>The reason will be shared by our team.</p>
                      </div>
                    </div>
                  );
                }
                return null;
              })()}

              <div>
                <h3 className="text-sm font-semibold text-[#1e341d] mb-3">Order progress</h3>
                <ol className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  {TIMELINE_STEPS.map((st, idx) => {
                    const currentIdx = TIMELINE_STEPS.indexOf(selectedOrder.status);
                    const isTerminated =
                      selectedOrder.status === 'rejected' || selectedOrder.status === 'cancelled';
                    const isDone = !isTerminated && currentIdx >= idx;
                    const showTerminalHere = isTerminated && idx === 1;

                    return (
                      <li
                        key={st}
                        className={`rounded-xl p-2.5 border text-center ${
                          showTerminalHere
                            ? 'bg-[#f6dcc8] border-[#a8431f]/50 text-[#a8431f] font-semibold'
                            : isDone
                            ? 'bg-[#e3ecd9] border-[#1e341d]/40 text-[#1e341d] font-semibold'
                            : 'bg-[#fcf6ec]/70 border-[#a89074]/30 text-[#3d1a06]/65'
                        }`}
                      >
                        {showTerminalHere
                          ? ORDER_STATUS_MEANING[selectedOrder.status]
                          : ORDER_STATUS_MEANING[st]}
                      </li>
                    );
                  })}
                </ol>
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#1e341d]">Items</h3>
                {selectedOrder.items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="font-serif-brand font-bold text-[#1e341d]">
                        {item.batch?.product?.name ?? item.batch_id} × {item.quantity}{' '}
                        {item.batch?.product?.unit ?? ''}
                      </div>
                      <div className="text-xs text-[#3d1a06]/80">
                        <span className="font-mono">{item.batch?.batch_code ?? item.batch_id}</span> ·{' '}
                        {formatINR(item.unit_price)} each ·{' '}
                        {item.guide_shown ? 'Guide shown: yes' : 'Placed before guides existed'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openGuideForItem(item)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#e3ecd9] text-[#1e341d] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Guide you saw at checkout
                    </button>
                  </div>
                ))}
                <div className="flex justify-between text-sm pt-1">
                  <span>Delivery fee</span>
                  <span className="tabular-nums">{formatINR(selectedOrder.delivery_fee)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-[#1e341d]">
                  <span>Total</span>
                  <span className="tabular-nums">{formatINR(selectedOrder.total_amount)}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-2 border-t border-[#a89074]/40">
                {(selectedOrder.status === 'placed' || selectedOrder.status === 'confirmed') && (
                  <div className="w-full space-y-2">
                    <p className="text-xs text-[#3d1a06]/85">
                      Orders can be cancelled before packing. Once packed, they cannot be cancelled.
                    </p>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleCancelOrder(selectedOrder.id)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a8431f] text-[#a8431f] text-sm font-semibold cursor-pointer"
                    >
                      Cancel order
                    </button>
                  </div>
                )}

                {selectedOrder.status === 'out_for_delivery' && (
                  <button
                    type="button"
                    onClick={() => setRejectOpen((v) => !v)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a8431f] text-[#a8431f] text-sm font-semibold cursor-pointer"
                  >
                    Reject at delivery
                  </button>
                )}

                {selectedOrder.status === 'delivered' && (
                  <button
                    type="button"
                    onClick={() => {
                      setProblemOpen((v) => !v);
                      setProblemStep(1);
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold cursor-pointer"
                  >
                    Report a problem
                  </button>
                )}

                <Link
                  to={`/support?order=${selectedOrder.id}`}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#1e341d] text-sm font-semibold inline-flex items-center gap-2"
                >
                  <Headphones className="w-4 h-4" />
                  <span>Ask support about this order</span>
                </Link>
              </div>

              {rejectOpen && selectedOrder.status === 'out_for_delivery' && (
                <form
                  onSubmit={handleRejectOrder}
                  className="rounded-xl bg-[#fcf6ec] border border-[#a8431f]/40 p-4 space-y-3"
                >
                  <h3 className="font-semibold text-[#3d1a06]">Reject at delivery</h3>
                  <p className="text-xs text-[#3d1a06]/85">
                    Appearance alone is not a refund reason when the approved guide describes it.
                  </p>
                  <div>
                    <label htmlFor="reject-reason" className="block text-xs font-medium mb-1">
                      Reason
                    </label>
                    <select
                      id="reject-reason"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-sm"
                    >
                      <option value="Appearance">Appearance</option>
                      <option value="Spoiled">Spoiled on arrival</option>
                      <option value="Wrong item">Wrong item</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#a8431f] text-[#fcf6ec] text-sm font-semibold cursor-pointer"
                    >
                      Confirm rejection
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectOpen(false)}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-[#a89074] text-sm cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {problemOpen && selectedOrder.status === 'delivered' && (
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074] p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                      Report a delivery problem (Step {problemStep} of 3)
                    </h3>
                    <button
                      type="button"
                      onClick={() => setProblemOpen(false)}
                      aria-label="Close"
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {problemStep === 1 && (
                    <div className="space-y-3">
                      <p className="text-sm font-medium">Choose the issue:</p>
                      <div className="space-y-2">
                        {[
                          { val: 'spoiled', label: 'Spoiled or rotten on arrival' },
                          { val: 'wrong_item', label: 'Wrong item' },
                          { val: 'missing_item', label: 'Missing item' },
                        ].map((opt) => (
                          <label
                            key={opt.val}
                            className="flex items-center gap-3 min-h-[44px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074]/40 cursor-pointer text-sm"
                          >
                            <input
                              type="radio"
                              name="issue-type"
                              checked={issueType === opt.val}
                              onChange={() =>
                                setIssueType(opt.val as 'spoiled' | 'wrong_item' | 'missing_item')
                              }
                              className="w-4 h-4 accent-[#1e341d]"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setProblemStep(2)}
                        className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold cursor-pointer"
                      >
                        Next: Upload delivery photo
                      </button>
                    </div>
                  )}

                  {problemStep === 2 && (
                    <div className="space-y-3">
                      <p className="text-sm text-[#3d1a06]">
                        Take the photo on delivery. A photo sent later does not count.
                      </p>
                      <label className="block">
                        <span className="sr-only">Upload delivery photo</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                          className="block w-full text-sm file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:bg-[#1e341d] file:text-[#f7e7d0] file:font-semibold"
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setProblemStep(1)}
                          className="min-h-[44px] px-4 py-2 rounded-xl border border-[#a89074] text-sm cursor-pointer"
                        >
                          Back
                        </button>
                        <button
                          type="button"
                          disabled={!photoFile || actionBusy}
                          onClick={handleUploadDeliveryPhoto}
                          className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                        >
                          <Camera className="w-4 h-4" />
                          <span>{actionBusy ? 'Uploading...' : 'Upload photo & continue'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {problemStep === 3 && (
                    <form onSubmit={handleSubmitProblem} className="space-y-3">
                      <div className="text-xs text-[#1e341d] flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Delivery photo attached. Order ID: {selectedOrder.id}</span>
                      </div>

                      <div>
                        <label htmlFor="prob-item" className="block text-sm font-medium mb-1">
                          Affected item
                        </label>
                        <select
                          id="prob-item"
                          value={selectedItemId}
                          onChange={(e) => {
                            setSelectedItemId(e.target.value);
                            const found = selectedOrder.items.find((i) => i.id === e.target.value);
                            if (found) setAffectedQty(found.quantity);
                          }}
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-sm"
                        >
                          {selectedOrder.items.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.batch?.product?.name ?? it.batch_id} (ordered: {it.quantity})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label htmlFor="prob-qty" className="block text-sm font-medium mb-1">
                          Affected quantity
                        </label>
                        <input
                          id="prob-qty"
                          type="number"
                          min={1}
                          max={
                            selectedOrder.items.find((i) => i.id === selectedItemId)?.quantity ?? 1
                          }
                          value={affectedQty}
                          onChange={(e) => setAffectedQty(Number(e.target.value))}
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-sm"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold cursor-pointer"
                      >
                        {actionBusy ? 'Submitting...' : 'Submit refund request'}
                      </button>
                    </form>
                  )}
                </div>
              )}

              <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 space-y-2 text-sm">
                <div className="font-bold text-[#1e341d]">Refund details</div>
                {selectedOrder.refund_status === 'none' ? (
                  <p className="text-[#3d1a06]/80">No refund requested for this order.</p>
                ) : (
                  <dl className="space-y-1.5">
                    <div className="flex justify-between">
                      <dt>Status</dt>
                      <dd className="font-semibold capitalize">{selectedOrder.refund_status}</dd>
                    </div>
                    {selectedOrder.refund_amount !== null && (
                      <div className="flex justify-between">
                        <dt>Amount</dt>
                        <dd className="font-semibold tabular-nums">
                          {formatINR(selectedOrder.refund_amount)}
                        </dd>
                      </div>
                    )}
                    {selectedOrder.refund_reason && (
                      <div>
                        <dt className="font-medium">Reason</dt>
                        <dd className="text-[#3d1a06]/90">{selectedOrder.refund_reason}</dd>
                      </div>
                    )}
                    {selectedOrder.refund_decided_by && (
                      <div className="flex justify-between">
                        <dt>Decided by</dt>
                        <dd>
                          {selectedOrder.refund_decided_by === 'system'
                            ? 'System (cancelled before packing)'
                            : 'Support team'}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
                <p className="text-xs text-[#3d1a06]/80 pt-1">
                  Approved refunds go back to the original payment method within 3 to 5 working days.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {guideModal && (
        <div
          className="fixed inset-0 z-50 bg-[#3d1a06]/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-[#fcf6ec] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                Guide you saw at checkout
              </h2>
              <button
                type="button"
                onClick={() => setGuideModal(null)}
                aria-label="Close"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#f7e7d0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {!guideModal.guideShown ? (
              <p className="text-base text-[#3d1a06] p-4 rounded-xl bg-[#f7e7d0]">
                Placed before guides existed.
              </p>
            ) : guideModal.guide ? (
              <GuideCard guide={guideModal.guide} produceName={guideModal.produceName} compact />
            ) : (
              <p className="text-base text-[#3d1a06] p-4 rounded-xl bg-[#f7e7d0]">
                Guide record not available.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
