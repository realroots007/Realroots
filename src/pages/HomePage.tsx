import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, MapPin, ShieldCheck, Sprout } from 'lucide-react';
import { SOURCE_LINKS, getFarmOwnerInfo } from '../config';
import { useAuth } from '../context/AuthContext';
import { PREVIEW_BATCHES, PREVIEW_FARMS, PREVIEW_PRODUCTS } from '../data/previewFixtures';
import { formatProduceUnit, formatRelativeHarvest } from '../lib/formatters';
import { resolveGuideContent } from '../lib/guideContent';
import { getSupabaseClient } from '../lib/supabase';
import { fetchBatchesWithRelations, selectLatestPublishedGuide } from '../lib/supabaseQueries';
import { BatchWithDetails, Farm, Product } from '../types/database';
import { Logo } from '../components/Logo';
import { PlaceholderImage, StatusChip } from '../components/SharedUI';
import { ORGANIC_FARM_CRATE_IMAGE } from '../lib/produceImages';

function SourceLabel({ name }: { name: string }) {
  const url = SOURCE_LINKS[name];
  if (url) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="underline">
        {name}
      </a>
    );
  }
  return <span>{name}</span>;
}

export function HomePage() {
  const { mode, effectiveRole } = useAuth();
  const [verifiedFarms, setVerifiedFarms] = useState<Farm[]>(() =>
    PREVIEW_FARMS.filter((f) => f.verification_status === 'verified')
  );
  const [products, setProducts] = useState<Product[]>(PREVIEW_PRODUCTS);
  const [sampleBatches, setSampleBatches] = useState<BatchWithDetails[]>(PREVIEW_BATCHES);

  useEffect(() => {
    if (mode !== 'connected') {
      setVerifiedFarms(PREVIEW_FARMS.filter((f) => f.verification_status === 'verified'));
      setProducts(PREVIEW_PRODUCTS);
      setSampleBatches(PREVIEW_BATCHES);
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) return;
    Promise.all([
      sb.from('farms').select('*').eq('verification_status', 'verified').order('id'),
      sb.from('products').select('*').eq('active', true).order('id'),
      fetchBatchesWithRelations(sb, {
        statuses: ['active'],
        orderBy: 'created_at',
        include: ['product', 'farm', 'guides'],
      }),
    ])
      .then(([fRes, pRes, bRes]) => {
        if (!fRes.error && fRes.data && fRes.data.length > 0) {
          setVerifiedFarms(fRes.data as Farm[]);
        }
        if (!pRes.error && pRes.data && pRes.data.length > 0) {
          setProducts(pRes.data as Product[]);
        }
        if (!bRes.error && bRes.data && bRes.data.length > 0) {
          const approved = (bRes.data as BatchWithDetails[])
            .map((b) => ({
              ...b,
              approved_guide: selectLatestPublishedGuide(b.guides),
            }))
            .filter((b) => Boolean(b.approved_guide))
            .sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
          if (approved.length > 0) {
            setSampleBatches(approved);
          }
        }
      })
      .catch(() => {});
  }, [mode]);

  const counts = {
    farms: verifiedFarms.length,
    products: products.length,
  };

  const farmerTarget = effectiveRole === 'farmer' ? '/farm' : '/auth?mode=signup&role=farmer';

  return (
    <div className="space-y-16 sm:space-y-20">
      {/* 1. Hero */}
      <section className="bg-[#1e341d] text-[#f7e7d0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <Logo variant="primary" className="h-28 w-auto text-[#f7e7d0]" />
            <div className="space-y-3">
              <p className="text-xs sm:text-sm tracking-[0.14em] uppercase text-[#f7e7d0]/85 font-medium">
                LOCAL FARMS + REAL FOOD + STRONGER COMMUNITIES
              </p>
              <h1 className="font-serif-brand text-4xl sm:text-5xl font-bold text-[#f7e7d0] leading-tight">
                Real Roots
              </h1>
              <p className="font-script text-2xl sm:text-3xl text-[#f7e7d0]/95 leading-snug max-w-2xl">
                Connecting local organic farms with consumers through direct commerce, AI-powered support and visual education.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/shop"
                className="min-h-[44px] px-6 py-3 rounded-xl bg-[#f7e7d0] text-[#1e341d] font-semibold inline-flex items-center gap-2 hover:opacity-95"
              >
                <span>Shop this week&apos;s batches</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to={farmerTarget}
                className="min-h-[44px] px-6 py-3 rounded-xl border border-[#f7e7d0]/70 text-[#f7e7d0] font-semibold inline-flex items-center gap-2 hover:bg-[#f7e7d0]/10"
              >
                <span>I&apos;m a farmer</span>
              </Link>
            </div>

            <p className="text-sm text-[#f7e7d0]/85 tabular-nums">
              {counts.farms} verified local farms · {counts.products} seasonal vegetables
            </p>
          </div>

          {/* Right side: organic farm harvest crate photograph */}
          <div className="lg:col-span-5">
            <div className="relative rounded-2xl bg-[#f7e7d0] text-[#3d1a06] border border-[#a89074]/50 p-4 sm:p-5 space-y-3">
              <img
                src={ORGANIC_FARM_CRATE_IMAGE}
                alt="Wooden crate overflowing with freshly harvested organic carrots, tomatoes, spinach, and beetroots"
                referrerPolicy="no-referrer"
                className="w-full h-64 sm:h-72 object-cover rounded-xl"
              />
              <p className="text-xs text-[#3d1a06]/85 text-center font-medium">
                Good Food Grows Together — warm farm light, wooden crates, and real harvest variation.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Verified Farms, 12 Seasonal Vegetables & Active Batches */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
              Verified farms &amp; seasonal catalog
            </h2>
            <p className="text-sm sm:text-base text-[#3d1a06]/85">
              {counts.farms} verified local farms · {counts.products} seasonal vegetables · {sampleBatches.length} active harvest batches
            </p>
          </div>
          <Link
            to="/shop"
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <span>Open Shop</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {/* Verified Farms */}
        <div className="space-y-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#1e341d]">
            Verified farms ({verifiedFarms.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {verifiedFarms.map((farm) => {
              const owner = getFarmOwnerInfo(farm.owner_profile_id);
              const farmBatchCount = sampleBatches.filter((b) => b.farm_id === farm.id).length;
              return (
                <Link
                  key={farm.id}
                  to={farmBatchCount > 0 ? `/shop?farm=${farm.id}` : '/shop#verified-farms'}
                  className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-2 hover:border-[#1e341d] transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-serif-brand text-lg font-bold text-[#1e341d]">
                        {farm.name}
                      </div>
                      <div className="text-xs text-[#3d1a06]/80 inline-flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>{farm.location || 'Delhi'}</span>
                        <span>·</span>
                        <span className="font-mono">{farm.id}</span>
                      </div>
                    </div>
                    <StatusChip kind="farm" status={farm.verification_status} />
                  </div>
                  <div className="text-xs text-[#3d1a06]/90 space-y-0.5 pt-1">
                    <div>
                      <strong>Grower:</strong> {owner ? `${owner.fullName} (${farm.owner_profile_id})` : farm.owner_profile_id}
                    </div>
                    {farm.verification_reference && (
                      <div>
                        <strong>Ref:</strong> <span className="font-mono">{farm.verification_reference}</span>
                      </div>
                    )}
                    <div className="text-[#1e341d] font-medium pt-0.5">
                      {farmBatchCount > 0
                        ? `${farmBatchCount} active ${farmBatchCount === 1 ? 'batch' : 'batches'} available`
                        : 'Verified partner · Next harvest coming soon'}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        {/* Active Batches Preview */}
        {sampleBatches.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#1e341d]">
              This week&apos;s active batches ({sampleBatches.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              {sampleBatches.slice(0, 5).map((b) => {
                const guide = b.approved_guide;
                const resolvedGuide = guide ? resolveGuideContent(guide) : null;
                const shelf = resolvedGuide?.shelfLifeDays ?? null;
                const storage = resolvedGuide?.storageInstructions || null;
                const unit = b.product?.unit ?? 'kg';
                return (
                  <Link
                    key={b.id}
                    to={`/batch/${b.id}`}
                    className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/50 p-4 flex flex-col justify-between gap-2.5 hover:border-[#1e341d]"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-serif-brand text-lg font-bold text-[#1e341d]">
                          {b.product?.name}
                        </span>
                        <span className="text-xs font-bold text-[#1e341d] tabular-nums">
                          {formatProduceUnit(b.price, unit)}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-[#3d1a06]/75">
                        {b.batch_code} · {b.id}
                      </div>
                      <div className="text-xs text-[#3d1a06]/85">
                        {b.farm?.name} · {b.stock_qty} {unit} left
                      </div>
                      {shelf && (
                        <div className="text-[11px] text-[#1e341d] font-medium">
                          Shelf life: {shelf} days
                        </div>
                      )}
                      {storage && (
                        <p className="text-[11px] text-[#3d1a06]/80 line-clamp-2">{storage}</p>
                      )}
                    </div>
                    {guide?.id && (
                      <div className="text-[11px] font-mono text-[#1e341d]/85 pt-1 border-t border-[#a89074]/25">
                        {guide.id}
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {/* All 12 Active Vegetables */}
        <div className="space-y-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#1e341d]">
            Seasonal vegetables catalog ({products.length})
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {products.map((prod) => {
              const activeBatch = sampleBatches.find((b) => b.product_id === prod.id);
              return (
                <Link
                  key={prod.id}
                  to={activeBatch ? `/batch/${activeBatch.id}` : '/shop#seasonal-catalog'}
                  className="rounded-xl bg-[#e3ecd9]/55 border border-[#a89074]/40 p-3.5 space-y-1 hover:border-[#1e341d]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-serif-brand text-base font-bold text-[#1e341d]">
                      {prod.name}
                    </span>
                    <span className="font-mono text-[10px] text-[#3d1a06]/75">{prod.id}</span>
                  </div>
                  <div className="text-xs text-[#3d1a06]/80">
                    {prod.category} · per {prod.unit}
                  </div>
                  {prod.description && (
                    <div className="text-xs text-[#3d1a06]/90">{prod.description}</div>
                  )}
                  <div className="pt-1 text-[11px] font-semibold text-[#1e341d] inline-flex items-center gap-1">
                    {activeBatch ? (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{formatProduceUnit(activeBatch.price, prod.unit)} · In season</span>
                      </>
                    ) : (
                      <span>Seasonal catalog</span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Three cards: Problem, Solution, Impact */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="rounded-2xl bg-[#f6dcc8] border border-[#a89074]/40 p-6 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[#a8431f]">Problem</div>
            <p className="text-base text-[#3d1a06]">
              Consumers want to trust the farm, not just the label &lsquo;organic.&rsquo; Farmers want predictable demand, not just another marketplace. Most existing platforms sit somewhere in between, but don&apos;t fully solve the trust and predictability problem.
            </p>
          </div>
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-6 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[#1e341d]">Solution</div>
            <p className="text-base text-[#3d1a06]">
              AI connects customers with verified farm supply, educates them on what to expect from organic produce, recommends the right products, and helps improve availability while reducing waste.
            </p>
          </div>
          <div className="rounded-2xl bg-[#dbe9ee] border border-[#a89074]/40 p-6 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[#1e341d]">Impact</div>
            <p className="text-base text-[#3d1a06]">
              Farm sells directly to customers and at scale. Fewer rejections and queries.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Who it is for */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
        <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
          Who it is for
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-1.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]">Primary</div>
            <p className="text-base text-[#3d1a06]">
              Eco-conscious consumers who want authentic, direct-from-farm organic produce.
            </p>
          </div>
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-1.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]">Secondary</div>
            <p className="text-base text-[#3d1a06]">
              Local organic farmers and aggregators who want to digitize inventory and manage customers without overhead.
            </p>
          </div>
        </div>
      </section>

      {/* 4. Pain points and evidence */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
          Pain points and evidence
        </h2>

        <div className="space-y-4">
          {[
            {
              num: 1,
              title: 'Trust gap',
              line: 'Shoppers cannot tell what is genuinely organic; labels alone are not trustworthy.',
              stat: '79%',
              detail: 'low or no trust in State/District food regulators (79% of 22,819 consumers; ',
              source: 'LocalCircles, 26 Aug 2026',
              suffix: ').',
            },
            {
              num: 2,
              title: 'Expectation gap',
              line: 'Shoppers expect store-perfect looks; real organic produce differs.',
              stat: '47.9%',
              detail: 'are partially aware of organic food products (of 384 urban shoppers in Kalaburagi; 10.9% unaware; ',
              source: 'IIM Kozhikode, ICMTS 2020',
              suffix: ').',
            },
            {
              num: 3,
              title: 'Unpredictable demand and fragmented access',
              line: 'Farmers have no dependable direct channel.',
              stat: '98%',
              detail: 'of organic farmers sold in the open market (West Bengal study; only 2% had a link to a specialised organic market; one state, so indicative).',
              source: '',
              suffix: '',
            },
            {
              num: 4,
              title: 'Support overhead',
              line: 'Small farms lack staff for repeat questions.',
              stat: 'Pilot',
              detail: 'no verified percentage found yet. We will measure support hours per week and tickets per order in the pilot baseline (weeks 1 to 4).',
              source: '',
              suffix: '',
            },
          ].map((row) => (
            <div
              key={row.num}
              className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-4">
                <span className="w-9 h-9 rounded-full bg-[#1e341d] text-[#f7e7d0] font-bold flex items-center justify-center shrink-0 tabular-nums">
                  {row.num}
                </span>
                <div className="space-y-1">
                  <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">{row.title}</h3>
                  <p className="text-base text-[#3d1a06]">{row.line}</p>
                  <p className="text-sm text-[#3d1a06]/85">
                    {row.detail}
                    {row.source && <SourceLabel name={row.source} />}
                    {row.suffix}
                  </p>
                </div>
              </div>
              <div className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#a8431f] tabular-nums shrink-0 md:text-right">
                {row.stat}
              </div>
            </div>
          ))}
        </div>

        <p className="text-xs text-[#3d1a06]/80">
          Figures as reported by each source; not independently re-verified.
        </p>
      </section>

      {/* 5. The big idea: The Expectation Guide */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="rounded-2xl bg-[#e3ecd9]/60 border border-[#a89074]/40 p-6 sm:p-10 space-y-8">
          <div className="space-y-2">
            <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
              The Expectation Guide
            </h2>
            <p className="text-base text-[#3d1a06] max-w-2xl">
              A &lsquo;what to expect&rsquo; guide for each farm and each batch, shown on the product page and again at checkout.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: Phone-style card */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/60 p-5 space-y-4 max-w-sm mx-auto lg:mx-0">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                      This week&apos;s carrots
                    </h3>
                    <p className="text-xs text-[#3d1a06]/80">
                      {formatRelativeHarvest('2026-10-20')}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-medium inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Guide approved</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#1e341d]">This batch</div>
                    <PlaceholderImage
                      produceName="Carrot"
                      category="Root Vegetable"
                      variant="batch"
                      subtitle="Natural shape"
                      className="h-28"
                    />
                    <div className="text-[11px] text-[#3d1a06]/80">Unwashed, natural shape &amp; soil</div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#1e341d]">Store look</div>
                    <PlaceholderImage
                      produceName="Carrot"
                      category="Root Vegetable"
                      variant="store"
                      subtitle="Uniform retail"
                      className="h-28"
                    />
                    <div className="text-[11px] text-[#3d1a06]/80">Polished, uniform &amp; shiny</div>
                  </div>
                </div>

                <p className="text-sm text-[#3d1a06] bg-[#e3ecd9]/70 rounded-xl p-3">
                  What to expect: uneven shapes and some soil are normal. Keeps about a week in the fridge.
                </p>

                <Link
                  to="/shop"
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium inline-flex items-center justify-center"
                >
                  Add to basket
                </Link>
              </div>
            </div>

            {/* Right: How the AI works */}
            <div className="lg:col-span-7 space-y-6">
              <h3 className="font-serif-brand text-xl sm:text-2xl font-bold text-[#1e341d]">
                How the AI works
              </h3>
              <ol className="space-y-4">
                {[
                  'Farmer uploads batch photos and harvest details.',
                  'AI compares them with supermarket standards and drafts the guide in plain language.',
                  'The farmer reviews it before it goes live.',
                  'The support assistant answers from the same guide, so replies match what shoppers saw.',
                ].map((step, i) => (
                  <li key={i} className="flex items-start gap-3.5">
                    <span className="w-8 h-8 rounded-full bg-[#1e341d] text-[#f7e7d0] text-sm font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {i + 1}
                    </span>
                    <p className="text-base text-[#3d1a06] pt-0.5">{step}</p>
                  </li>
                ))}
              </ol>

              <p className="font-script text-3xl text-[#1e341d] pt-2">
                Same veggie. Different expectations.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Two feature cards */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-2">
          <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
            Smart E-Commerce Hub
          </h2>
          <p className="text-base text-[#3d1a06]">
            Recommends seasonal produce by preference and location. One app for multi-farm inventory, basket building and checkout.
          </p>
        </div>
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-2">
          <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
            Automated Support, 24/7
          </h2>
          <p className="text-base text-[#3d1a06]">
            A conversational assistant for orders, delivery schedules, shelf-life and refund policy, grounded in the batch guide.
          </p>
        </div>
      </section>

      {/* 7. What is different */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
          What is different
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-2">
            <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">Online marketplaces</h3>
            <p className="text-sm text-[#3d1a06]">
              List and sell produce with generic descriptions. Expectations never set.
            </p>
          </div>
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-2">
            <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">Farm subscription boxes</h3>
            <p className="text-sm text-[#3d1a06]">
              Fixed boxes with no explanation of why produce varies by batch.
            </p>
          </div>
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-2">
            <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">Grocery delivery apps</h3>
            <p className="text-sm text-[#3d1a06]">
              Built around a uniform look. Support helps after a dispute starts.
            </p>
          </div>
          <div className="rounded-2xl bg-[#1e341d] text-[#f7e7d0] border border-[#1e341d] p-5 space-y-2">
            <h3 className="font-serif-brand text-lg font-bold text-[#f7e7d0]">Real Roots</h3>
            <p className="text-sm text-[#f7e7d0]/95">
              Teaches before the purchase, batch by batch. Support and refunds follow what was shown.
            </p>
          </div>
        </div>
      </section>

      {/* 8. Expected outcome and success signals */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
            Expected outcome and success signals
          </h2>
          <p className="text-sm text-[#3d1a06]/80">Pilot targets, vs. a baseline from weeks 1-4</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5 space-y-2">
            <div className="font-serif-brand text-lg font-bold text-[#1e341d]">Direct Market Access</div>
            <p className="text-sm text-[#3d1a06]">Local farms gain a scalable digital sales channel.</p>
          </div>
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5 space-y-2">
            <div className="font-serif-brand text-3xl font-bold text-[#a8431f] tabular-nums">-30%</div>
            <div className="font-semibold text-[#1e341d]">Increased Customer Trust</div>
            <p className="text-sm text-[#3d1a06]">Fewer order rejections, because expectations are set before purchase.</p>
          </div>
          <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5 space-y-2">
            <div className="font-serif-brand text-3xl font-bold text-[#a8431f] tabular-nums">-40%</div>
            <div className="font-semibold text-[#1e341d]">Efficient Support Operations</div>
            <p className="text-sm text-[#3d1a06]">Fewer appearance-related tickets; replies in under 1 minute, 24/7.</p>
          </div>
          <div className="rounded-2xl bg-[#dbe9ee] border border-[#a89074]/40 p-5 space-y-2">
            <div className="font-serif-brand text-lg font-bold text-[#1e341d]">Success Signals</div>
            <p className="text-sm text-[#3d1a06]">
              Conversion from product views to orders; repeat purchase rate; fewer support tickets; satisfaction scores on AI-handled chats.
            </p>
          </div>
        </div>
      </section>

      {/* 9. Scale beyond */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
              Scale beyond
            </h2>
            <span className="px-3 py-1 rounded-lg bg-[#f6dcc8] text-[#3d1a06] text-xs font-medium">
              Roadmap, not in the hackathon demo
            </span>
          </div>
          <p className="text-base text-[#3d1a06]">
            From local farms to healthier futures. Start local. Grow regional. Expand the impact.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {[
            { step: 1, title: 'Local Farms', phase: 'Phase 1', desc: 'Direct batches with Expectation Guides.' },
            { step: 2, title: 'Multi-Farm Marketplace', phase: 'Phase 2', desc: 'Multiple verified local farms in one hub.' },
            { step: 3, title: 'More Regions', phase: 'Phase 3', desc: 'Regional seasonal hubs across cities.' },
            { step: 4, title: 'More Categories', phase: 'Phase 4', desc: 'Fruits, Vegetables, Dairy, Grains.' },
            { step: 5, title: 'Farm Intelligence', phase: 'Phase 5', desc: 'Tracking, Insights, Reporting.' },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-4 space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1e341d] uppercase">{item.phase}</span>
                <Sprout className="w-4 h-4 text-[#1e341d]" />
              </div>
              <h3 className="font-serif-brand text-base font-bold text-[#1e341d]">
                {item.step}. {item.title}
              </h3>
              <p className="text-sm text-[#3d1a06]/90">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
