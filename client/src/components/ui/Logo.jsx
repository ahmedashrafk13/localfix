import { Link } from 'react-router';

/** Square mark for favicons and compact spots: a yellow plate with a charcoal bracket. */
export function LogoMark({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <rect width="64" height="64" rx="6" fill="#f2b705" />
      <path d="M18 14 H30 V22 H26 V42 H38 V36 H46 V50 H18 Z" fill="#141414" />
    </svg>
  );
}

/** Wordmark: wide Archivo with a yellow rule under "Fix". */
export function Logo({ to = '/', className = '' }) {
  return (
    <Link to={to} className={`inline-flex items-center gap-2 rounded-sm ${className}`} aria-label="LocalFix home">
      <LogoMark size={26} />
      <span className="font-display text-[1.2rem] font-extrabold uppercase leading-none tracking-[-0.01em] text-ink [font-stretch:118%]">
        Local<span className="relative">Fix</span>
      </span>
    </Link>
  );
}
