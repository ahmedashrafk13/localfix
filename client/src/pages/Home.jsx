import { ArrowRightIcon, ArrowUpRightIcon } from '@phosphor-icons/react';
import { Link } from 'react-router';
import { ProviderCard } from '../components/ProviderCard.jsx';
import { ButtonLink } from '../components/ui/Button.jsx';
import { Skeleton } from '../components/ui/States.jsx';
import { Stars } from '../components/ui/Stars.jsx';
import { useAppData } from '../context/AppDataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, timeAgo } from '../lib/format.js';
import { useApi, useDocumentTitle } from '../lib/hooks.js';

function SectionHead({ id, kicker, title, link }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-t border-ink pt-4">
      <div>
        <p className="eyebrow">{kicker}</p>
        <h2 id={id} className="mt-2 max-w-2xl text-[1.85rem] font-bold leading-[1.1] text-ink sm:text-[2.4rem]">
          {title}
        </h2>
      </div>
      {link && (
        <Link
          to={link.to}
          className="inline-flex min-h-10 items-center gap-1.5 text-[0.88rem] font-semibold text-ink underline decoration-accent decoration-2 underline-offset-4 hover:decoration-ink"
        >
          {link.label} <ArrowRightIcon size={15} aria-hidden="true" className="rtl:-scale-x-100" />
        </Link>
      )}
    </div>
  );
}

function Hero({ stats, loading }) {
  const { user } = useAuth();
  const isProvider = user?.role === 'provider';
  const figures = stats
    ? [
        { value: stats.verifiedProviders, label: 'ID-verified providers' },
        { value: stats.jobsCompleted, label: 'Jobs completed' },
        { value: stats.avgRating ? stats.avgRating.toFixed(1) : 'New', label: `Avg. rating, ${stats.reviewCount} reviews` },
        {
          value: stats.medianFirstOfferMins != null ? `${stats.medianFirstOfferMins}m` : (stats.avgOffersPerRequest ?? '0'),
          label: stats.medianFirstOfferMins != null ? 'Median time to first offer' : 'Offers per request',
        },
      ]
    : [];

  return (
    <section className="border-b border-line bg-surface">
      <div className="container-page grid gap-10 pb-10 pt-10 sm:pt-14 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pb-14 lg:pt-16">
        <div className="flex flex-col">
          <p className="eyebrow">Islamabad &amp; Rawalpindi / Home repair marketplace</p>
          <h1 className="display-wide mt-5 text-[2.6rem] font-extrabold uppercase leading-[0.98] text-ink sm:text-[3.6rem] lg:text-[4.1rem]">
            Post the job.
            <br />
            Local pros <span className="bg-accent px-1.5 text-on-accent [box-decoration-break:clone]">bid</span> for it.
          </h1>
          <p className="mt-6 max-w-[48ch] text-[1.05rem] leading-relaxed text-ink-2">
            Describe the problem once. ID-verified plumbers, electricians and technicians nearby send their price and arrival time. You compare, chat and hire,
            and your payment is held in escrow until the job is done.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            {isProvider ? (
              <ButtonLink to="/provider/requests" size="lg" variant="accent" trailingIcon={ArrowRightIcon}>
                Find work near you
              </ButtonLink>
            ) : (
              <ButtonLink to="/post-request" size="lg" variant="accent" trailingIcon={ArrowRightIcon}>
                Post a request
              </ButtonLink>
            )}
            <ButtonLink to="/providers" variant="secondary" size="lg">
              Browse providers
            </ButtonLink>
          </div>

          <dl className="mt-auto grid grid-cols-2 border-t border-line pt-6 max-lg:mt-10 sm:grid-cols-4">
            {loading &&
              Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="space-y-2 py-1 pr-4">
                  <Skeleton className="h-8 w-16" />
                  <Skeleton className="h-3 w-24" />
                </div>
              ))}
            {figures.map((f, i) => (
              <div
                key={f.label}
                className={`py-1 pr-4 ${i > 0 ? 'sm:border-l sm:border-line sm:pl-4' : ''} ${i === 2 ? 'max-sm:mt-4' : ''} ${i === 3 ? 'max-sm:mt-4 max-sm:border-l max-sm:border-line max-sm:pl-4' : ''} ${i === 1 ? 'max-sm:border-l max-sm:border-line max-sm:pl-4' : ''}`}
              >
                <dd className="font-display text-[1.9rem] font-bold leading-none tabular-nums text-ink">{f.value}</dd>
                <dt className="mt-1.5 text-[0.78rem] leading-snug text-muted">{f.label}</dt>
              </div>
            ))}
          </dl>
          {stats && <p className="mt-3 font-mono text-[0.7rem] text-muted">Live platform data, updated {timeAgo(stats.updatedAt)}</p>}
        </div>

        <figure className="flex flex-col">
          <div className="relative overflow-hidden rounded-card border border-line bg-surface-3 lg:min-h-[26rem] lg:flex-1">
            <img
              src="/hero-960.webp"
              srcSet="/hero-640.webp 640w, /hero-960.webp 960w, /hero-1280.webp 1280w"
              sizes="(min-width: 1024px) 44vw, 100vw"
              width="1280"
              height="880"
              alt="A technician repairing a kitchen appliance with a screwdriver"
              fetchPriority="high"
              decoding="async"
              className="aspect-[4/3.4] w-full object-cover lg:absolute lg:inset-0 lg:aspect-auto lg:size-full"
            />
          </div>
          <figcaption className="mt-2.5 flex items-center justify-between gap-4 font-mono text-[0.7rem] uppercase tracking-[0.06em] text-muted">
            <span>Appliance repair / G-11, Islamabad</span>
            <span>Escrow protected</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

function Categories() {
  const { categories, loaded } = useAppData();
  return (
    <section aria-labelledby="cat-heading" className="container-page pt-16 lg:pt-20">
      <SectionHead id="cat-heading" kicker="Services" title="What needs fixing?" link={{ to: '/providers', label: 'All providers' }} />
      <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-5">
        {!loaded &&
          Array.from({ length: 10 }, (_, i) => (
            <li key={i}>
              <Skeleton className="aspect-[4/3] rounded-card" />
              <Skeleton className="mt-3 h-4 w-24" />
            </li>
          ))}
        {categories.map((c, i) => (
          <li key={c.id}>
            <Link to={`/post-request?category=${c.slug}`} className="group block">
              <div className="overflow-hidden rounded-card border border-line bg-surface-3">
                {c.image ? (
                  <img
                    src={c.image}
                    alt=""
                    width="400"
                    height="300"
                    loading="lazy"
                    decoding="async"
                    className="aspect-[4/3] w-full object-cover grayscale-[35%] transition duration-500 group-hover:scale-[1.03] group-hover:grayscale-0"
                  />
                ) : (
                  <div className="aspect-[4/3]" />
                )}
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2 border-b border-line pb-2 group-hover:border-ink">
                <span className="font-semibold text-ink">{c.name}</span>
                <span className="font-mono text-[0.7rem] text-muted">{String(i + 1).padStart(2, '0')}</span>
              </div>
              <span className="mt-1 block text-[0.8rem] text-muted">
                {c.providers} verified {c.providers === 1 ? 'pro' : 'pros'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STEPS = [
  { title: 'Describe the problem', text: 'Pick a service, add photos and your area. Takes about two minutes. Your exact address stays private.' },
  { title: 'Receive offers', text: 'Verified providers nearby send a fixed price, an arrival window and what is included.' },
  { title: 'Compare and chat', text: 'Sort by price, rating or distance. Ask questions in chat before you commit.' },
  { title: 'Hire, pay, review', text: 'Payment is held in escrow and released when you confirm the job is done. Then rate the work.' },
];

function HowItWorks() {
  return (
    <section aria-labelledby="how-heading" className="container-page pt-16 lg:pt-24">
      <SectionHead id="how-heading" kicker="How it works" title="Prices drop when pros compete" link={{ to: '/how-it-works', label: 'Full guide' }} />
      <ol className="mt-8 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="bg-surface p-5 sm:p-6">
            <span className="font-mono text-[0.78rem] font-medium text-muted">STEP {String(i + 1).padStart(2, '0')}</span>
            <h3 className="mt-6 text-[1.15rem] font-bold text-ink">{s.title}</h3>
            <p className="mt-2 text-[0.9rem] text-ink-2">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function FeaturedProviders({ providers, loading }) {
  if (!loading && !providers?.length) return null;
  return (
    <section aria-labelledby="pros-heading" className="container-page pt-16 lg:pt-24">
      <SectionHead id="pros-heading" kicker="Providers" title="Top-rated near you" link={{ to: '/providers?sort=rating', label: 'See all providers' }} />
      <ul className="scrollbar-none -mx-4 mt-8 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0">
        {loading &&
          Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="w-[80%] shrink-0 snap-start sm:w-[45%] lg:w-auto">
              <Skeleton className="h-56 rounded-card" />
            </li>
          ))}
        {providers?.slice(0, 8).map((p) => (
          <li key={p.id} className="w-[80%] shrink-0 snap-start sm:w-[45%] lg:w-auto">
            <ProviderCard provider={p} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const TRUST = [
  { title: 'Every provider is ID-checked', text: 'Our team reviews CNIC documents before a provider can send a single offer.' },
  { title: 'Payment held in escrow', text: 'Money moves to the provider only after you confirm the work. Disputes go to a human moderator.' },
  { title: 'Your address stays private', text: 'Providers see your area only. The exact address goes to the one you hire.' },
  { title: 'Reviews come from real jobs', text: 'Only customers who completed and paid for a job can rate the provider.' },
];

function Trust() {
  return (
    <section aria-labelledby="trust-heading" className="container-page pt-16 lg:pt-24">
      <SectionHead id="trust-heading" kicker="Safety" title="Built for trust, not guesswork" link={{ to: '/safety', label: 'How we keep LocalFix safe' }} />
      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_1.1fr] lg:gap-12">
        <div className="overflow-hidden rounded-card border border-line">
          <img
            src="/uploads/seed/about.webp"
            alt="A technician's tools laid out on a workbench"
            width="1400"
            height="900"
            loading="lazy"
            decoding="async"
            className="aspect-[14/10] size-full object-cover"
          />
        </div>
        <ul className="rows border-y border-line">
          {TRUST.map((t, i) => (
            <li key={t.title} className="grid grid-cols-[2.5rem_1fr] gap-3 py-5">
              <span className="font-mono text-[0.78rem] text-muted">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3 className="font-sans text-[1rem] font-semibold text-ink">{t.title}</h3>
                <p className="mt-1 text-[0.9rem] text-ink-2">{t.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Testimonials({ reviews }) {
  if (!reviews?.length) return null;
  return (
    <section aria-labelledby="reviews-heading" className="container-page pt-16 lg:pt-24">
      <SectionHead id="reviews-heading" kicker="Reviews" title="What customers say after the job" />
      <div className="mt-8 grid gap-x-8 gap-y-10 md:grid-cols-3">
        {reviews.slice(0, 3).map((r) => (
          <figure key={r.id} className="border-t border-line pt-5">
            <Stars value={r.rating} size={15} />
            <blockquote className="mt-4 line-clamp-5 font-display text-[1.15rem] font-medium leading-snug text-ink">&ldquo;{r.comment}&rdquo;</blockquote>
            <figcaption className="mt-5 text-[0.85rem]">
              <span className="font-semibold text-ink">{r.customer.name}</span>
              <span className="block text-muted">
                {[r.customer.city, r.request?.category && `${r.request.category.name} job`, r.provider?.name && `with ${r.provider.name}`]
                  .filter(Boolean)
                  .join(' / ')}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

function ProviderCta() {
  return (
    <section aria-labelledby="pro-cta-heading" className="container-page pt-16 lg:pt-24">
      <div className="overflow-hidden rounded-card bg-[#141414] text-[#f2f1ec]">
        <div className="hazard h-2" aria-hidden="true" />
        <div className="grid gap-10 p-7 sm:p-10 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:p-12">
          <div>
            <p className="font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#a9a79e]">For tradespeople</p>
            <h2 id="pro-cta-heading" className="display-wide mt-3 text-[2rem] font-extrabold uppercase leading-[1] sm:text-[2.8rem]">
              Steady local jobs.
              <br />
              No cold calls.
            </h2>
            <p className="mt-5 max-w-[48ch] text-[#cfcdc4]">
              Get alerts for requests in your trade and area, quote your own price, get paid through escrow, and build a rating customers can trust.
            </p>
            <ButtonLink to="/register?role=provider" size="lg" variant="accent" className="mt-8" trailingIcon={ArrowRightIcon}>
              Become a provider
            </ButtonLink>
          </div>
          <ul className="border-t border-white/15 text-[0.95rem]">
            {['Free to join and send offers', 'You set your own prices', 'Paid out to your bank or JazzCash', 'Verified badge after an ID check'].map(
              (t, i) => (
                <li key={t} className="flex items-baseline gap-4 border-b border-white/15 py-3.5">
                  <span className="font-mono text-[0.72rem] text-[#f5c518]">{String(i + 1).padStart(2, '0')}</span>
                  {t}
                </li>
              )
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}

function LatestTips() {
  const { data } = useApi('/tips');
  const tips = data?.items?.slice(0, 3) || [];
  if (!tips.length) return null;
  return (
    <section aria-labelledby="tips-heading" className="container-page pt-16 lg:pt-24">
      <SectionHead id="tips-heading" kicker="Field notes" title="Maintenance tips" link={{ to: '/tips', label: 'All articles' }} />
      <ul className="mt-8 grid gap-8 md:grid-cols-3">
        {tips.map((t) => (
          <li key={t.id}>
            <Link to={`/tips/${t.slug}`} className="group block">
              <div className="overflow-hidden rounded-card border border-line bg-surface-3">
                {t.cover && (
                  <img
                    src={t.cover}
                    alt=""
                    width="800"
                    height="500"
                    loading="lazy"
                    decoding="async"
                    className="aspect-[16/10] w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                  />
                )}
              </div>
              <p className="eyebrow mt-4">{t.category?.name}</p>
              <h3 className="mt-1.5 flex items-start justify-between gap-3 font-sans text-[1.05rem] font-semibold leading-snug text-ink">
                <span className="group-hover:underline">{t.title}</span>
                <ArrowUpRightIcon size={16} className="mt-1 shrink-0 text-muted group-hover:text-ink" aria-hidden="true" />
              </h3>
              <p className="mt-2 font-mono text-[0.72rem] text-muted">
                {formatDate(t.publishedAt)} / {t.readMins} min read
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Home() {
  useDocumentTitle('');
  const { data: stats, loading } = useApi('/stats/public');
  return (
    <>
      <Hero stats={stats} loading={loading} />
      <Categories />
      <HowItWorks />
      <FeaturedProviders providers={stats?.featuredProviders} loading={loading} />
      <Trust />
      <Testimonials reviews={stats?.testimonials} />
      <ProviderCta />
      <LatestTips />
    </>
  );
}
