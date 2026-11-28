import { ChatCircleTextIcon, ClockIcon, MapPinIcon, NavigationArrowIcon } from '@phosphor-icons/react';
import { Link } from 'react-router';
import { budgetLabel, OFFER_STATUS, pkr, plural, refCode, timeAgo } from '../lib/format.js';
import { CategoryIcon } from '../lib/icons.jsx';
import { Badge, RequestStatusBadge, UrgencyBadge } from './ui/Badge.jsx';

/** Job ticket for a service request. The whole row is one link target. */
export function RequestCard({ request: r, showStatus, showCustomer = true, to }) {
  const href = to || `/requests/${r.id}`;
  const thumb = r.images?.[0];
  return (
    <article className="group relative flex gap-4 rounded-card border border-line bg-surface p-4 transition-colors duration-150 hover:border-ink/35 sm:p-4">
      <div className="relative size-[4.5rem] shrink-0 overflow-hidden rounded-md border border-line bg-surface-3 sm:size-20">
        {thumb ? (
          <img src={thumb} alt="" width="80" height="80" loading="lazy" decoding="async" className="size-full object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <CategoryIcon name={r.category?.icon} size={28} />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-[0.7rem] text-muted">{refCode(r.id)}</span>
          <span className="inline-flex items-center gap-1 text-[0.78rem] font-semibold text-ink-2">
            <CategoryIcon name={r.category?.icon} size={13} />
            {r.category?.name}
          </span>
          <UrgencyBadge urgency={r.urgency} />
          {showStatus && <RequestStatusBadge status={r.status} short />}
          {r.myOffer && (
            <Badge tone={OFFER_STATUS[r.myOffer.status]?.tone} dot>
              Your offer {pkr(r.myOffer.price)}
              {r.myOffer.status !== 'pending' ? `, ${OFFER_STATUS[r.myOffer.status].short.toLowerCase()}` : ''}
            </Badge>
          )}
        </div>
        <h3 className="mt-1 line-clamp-2 font-sans text-[1rem] font-semibold leading-snug text-ink">
          <Link
            to={href}
            className="after:absolute after:inset-0 after:rounded-card group-hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--accent-ring)]"
          >
            {r.title}
          </Link>
        </h3>
        <p className="mt-0.5 line-clamp-1 text-[0.86rem] text-muted sm:line-clamp-2">{r.description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.78rem] text-muted">
          <span className="inline-flex items-center gap-1">
            <MapPinIcon size={14} aria-hidden="true" />
            {r.location?.area}, {r.location?.city}
          </span>
          {r.distanceKm !== undefined && (
            <span className="inline-flex items-center gap-1">
              <NavigationArrowIcon size={14} aria-hidden="true" />
              {r.distanceKm} km
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <ClockIcon size={14} aria-hidden="true" />
            {timeAgo(r.createdAt)}
          </span>
          <span className="inline-flex items-center gap-1">
            <ChatCircleTextIcon size={14} aria-hidden="true" />
            {plural(r.offerCount, 'offer')}
            {r.lowestOffer ? `, from ${pkr(r.lowestOffer)}` : ''}
          </span>
          <span className="font-semibold text-ink md:hidden">{budgetLabel(r.budget)}</span>
        </div>
      </div>
      <div className="hidden w-48 shrink-0 flex-col items-end justify-between border-l border-line pl-4 text-right md:flex">
        <div>
          <span className="eyebrow block">Budget</span>
          <span className="mt-0.5 block whitespace-nowrap text-[0.88rem] font-semibold tabular-nums text-ink">{budgetLabel(r.budget)}</span>
        </div>
        {showCustomer && r.customer?.name && <span className="text-[0.75rem] text-muted">Posted by {r.customer.name}</span>}
      </div>
    </article>
  );
}
