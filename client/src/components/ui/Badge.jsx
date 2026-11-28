import { SealCheckIcon } from '@phosphor-icons/react';
import { OFFER_STATUS, REQUEST_STATUS, URGENCY } from '../../lib/format.js';
import { tr } from '../../lib/i18n.jsx';

const tones = {
  neutral: 'bg-surface-3 text-ink-2',
  accent: 'bg-accent-soft text-accent-text',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
};

const dots = {
  neutral: 'bg-muted',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
};

/** Small rectangular label. `dot` adds a status light, used for lifecycle states. */
export function Badge({ tone = 'neutral', icon: Icon, dot, children, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[4px] px-1.5 py-px text-[0.75rem] font-medium leading-5 ${tones[tone] || tones.neutral} ${className}`}
    >
      {dot && <span className={`size-1.5 rounded-full ${dots[tone] || dots.neutral}`} aria-hidden="true" />}
      {Icon && <Icon size={13} weight="bold" aria-hidden="true" />}
      {tr(children)}
    </span>
  );
}

export function RequestStatusBadge({ status, short }) {
  const s = REQUEST_STATUS[status] || REQUEST_STATUS.open;
  return (
    <Badge tone={s.tone} dot>
      {short ? s.short : s.label}
    </Badge>
  );
}

export function OfferStatusBadge({ status }) {
  const s = OFFER_STATUS[status] || OFFER_STATUS.pending;
  return (
    <Badge tone={s.tone} dot>
      {s.short}
    </Badge>
  );
}

export function UrgencyBadge({ urgency }) {
  const u = URGENCY[urgency] || URGENCY.today;
  return <Badge tone={u.tone}>{u.label}</Badge>;
}

export function VerifiedBadge({ compact }) {
  if (compact) {
    return (
      <span className="inline-flex text-ink" title="Verified provider: ID checked by LocalFix">
        <SealCheckIcon size={17} weight="fill" aria-hidden="true" />
        <span className="sr-only">Verified provider</span>
      </span>
    );
  }
  return (
    <Badge tone="neutral" icon={SealCheckIcon}>
      Verified
    </Badge>
  );
}
