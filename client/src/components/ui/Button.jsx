import { CircleNotchIcon } from '@phosphor-icons/react';
import { forwardRef } from 'react';
import { Link } from 'react-router';
import { tr } from '../../lib/i18n.jsx';

const base =
  'group relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-semibold tracking-[-0.005em] transition-[background-color,color,border-color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-50';

/*
  primary   charcoal, the default action
  accent    safety yellow, reserved for the single most important action on a screen
  secondary hairline outline
*/
const variants = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  accent: 'bg-accent text-on-accent shadow-[inset_0_-2px_0_rgb(0_0_0/0.12)] hover:bg-accent-hover',
  secondary: 'border border-line-strong bg-surface text-ink hover:border-ink/40 hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-surface-3 hover:text-ink',
  soft: 'bg-surface-3 text-ink hover:bg-line',
  danger: 'bg-danger text-white hover:opacity-90 dark:text-zinc-950',
  'danger-ghost': 'text-danger hover:bg-danger-soft',
  success: 'bg-success text-white hover:opacity-90 dark:text-zinc-950',
};

const sizes = {
  sm: 'min-h-8 px-3 text-[0.82rem]',
  md: 'min-h-10 px-4 text-[0.9rem]',
  lg: 'min-h-12 px-5 text-[0.95rem]',
};

function Trailing({ icon: Icon }) {
  return (
    <Icon
      size={16}
      weight="bold"
      aria-hidden="true"
      className="-mr-0.5 transition-transform duration-200 group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
    />
  );
}

function classes({ variant = 'primary', size = 'md', block, className = '' }) {
  return `${base} ${variants[variant] || variants.primary} ${sizes[size]} ${block ? 'w-full' : ''} ${className}`;
}

export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', block, loading, icon: Icon, trailingIcon, children, className, type = 'button', disabled, ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={classes({ variant, size, block, className })}
      {...props}
    >
      {loading ? <CircleNotchIcon size={17} className="animate-spin" aria-hidden="true" /> : Icon ? <Icon size={17} weight="bold" aria-hidden="true" /> : null}
      {tr(children)}
      {trailingIcon && !loading && <Trailing icon={trailingIcon} />}
    </button>
  );
});

export function ButtonLink({ to, href, variant = 'primary', size = 'md', block, icon: Icon, trailingIcon, children, className, ...props }) {
  const cls = classes({ variant, size, block, className });
  const inner = (
    <>
      {Icon && <Icon size={17} weight="bold" aria-hidden="true" />}
      {tr(children)}
      {trailingIcon && <Trailing icon={trailingIcon} />}
    </>
  );
  if (href) {
    return (
      <a href={href} className={cls} {...props}>
        {inner}
      </a>
    );
  }
  return (
    <Link to={to} className={cls} {...props}>
      {inner}
    </Link>
  );
}

export const IconButton = forwardRef(function IconButton({ label, icon: Icon, size = 20, className = '', badge, weight = 'regular', ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={tr(label)}
      title={tr(label)}
      className={`relative inline-flex size-10 items-center justify-center rounded-md text-ink-2 transition-colors duration-150 hover:bg-surface-3 hover:text-ink ${className}`}
      {...props}
    >
      <Icon size={size} weight={weight} aria-hidden="true" />
      {badge ? (
        <span className="absolute right-0.5 top-0.5 inline-flex min-w-[1.1rem] items-center justify-center rounded-[3px] bg-accent px-1 font-mono text-[0.65rem] font-bold leading-[1.1rem] text-on-accent">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </button>
  );
});
