/**
 * Section wrapper. It used to fade sections in on scroll, which left blank gaps whenever
 * IntersectionObserver did not fire (fast scrolls, print, full-page captures, some crawlers).
 * Content now renders immediately; the prop surface is kept so call sites stay unchanged.
 */
export function Reveal({ children, className = '', as: Tag = 'div' }) {
  return <Tag className={className}>{children}</Tag>;
}
