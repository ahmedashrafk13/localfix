import { tr } from '../../lib/i18n.jsx';

/** Panel: white surface on a hairline. No shadow; hierarchy comes from rules and type. */
export function Card({ as: Tag = 'div', className = '', padded = true, children, ...props }) {
  return (
    <Tag className={`rounded-card border border-line bg-surface ${padded ? 'p-4 sm:p-5' : ''} ${className}`} {...props}>
      {children}
    </Tag>
  );
}

export function CardHeader({ title, description, action, as: H = 'h2' }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <H className="font-sans text-[0.98rem] font-semibold tracking-tight text-ink">{tr(title)}</H>
        {description && <p className="mt-0.5 text-[0.85rem] text-muted">{tr(description)}</p>}
      </div>
      {action}
    </div>
  );
}

/** KPI cell. Designed to sit in a StatStrip (a ruled row), but works alone too. */
export function Stat({ label, value, hint, icon: Icon }) {
  return (
    <div className="min-w-0 rounded-card border border-line bg-surface px-4 py-3.5 sm:px-5 sm:py-4">
      <div className="flex items-center justify-between gap-2">
        <p className="eyebrow truncate">{tr(label)}</p>
        {Icon && <Icon size={16} className="shrink-0 text-muted" aria-hidden="true" />}
      </div>
      <p className="mt-2 font-display text-[1.75rem] font-bold leading-none tracking-tight tabular-nums text-ink sm:text-[2rem]">{value}</p>
      {hint && <p className="mt-1.5 text-[0.8rem] text-muted">{tr(hint)}</p>}
    </div>
  );
}

const STRIP_COLS = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4' };

/** One ruled row of KPIs, like the header strip of an operations console. */
export function StatStrip({ items, className = '' }) {
  return (
    <dl className={`grid grid-cols-2 overflow-hidden rounded-card border border-line bg-surface ${STRIP_COLS[Math.min(items.length, 4)]} ${className}`}>
      {items.map((s, i) => (
        <div
          key={s.label}
          className={`min-w-0 px-4 py-3.5 sm:px-5 sm:py-4 ${i % 2 === 1 ? 'border-l border-line' : ''} ${i >= 2 ? 'border-t border-line sm:border-t-0' : ''} ${i > 0 ? 'sm:border-l' : ''}`}
        >
          <dt className="eyebrow truncate">{tr(s.label)}</dt>
          <dd className="mt-2 font-display text-[1.75rem] font-bold leading-none tracking-tight tabular-nums text-ink sm:text-[2rem]">{s.value}</dd>
          {s.hint && <dd className="mt-1.5 text-[0.8rem] text-muted">{tr(s.hint)}</dd>}
        </div>
      ))}
    </dl>
  );
}
