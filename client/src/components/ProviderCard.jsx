import { BriefcaseIcon, MapPinIcon } from '@phosphor-icons/react';
import { Link } from 'react-router';
import { pkr } from '../lib/format.js';
import { CategoryIcon } from '../lib/icons.jsx';
import { Avatar } from './ui/Avatar.jsx';
import { VerifiedBadge } from './ui/Badge.jsx';
import { Stars } from './ui/Stars.jsx';

export function ProviderCard({ provider: p }) {
  return (
    <article className="group relative flex h-full flex-col rounded-card border border-line bg-surface p-4 transition-colors duration-150 hover:border-ink/35">
      <div className="flex items-start gap-4">
        <Avatar src={p.avatar} name={p.name} size="lg" online={p.online} />
        <div className="min-w-0 flex-1">
          <h3 className="flex items-start gap-1.5 font-sans text-[0.98rem] font-semibold leading-snug text-ink">
            <Link
              to={`/providers/${p.id}`}
              className="after:absolute after:inset-0 after:rounded-card focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--accent-ring)]"
            >
              {p.name}
            </Link>
            {p.verified && <VerifiedBadge compact />}
          </h3>
          <Stars value={p.ratingAvg} showValue count={p.ratingCount} size={14} className="mt-0.5" />
          {p.availableNow && (
            <span className="mt-1 inline-flex items-center gap-1.5 text-[0.75rem] font-medium text-success">
              <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
              Available now
            </span>
          )}
          <p className="mt-1 flex items-center gap-1 text-[0.82rem] text-muted">
            <MapPinIcon size={14} aria-hidden="true" />
            {p.area ? `${p.area}, ` : ''}
            {p.city}
          </p>
        </div>
      </div>
      {p.headline && <p className="mt-3 line-clamp-2 text-[0.86rem] text-ink-2">{p.headline}</p>}
      <ul className="mb-4 mt-3 flex flex-wrap gap-1.5" aria-label="Services">
        {p.categories?.slice(0, 3).map((c) => (
          <li key={c.id} className="inline-flex items-center gap-1 rounded-[4px] border border-line px-1.5 py-0.5 text-[0.75rem] text-ink-2">
            <CategoryIcon name={c.icon} size={13} />
            {c.name}
          </li>
        ))}
      </ul>
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3 text-[0.78rem]">
        <span className="inline-flex items-center gap-1 text-muted">
          <BriefcaseIcon size={15} aria-hidden="true" />
          {p.jobsCompleted} jobs, {p.experienceYears} yrs exp.
        </span>
        {p.startingPrice ? <span className="font-semibold tabular-nums text-ink">From {pkr(p.startingPrice)}</span> : null}
      </div>
    </article>
  );
}
