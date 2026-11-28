import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Search, XCircle } from 'lucide-react';
import { PREVIEW_REFUND_RULES } from '../data/previewFixtures';
import { formatDate, formatINR, formatSlotLabel, isMissingRelationOrFunctionError } from '../lib/formatters';
import { getSupabaseClient } from '../lib/supabase';
import { fetchOrdersWithRelations, selectLatestPublishedGuide } from '../lib/supabaseQueries';
import {
  ExpectationGuide,
  OrderWithItems,
  RefundRule,
  SupportTicket,
} from '../types/database';
import {
  DeliveryPhotoView,
  ErrorBanner,
  GuideCard,
  PageSkeleton,
  RoleGate,
  StatusChip,
} from '../components/SharedUI';

interface TicketWithContext extends SupportTicket {
  order?: OrderWithItems | null;
}

export function SupportDeskPage() {
  return (
    <RoleGate allowed={['support']}>
      <SupportDeskInner />
    </RoleGate>
  );
}

function SupportDeskInner() {
  const [tickets, setTickets] = useState<TicketWithContext[]>([]);
  const [rules, setRules] = useState<RefundRule[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [ruleQuery, setRuleQuery] = useState('');
  const [decisionAmount, setDecisionAmount] = useState<string>('0');
  const [decisionReason, setDecisionReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<unknown>(null);

  const loadDesk = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) return;
    setLoading(true);
    setError(null);
    try {
      const [tRes, rRes] = await Promise.all([
        sb.from('support_tickets').select('*').order('created_at', { ascending: false }),
        sb.from('refund_rules').select('*').order('rule_id'),
      ]);
      if (tRes.error) throw tRes.error;
      if (rRes.error && !isMissingRelationOrFunctionError(rRes.error)) throw rRes.error;

      const rawTickets = (tRes.data ?? []) as SupportTicket[];
      const orderIds = Array.from(
        new Set(rawTickets.map((t) => t.order_id).filter((id): id is string => Boolean(id)))
      );

      let ordersById = new Map<string, OrderWithItems>();
      if (orderIds.length > 0) {
        const { data: orderRows } = await fetchOrdersWithRelations(sb, {
          orderIds,
          includeBatchGuides: true,
        });
        for (const o of orderRows) {
          ordersById.set(o.id, o);
        }
      }

      const combined: TicketWithContext[] = rawTickets
        .map((t) => ({
          ...t,
          order: t.order_id ? ordersById.get(t.order_id) ?? null : null,
        }))
        .sort((a, b) => {
          const rank = (s: string) => (s === 'open' ? 0 : s === 'in_progress' ? 1 : 2);
          const diff = rank(a.status) - rank(b.status);
          if (diff !== 0) return diff;
          return (b.created_at ?? '').localeCompare(a.created_at ?? '');
        });

      const loadedRules = (rRes.data ?? []) as RefundRule[];
      setTickets(combined);
      setRules(loadedRules.length > 0 ? loadedRules : PREVIEW_REFUND_RULES);
      if (!selectedTicketId && combined.length > 0) {
        setSelectedTicketId(combined[0].id);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [selectedTicketId]);

  useEffect(() => {
    loadDesk();
  }, [loadDesk]);

  const selected = tickets.find((t) => t.id === selectedTicketId) ?? tickets[0] ?? null;

  useEffect(() => {
    if (!selected?.order) {
      setDecisionAmount('0');
      return;
    }
    const maxTotal = selected.order.total_amount;
    const requested = selected.order.refund_amount ?? maxTotal;
    setDecisionAmount(String(Math.min(requested, maxTotal)));
    setDecisionReason('');
    setActionMsg(null);
    setActionErr(null);
  }, [selected?.id, selected?.order?.id]);

  const filteredRules = useMemo(() => {
    const q = ruleQuery.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter(
      (r) =>
        r.rule_id.toLowerCase().includes(q) ||
        (r.area ?? '').toLowerCase().includes(q) ||
        r.rule.toLowerCase().includes(q)
    );
  }, [rules, ruleQuery]);

  const handleDecide = async (decision: 'approved' | 'declined') => {
    if (!selected?.order) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    setActionErr(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const cappedAmount = Math.min(
        Math.max(0, Number(decisionAmount) || 0),
        selected.order.total_amount
      );
      const { error: rpcErr } = await sb.rpc('decide_refund', {
        p_order_id: selected.order.id,
        p_decision: decision,
        p_amount: decision === 'approved' ? cappedAmount : 0,
        p_reason: decisionReason.trim(),
      });
      if (rpcErr) throw rpcErr;
      setActionMsg(`Refund ${decision} for order ${selected.order.id}.`);
      await loadDesk();
    } catch (err) {
      setActionErr(err);
    } finally {
      setBusy(false);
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif-brand text-3xl font-bold text-[#1e341d]">
            Support desk
          </h1>
          <p className="text-sm text-[#3d1a06]/85">
            Appearance alone is not a refund reason when the approved guide describes it (RR-07).
          </p>
        </div>
      </div>

      {Boolean(error) && <ErrorBanner error={error} onRetry={loadDesk} />}

      {tickets.length === 0 ? (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-8 text-center">
          No support tickets in the queue.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Ticket Queue */}
          <div className="lg:col-span-4 space-y-3">
            {tickets.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTicketId(t.id)}
                className={`w-full text-left rounded-2xl border p-4 space-y-1.5 cursor-pointer ${
                  selected?.id === t.id
                    ? 'bg-[#e3ecd9] border-[#1e341d]'
                    : 'bg-[#f7e7d0] border-[#a89074]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[#1e341d]">{t.id}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-semibold capitalize ${
                      t.status === 'resolved'
                        ? 'bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06]'
                        : 'bg-[#f6dcc8] text-[#a8431f]'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <div className="text-sm font-semibold text-[#1e341d] capitalize">
                  {t.category} {t.order_id ? `· ${t.order_id}` : ''}
                </div>
                <p className="text-xs text-[#3d1a06]/85 line-clamp-2">
                  {t.case_summary || t.reason || 'No summary'}
                </p>
              </button>
            ))}
          </div>

          {/* Ticket Detail + Decision */}
          {selected && (
            <div className="lg:col-span-8 space-y-6">
              <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#a89074]/40 pb-4">
                  <div>
                    <div className="font-mono text-xs text-[#3d1a06]/80">{selected.id}</div>
                    <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d] capitalize">
                      {selected.category} case {selected.order_id ? `— ${selected.order_id}` : ''}
                    </h2>
                    <div className="text-xs text-[#3d1a06]/80 mt-1">
                      Opened {formatDate(selected.created_at)}
                    </div>
                  </div>
                  {selected.order && selected.order.refund_status !== 'none' && (
                    <StatusChip kind="refund" status={selected.order.refund_status} />
                  )}
                </div>

                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 space-y-2 text-sm">
                  <div className="font-semibold text-[#1e341d]">Case summary (masked)</div>
                  <p>{selected.case_summary || selected.reason || 'No summary'}</p>
                  {selected.issue_type && (
                    <div className="text-xs text-[#3d1a06]/80">
                      Issue: {selected.issue_type}
                      {selected.affected_quantity ? ` · Affected qty: ${selected.affected_quantity}` : ''}
                    </div>
                  )}
                </div>

                {/* Delivery photo */}
                <div className="space-y-2">
                  <div className="text-sm font-semibold text-[#1e341d]">Delivery photo</div>
                  <DeliveryPhotoView
                    storagePath={selected.delivery_photo_ref}
                    alt={`Delivery photo for ${selected.order_id}`}
                    className="h-56"
                  />
                </div>

                {/* Order & Items & Guide seen */}
                {selected.order && (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 space-y-2 text-sm">
                      <div className="flex flex-wrap justify-between gap-2 font-semibold text-[#1e341d]">
                        <span>Order {selected.order.id}</span>
                        <span className="tabular-nums">
                          Total: {formatINR(selected.order.total_amount)}
                        </span>
                      </div>
                      <div className="text-xs text-[#3d1a06]/80">
                        Status: {selected.order.status} · Delivery:{' '}
                        {formatDate(selected.order.delivery_date)} (
                        {formatSlotLabel(selected.order.delivery_slot)})
                      </div>
                      <ul className="space-y-1 pt-1">
                        {selected.order.items.map((it) => (
                          <li key={it.id}>
                            {it.batch?.product?.name ?? it.batch_id} × {it.quantity}{' '}
                            {it.batch?.product?.unit ?? ''} ({formatINR(it.unit_price)} each)
                          </li>
                        ))}
                      </ul>
                    </div>

                    {(() => {
                      const targetItem =
                        selected.order.items.find((i) => i.id === selected.order_item_id) ??
                        selected.order.items[0];
                      const guideShown: ExpectationGuide | null =
                        targetItem?.guide ??
                        selectLatestPublishedGuide(targetItem?.batch?.guides) ??
                        null;
                      if (!guideShown) return null;
                      return (
                        <GuideCard
                          guide={guideShown}
                          produceName={targetItem?.batch?.product?.name ?? 'Produce'}
                          harvestDate={targetItem?.batch?.harvest_date}
                          farm={targetItem?.batch?.farm}
                          compact
                        />
                      );
                    })()}

                    {/* Decision controls */}
                    {Boolean(actionErr) && <ErrorBanner error={actionErr} />}
                    {actionMsg && (
                      <div role="status" className="rounded-xl bg-[#e3ecd9] p-3 text-sm font-medium text-[#1e341d]">
                        {actionMsg}
                      </div>
                    )}

                    {selected.order.refund_decided_at ? (
                      <div className="rounded-xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 text-sm space-y-1">
                        <div className="font-bold text-[#1e341d]">
                          Decision recorded: {selected.order.refund_status} (
                          {formatINR(selected.order.refund_amount)})
                        </div>
                        <p>Reason: {selected.order.refund_reason}</p>
                        <p className="text-xs text-[#3d1a06]/80">
                          Decided by {selected.order.refund_decided_by} on{' '}
                          {formatDate(selected.order.refund_decided_at)}
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074] p-4 space-y-4">
                        <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                          Refund decision
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label htmlFor="sd-amt" className="block text-xs font-semibold mb-1">
                              Refund amount (max {formatINR(selected.order.total_amount)})
                            </label>
                            <input
                              id="sd-amt"
                              type="number"
                              min={0}
                              max={selected.order.total_amount}
                              value={decisionAmount}
                              onChange={(e) => setDecisionAmount(e.target.value)}
                              className="w-full min-h-[44px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074] tabular-nums"
                            />
                          </div>
                          <div>
                            <label htmlFor="sd-reason" className="block text-xs font-semibold mb-1">
                              Reason (required)
                            </label>
                            <input
                              id="sd-reason"
                              type="text"
                              required
                              value={decisionReason}
                              onChange={(e) => setDecisionReason(e.target.value)}
                              placeholder="Cite RR rule and evidence..."
                              className="w-full min-h-[44px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074]"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-3">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDecide('approved')}
                            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDecide('declined')}
                            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a8431f] text-[#a8431f] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>Decline</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Searchable Refund Rules */}
              <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                    Refund rules (RR-01 to RR-15)
                  </h3>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-[#3d1a06]/70 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      aria-label="Search refund rules"
                      value={ruleQuery}
                      onChange={(e) => setRuleQuery(e.target.value)}
                      placeholder="Search rules (e.g. RR-07)..."
                      className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm"
                    />
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto space-y-2 text-xs sm:text-sm">
                  {filteredRules.map((r) => (
                    <div key={r.rule_id} className="rounded-xl bg-[#fcf6ec] p-3 border border-[#a89074]/30">
                      <span className="font-mono font-bold text-[#1e341d]">{r.rule_id}</span>{' '}
                      <span className="font-semibold">({r.area}):</span> {r.rule}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
