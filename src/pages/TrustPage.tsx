import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import { getFarmOwnerInfo } from '../config';
import { useAuth } from '../context/AuthContext';
import { PREVIEW_FAQS, PREVIEW_FARMS, PREVIEW_REFUND_RULES } from '../data/previewFixtures';
import { formatDate, isMissingRelationOrFunctionError } from '../lib/formatters';
import { getSupabaseClient } from '../lib/supabase';
import { FaqRow, Farm, PolicyRow, RefundRule } from '../types/database';
import { ErrorBanner, PageSkeleton, StatusChip } from '../components/SharedUI';

const REFUND_ACCORDION = [
  {
    title: 'What is covered',
    body: 'Spoiled, wilted, slimy or rotten items on arrival; wrong items; missing items; wrong orders; cancellations before packing; farm non-delivery. Covered vegetables: carrot, tomato, spinach, beetroot, cucumber, beans, okra, capsicum, brinjal, coriander, bottle gourd and green peas.',
  },
  {
    title: 'Appearance',
    body: 'Natural variation described in the approved guide, such as uneven shape, some soil, size or colour, is not a refund reason on its own.',
  },
  {
    title: 'Evidence',
    body: 'Take a photo on delivery that shows the problem. A refund request cannot start without it, and a photo sent later does not count. If the photo is unclear we ask once for a clearer one, then a person reviews it.',
  },
  {
    title: 'Who decides',
    body: 'The assistant records your request. A person approves or declines every refund, usually within 2 to 24 hours, except a cancellation before packing, which is approved automatically.',
  },
  {
    title: 'Amount and timing',
    body: 'Refund is the price of the affected quantity, never more than the order total. Approved refunds go back to the original payment method within 3 to 5 working days. No credits or discounts are offered.',
  },
  {
    title: 'Cancelling',
    body: 'Before packing: cancelled automatically. Once packed or on the way: it cannot be cancelled.',
  },
  {
    title: 'Not covered',
    body: 'Poor storage, no delivery photo, and damage during transport or third-party delivery.',
  },
  {
    title: 'Disputes and repeat claims',
    body: 'If you disagree, our team makes the final decision. One refund is allowed per affected item.',
  },
];

export function TrustPage() {
  const {
    mode,
    profile,
    consent,
    hasAcceptedConsent,
    acceptPrivacyConsent,
    withdrawPrivacyConsent,
  } = useAuth();

  const [faqs, setFaqs] = useState<FaqRow[]>([]);
  const [policies, setPolicies] = useState<PolicyRow[]>([]);
  const [rules, setRules] = useState<RefundRule[]>([]);
  const [verifiedFarms, setVerifiedFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [openRefundIdx, setOpenRefundIdx] = useState<number | null>(0);
  const [openFaqId, setOpenFaqId] = useState<string | null>('faq_001');
  const [consentBusy, setConsentBusy] = useState(false);

  const loadTrustData = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (mode !== 'connected') {
      setFaqs(PREVIEW_FAQS);
      setRules(PREVIEW_REFUND_RULES);
      setPolicies([]);
      setVerifiedFarms(PREVIEW_FARMS.filter((f) => f.verification_status === 'verified'));
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }
    try {
      const [fRes, pRes, rRes, farmsRes] = await Promise.all([
        sb.from('faqs').select('*').eq('active', true).order('id'),
        sb.from('policies_db').select('*').eq('active', true).order('policy_id'),
        sb.from('refund_rules').select('*').order('rule_id'),
        sb.from('farms').select('*').eq('verification_status', 'verified').order('id'),
      ]);
      if (fRes.error && !isMissingRelationOrFunctionError(fRes.error)) throw fRes.error;
      if (pRes.error && !isMissingRelationOrFunctionError(pRes.error)) throw pRes.error;
      if (rRes.error && !isMissingRelationOrFunctionError(rRes.error)) throw rRes.error;
      if (farmsRes.error && !isMissingRelationOrFunctionError(farmsRes.error)) throw farmsRes.error;

      const loadedFaqs = (fRes.data ?? []) as FaqRow[];
      const loadedRules = (rRes.data ?? []) as RefundRule[];
      const loadedFarms = (farmsRes.data ?? []) as Farm[];

      setFaqs(loadedFaqs.length > 0 ? loadedFaqs : PREVIEW_FAQS);
      setPolicies((pRes.data ?? []) as PolicyRow[]);
      setRules(loadedRules.length > 0 ? loadedRules : PREVIEW_REFUND_RULES);
      setVerifiedFarms(
        loadedFarms.length > 0
          ? loadedFarms
          : PREVIEW_FARMS.filter((f) => f.verification_status === 'verified')
      );
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    loadTrustData();
  }, [loadTrustData]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <PageSkeleton />
      </div>
    );
  }

  const navItems = [
    { id: 'verified-farms', label: 'Verified farms' },
    { id: 'expectation-guide', label: 'Expectation Guide' },
    { id: 'refunds', label: 'Refunds' },
    { id: 'delivery', label: 'Delivery' },
    { id: 'privacy', label: 'Privacy and consent' },
    { id: 'how-ai-works', label: 'How the AI works' },
    { id: 'faq', label: 'FAQ' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h1 className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#1e341d]">
        Trust and privacy
      </h1>

      {Boolean(error) && <ErrorBanner error={error} onRetry={loadTrustData} />}

      {/* Mobile top chips */}
      <div className="lg:hidden flex gap-2 overflow-x-auto pb-2">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => scrollToSection(item.id)}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#f7e7d0] border border-[#a89074]/50 text-xs font-semibold text-[#1e341d] whitespace-nowrap cursor-pointer"
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Desktop sticky side menu */}
        <aside className="hidden lg:block lg:col-span-3 sticky top-24 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-4 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToSection(item.id)}
              className="w-full text-left min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-semibold text-[#1e341d] hover:bg-[#e3ecd9] cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </aside>

        {/* Content */}
        <div className="lg:col-span-9 space-y-10">
          {verifiedFarms.length > 0 && (
            <section id="verified-farms" className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-4 scroll-mt-24">
              <div>
                <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
                  Verified partner farms ({verifiedFarms.length})
                </h2>
                <p className="text-sm text-[#3d1a06]/85 mt-1">
                  Every verified partner farm has an onboarding verification reference checked before batches go live.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {verifiedFarms.map((farm) => {
                  const owner = getFarmOwnerInfo(farm.owner_profile_id);
                  return (
                    <Link
                      key={farm.id}
                      to="/shop#verified-farms"
                      className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 space-y-2 hover:border-[#1e341d]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-serif-brand text-lg font-bold text-[#1e341d]">
                            {farm.name}
                          </div>
                          <div className="text-xs text-[#3d1a06]/80">
                            {farm.location || 'Delhi'} · <span className="font-mono">{farm.id}</span>
                          </div>
                        </div>
                        <StatusChip kind="farm" status={farm.verification_status} />
                      </div>
                      <div className="text-xs text-[#3d1a06]/90 space-y-0.5">
                        <div>
                          <strong>Owner:</strong> {owner ? `${owner.fullName} (${farm.owner_profile_id})` : farm.owner_profile_id}
                        </div>
                        {farm.verification_reference && (
                          <div>
                            <strong>Ref:</strong> <span className="font-mono">{farm.verification_reference}</span>
                          </div>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          <section id="expectation-guide" className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-6 space-y-2 scroll-mt-24">
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              Expectation Guide
            </h2>
            <p className="text-base text-[#3d1a06]">
              Every batch has a guide written with AI from the farmer&apos;s photos and details. The farmer checks and approves it before you see it. It tells you about appearance, freshness and storage. It is not an organic certification and makes no health claims.
            </p>
          </section>

          <section id="refunds" className="space-y-4 scroll-mt-24">
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              Refunds (Policy v0.2)
            </h2>
            <div className="space-y-2.5">
              {REFUND_ACCORDION.map((item, idx) => {
                const isOpen = openRefundIdx === idx;
                return (
                  <div
                    key={item.title}
                    className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenRefundIdx(isOpen ? null : idx)}
                      className="w-full min-h-[48px] px-5 py-3 flex items-center justify-between text-left font-semibold text-[#1e341d] cursor-pointer"
                    >
                      <span>{item.title}</span>
                      {isOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm sm:text-base text-[#3d1a06]">
                        {item.body}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {rules.length > 0 && (
              <details className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 text-sm">
                <summary className="font-semibold text-[#1e341d] cursor-pointer min-h-[36px] flex items-center">
                  View detailed Refund Rules (RR-01 to RR-{rules.length})
                </summary>
                <div className="mt-3 space-y-2">
                  {rules.map((r) => (
                    <div key={r.rule_id} className="p-3 rounded-xl bg-[#f7e7d0]/70">
                      <span className="font-mono font-bold text-[#1e341d]">{r.rule_id}</span>{' '}
                      <span className="font-semibold">({r.area}):</span> {r.rule}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          <section id="delivery" className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-2 scroll-mt-24">
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">Delivery</h2>
            <p className="text-base text-[#3d1a06]">
              Delivery within 4 hours after your slot ends counts as normal. From 4 to 6 hours late, it is late but delivered and we tell you why. After 6 hours, a full refund is approved by our team.
            </p>
          </section>

          <section id="privacy" className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-4 scroll-mt-24">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
                Privacy and consent (v0.1)
              </h2>
              <span className="px-3 py-1 rounded-lg bg-[#f6dcc8] text-xs font-semibold text-[#3d1a06]">
                Draft text. Needs review before real use.
              </span>
            </div>

            <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 text-sm text-[#3d1a06] space-y-2">
              <p className="font-semibold text-[#a8431f]">
                This demo uses sample data. Please do not enter real personal details.
              </p>
              <p>
                <strong>What is collected:</strong> Your account name and role, demo order details (items, delivery area, date, and slot), and support chat text with phone numbers, addresses, and names automatically hidden before any AI model reads them.
              </p>
              <p>
                <strong>Why:</strong> To show batch-level expectations, manage demo orders, and provide support grounded in policy. No payment data is taken.
              </p>
              <p>
                <strong>How to withdraw:</strong> Use the button below at any time when signed in.
              </p>
            </div>

            {mode === 'connected' && profile && (
              <div className="rounded-xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm text-[#1e341d]">
                  <div className="font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      Your privacy consent status:{' '}
                      {hasAcceptedConsent ? 'Accepted (v0.1)' : 'Withdrawn or not yet accepted'}
                    </span>
                  </div>
                  {consent?.consented_at && (
                    <div className="text-xs text-[#3d1a06]/80 mt-0.5">
                      Last updated: {formatDate(consent.withdrawn_at || consent.consented_at)}
                    </div>
                  )}
                </div>

                {hasAcceptedConsent ? (
                  <button
                    type="button"
                    disabled={consentBusy}
                    onClick={async () => {
                      setConsentBusy(true);
                      await withdrawPrivacyConsent();
                      setConsentBusy(false);
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a8431f] text-[#a8431f] text-sm font-semibold cursor-pointer"
                  >
                    Withdraw consent
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={consentBusy}
                    onClick={async () => {
                      setConsentBusy(true);
                      await acceptPrivacyConsent();
                      setConsentBusy(false);
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold cursor-pointer"
                  >
                    Accept privacy notice
                  </button>
                )}
              </div>
            )}
          </section>

          <section id="how-ai-works" className="rounded-2xl bg-[#dbe9ee] border border-[#a89074]/40 p-6 space-y-3 scroll-mt-24">
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              How the AI works
            </h2>
            <p className="text-base text-[#3d1a06]">
              The assistant answers only from the batch guide, our policies and your own order. It hides phone numbers, addresses and names before reading your message. It cannot approve refunds outside policy, confirm organic certification or give health advice. When it is not sure, it passes you to a person.
            </p>
            <p className="text-sm font-medium text-[#1e341d]">
              Product photos show representative organic produce by batch and variety.
            </p>
            {policies.length > 0 && (
              <details className="text-sm pt-2">
                <summary className="font-semibold text-[#1e341d] cursor-pointer">
                  Active support policies (P1 to P{policies.length})
                </summary>
                <div className="mt-2 space-y-2">
                  {policies.map((p) => (
                    <div key={p.id} className="p-3 rounded-xl bg-[#fcf6ec]/80">
                      <strong className="font-mono">{p.policy_id}</strong> ({p.policy_area}):{' '}
                      {p.content_text}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          <section id="faq" className="space-y-4 scroll-mt-24">
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">FAQ</h2>
            <div className="space-y-2.5">
              {faqs.map((faq) => {
                const isOpen = openFaqId === faq.id;
                return (
                  <div
                    key={faq.id}
                    className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                      className="w-full min-h-[48px] px-5 py-3 flex items-center justify-between text-left font-semibold text-[#1e341d] cursor-pointer"
                    >
                      <span>{faq.question}</span>
                      {isOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm sm:text-base text-[#3d1a06] space-y-1">
                        <p>{faq.answer}</p>
                        {faq.source_reference && (
                          <p className="text-xs text-[#3d1a06]/75">Source: {faq.source_reference}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
