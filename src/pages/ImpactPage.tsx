import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import {
  PREVIEW_METRICS,
  PREVIEW_SCALE_UP_COSTS,
  PREVIEW_SURVEY,
  PREVIEW_UNIT_ECONOMICS,
} from '../data/previewFixtures';
import { formatINR, isMissingRelationOrFunctionError } from '../lib/formatters';
import { getSupabaseClient } from '../lib/supabase';
import {
  MetricsReport,
  PilotSurveyRow,
  ScaleUpCostRow,
  UnitEconomicsRow,
} from '../types/database';
import { ErrorBanner, PageSkeleton } from '../components/SharedUI';

export function ImpactPage() {
  const { mode } = useAuth();
  const [reports, setReports] = useState<MetricsReport[]>([]);
  const [surveys, setSurveys] = useState<PilotSurveyRow[]>([]);
  const [economics, setEconomics] = useState<UnitEconomicsRow[]>([]);
  const [scaleCosts, setScaleCosts] = useState<ScaleUpCostRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const loadImpact = useCallback(async () => {
    setLoading(true);
    setError(null);

    if (mode !== 'connected') {
      setReports(PREVIEW_METRICS);
      setSurveys(PREVIEW_SURVEY);
      setEconomics(PREVIEW_UNIT_ECONOMICS);
      setScaleCosts(PREVIEW_SCALE_UP_COSTS);
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }

    try {
      const [mRes, sRes, uRes, cRes] = await Promise.all([
        sb.from('metrics_reports').select('*').order('period_start'),
        sb.from('pilot_survey').select('*').order('survey_date'),
        sb.from('unit_economics').select('*'),
        sb.from('scale_up_costs').select('*').order('phase'),
      ]);

      if (mRes.error && !isMissingRelationOrFunctionError(mRes.error)) throw mRes.error;
      if (uRes.error && !isMissingRelationOrFunctionError(uRes.error)) throw uRes.error;
      if (cRes.error && !isMissingRelationOrFunctionError(cRes.error)) throw cRes.error;

      const mData = (mRes.data ?? []) as MetricsReport[];
      const uData = (uRes.data ?? []) as UnitEconomicsRow[];
      const cData = (cRes.data ?? []) as ScaleUpCostRow[];

      setReports(mData.length > 0 ? mData : PREVIEW_METRICS);
      // pilot_survey requires authenticated; fall back gracefully for guests or missing tables
      setSurveys(
        sRes.error || !sRes.data?.length
          ? PREVIEW_SURVEY
          : ((sRes.data ?? []) as PilotSurveyRow[])
      );
      setEconomics(uData.length > 0 ? uData : PREVIEW_UNIT_ECONOMICS);
      setScaleCosts(cData.length > 0 ? cData : PREVIEW_SCALE_UP_COSTS);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    loadImpact();
  }, [loadImpact]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <PageSkeleton />
      </div>
    );
  }

  const baseline = reports.find((r) => r.report_type === 'pilot_baseline') ?? reports[0];
  const withGuide = reports.find((r) => r.report_type === 'pilot_with_guide') ?? reports[1];

  const barData =
    baseline && withGuide
      ? [
          {
            metric: 'Appearance rejection rate (%)',
            Baseline: baseline.metrics_json.appearance_rejection_rate_pct,
            'With Guide': withGuide.metrics_json.appearance_rejection_rate_pct,
          },
          {
            metric: 'Appearance tickets per 100 orders',
            Baseline: baseline.metrics_json.appearance_tickets_per_100_orders,
            'With Guide': withGuide.metrics_json.appearance_tickets_per_100_orders,
          },
        ]
      : [];

  const avgExpectations = surveys.length
    ? (surveys.reduce((s, r) => s + r.expectations_score, 0) / surveys.length).toFixed(2)
    : '0';
  const avgRepeat = surveys.length
    ? (surveys.reduce((s, r) => s + r.repeat_intent, 0) / surveys.length).toFixed(2)
    : '0';
  const avgSatisfaction = surveys.length
    ? (surveys.reduce((s, r) => s + r.satisfaction_rating, 0) / surveys.length).toFixed(2)
    : '0';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-10">
      <div className="space-y-4">
        <div className="rounded-2xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 text-sm font-medium text-[#3d1a06]">
          Demo data. These figures are synthetic and small-sample. Targets are goals, not proven results.
        </div>
        <h1 className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#1e341d]">
          Impact and pilot
        </h1>
      </div>

      {Boolean(error) && <ErrorBanner error={error} onRetry={loadImpact} />}

      {/* 1. Targets */}
      <section className="space-y-4">
        <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">1. Targets</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5">
            <p className="text-base text-[#3d1a06]">
              <strong>Direct market access:</strong> local farms gain a scalable digital sales channel.
            </p>
          </div>
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5">
            <div className="font-serif-brand text-2xl font-bold text-[#a8431f] tabular-nums">-30%</div>
            <p className="text-sm text-[#3d1a06] mt-1">
              order rejections, because expectations are set before purchase.
            </p>
          </div>
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5">
            <div className="font-serif-brand text-2xl font-bold text-[#a8431f] tabular-nums">-40%</div>
            <p className="text-sm text-[#3d1a06] mt-1">
              appearance-related tickets; replies in under 1 minute, 24/7.
            </p>
          </div>
          <div className="rounded-2xl bg-[#dbe9ee] border border-[#a89074]/40 p-5">
            <p className="text-sm text-[#3d1a06]">
              <strong>Success signals:</strong> conversion from product views to orders, repeat purchase rate, satisfaction on AI-handled chats.
            </p>
          </div>
        </div>
        <p className="text-xs text-[#3d1a06]/80">Pilot targets, vs. a baseline from weeks 1 to 4.</p>
      </section>

      {/* 2. Baseline vs with guide */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
            2. Baseline vs with guide
          </h2>
          <span className="text-sm font-medium text-[#3d1a06]/85">
            Sample size: {baseline?.metrics_json.orders ?? 8} vs {withGuide?.metrics_json.orders ?? 15} orders
          </span>
        </div>

        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5">
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 16, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#a89074" opacity={0.35} />
                <XAxis dataKey="metric" tick={{ fill: '#3d1a06', fontSize: 12 }} />
                <YAxis tick={{ fill: '#3d1a06', fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Baseline" fill="#a89074" radius={[6, 6, 0, 0]} />
                <Bar dataKey="With Guide" fill="#1e341d" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {baseline && withGuide && (
          <div className="overflow-x-auto rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#a89074]/40 text-[#1e341d]">
                <tr>
                  <th className="p-3.5">Metric (Synthetic)</th>
                  <th className="p-3.5">Baseline (14–18 Oct)</th>
                  <th className="p-3.5">With Guide (20–23 Oct)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#a89074]/30 tabular-nums">
                {[
                  {
                    label: 'Orders',
                    a: baseline.metrics_json.orders,
                    b: withGuide.metrics_json.orders,
                  },
                  {
                    label: 'Median first response (seconds)',
                    a: baseline.metrics_json.median_first_response_seconds,
                    b: withGuide.metrics_json.median_first_response_seconds,
                  },
                  {
                    label: 'Average rating',
                    a: baseline.metrics_json.avg_shopper_rating,
                    b: withGuide.metrics_json.avg_shopper_rating,
                  },
                  {
                    label: 'Support test pass rate',
                    a: baseline.metrics_json.support_test_pass_rate,
                    b: withGuide.metrics_json.support_test_pass_rate,
                  },
                  {
                    label: 'Guide views',
                    a: baseline.metrics_json.guide_views,
                    b: withGuide.metrics_json.guide_views,
                  },
                  {
                    label: 'Checkout guide views',
                    a: baseline.metrics_json.checkout_guide_views,
                    b: withGuide.metrics_json.checkout_guide_views,
                  },
                ].map((row) => (
                  <tr key={row.label}>
                    <td className="p-3.5 font-medium">
                      {row.label}{' '}
                      <span className="ml-1.5 px-2 py-0.5 rounded bg-[#fcf6ec] text-[11px]">
                        Synthetic
                      </span>
                    </td>
                    <td className="p-3.5">{row.a ?? 'not measured'}</td>
                    <td className="p-3.5">{row.b ?? 'not measured'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. Shopper survey */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
            3. Shopper survey
          </h2>
          <span className="text-sm text-[#3d1a06]/85">{surveys.length} responses</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            { label: 'Expectations clear', score: avgExpectations },
            { label: 'Repeat intent', score: avgRepeat },
            { label: 'Overall satisfaction', score: avgSatisfaction },
          ].map((s) => (
            <div
              key={s.label}
              className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5"
            >
              <div className="font-serif-brand text-3xl font-bold text-[#1e341d] tabular-nums">
                {s.score} / 5
              </div>
              <div className="text-sm font-medium text-[#3d1a06] mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {surveys.slice(0, 3).map((sv) => (
            <blockquote
              key={sv.id}
              className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-4 text-sm text-[#3d1a06]"
            >
              &ldquo;{sv.comments}&rdquo;
            </blockquote>
          ))}
        </div>
      </section>

      {/* 4. Unit economics */}
      <section className="space-y-4">
        <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
          4. Unit economics
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 overflow-x-auto rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#a89074]/40 text-[#1e341d]">
                <tr>
                  <th className="p-3.5">Scenario</th>
                  <th className="p-3.5">Order</th>
                  <th className="p-3.5">Farm share</th>
                  <th className="p-3.5">Delivery</th>
                  <th className="p-3.5">Platform</th>
                  <th className="p-3.5">Support</th>
                  <th className="p-3.5">Contribution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#a89074]/30 tabular-nums">
                {economics.map((e) => (
                  <tr key={e.scenario}>
                    <td className="p-3.5 font-medium">
                      {e.scenario}
                      <span className="ml-1.5 px-2 py-0.5 rounded bg-[#f6dcc8] text-[11px]">
                        {e.label || 'Assumption'}
                      </span>
                    </td>
                    <td className="p-3.5">{formatINR(e.order_value)}</td>
                    <td className="p-3.5">{formatINR(e.farm_share)}</td>
                    <td className="p-3.5">{formatINR(e.delivery_fee)}</td>
                    <td className="p-3.5">{formatINR(e.platform_fee)}</td>
                    <td className="p-3.5">{formatINR(e.support_cost)}</td>
                    <td className="p-3.5 font-bold text-[#1e341d]">
                      {formatINR(e.estimated_contribution)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-4">
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={economics}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#a89074" opacity={0.35} />
                  <XAxis dataKey="scenario" tick={{ fill: '#3d1a06', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#3d1a06', fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="farm_share" name="Farm share" stackId="a" fill="#1e341d" />
                  <Bar dataKey="delivery_fee" name="Delivery fee" stackId="a" fill="#a89074" />
                  <Bar dataKey="platform_fee" name="Platform fee" stackId="a" fill="#a8431f" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#3d1a06]/85">
          Contribution = platform fee + delivery fee - support cost. AI cost per order not yet included.
        </p>
      </section>

      {/* 5. Scale-up cost */}
      <section className="space-y-4">
        <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">5. Scale-up cost</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {scaleCosts.map((c) => (
            <div
              key={c.phase}
              className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                  {c.phase}: {c.scope}
                </h3>
                <span className="px-2.5 py-0.5 rounded bg-[#f6dcc8] text-xs font-medium">
                  {c.status}
                </span>
              </div>
              <div className="font-serif-brand text-2xl font-bold text-[#a8431f] tabular-nums">
                ~{formatINR(c.estimated_monthly_cost)} per month
              </div>
              <p className="text-sm text-[#3d1a06]/90">Drivers: {c.drivers}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 6. Roadmap */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">6. Roadmap</h2>
          <span className="px-3 py-1 rounded-lg bg-[#f6dcc8] text-xs font-medium">
            Phases 2 to 5 are not in the demo
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            '1. Local Farms (Phase 1)',
            '2. Multi-Farm Marketplace (Phase 2)',
            '3. More Regions (Phase 3)',
            '4. More Categories (Phase 4)',
            '5. Farm Intelligence (Phase 5)',
          ].map((item) => (
            <div
              key={item}
              className="rounded-xl bg-[#e3ecd9]/70 border border-[#a89074]/40 p-4 text-sm font-semibold text-[#1e341d]"
            >
              {item}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
