import { forwardRef, useEffect, useRef, useState } from 'react';
import { useDismiss } from '../../lib/hooks.js';
import { Input } from './Field.jsx';

/**
 * A text input with a suggestion list (WAI-ARIA combobox, list autocomplete). Arrow keys move
 * through the list, Enter picks the highlighted item (or calls onEnter when nothing is
 * highlighted), Escape closes it. The caller owns the text and the items; this only draws them.
 *
 * items: [{ key, ...anything }]   renderItem(item, active) -> node   onSelect(item)
 */
export const Combobox = forwardRef(function Combobox(
  { id, value, onChange, items = [], onSelect, onEnter, renderItem, heading, className = '', inputClassName = '', openOnFocus = false, ...inputProps },
  ref
) {
  const wrap = useRef(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = `${id}-list`;
  useDismiss(wrap, open, () => setOpen(false));

  // A new list means the old highlight no longer points at anything meaningful.
  useEffect(() => setActive(-1), [items]);

  const shown = open && items.length > 0;

  const pick = (item) => {
    setOpen(false);
    setActive(-1);
    onSelect?.(item);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(-1, i - 1));
    } else if (e.key === 'Enter') {
      if (shown && active >= 0 && items[active]) {
        e.preventDefault();
        pick(items[active]);
      } else if (onEnter) {
        e.preventDefault();
        setOpen(false);
        onEnter();
      }
    } else if (e.key === 'Escape' && shown) {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div ref={wrap} className={`relative ${className}`}>
      <Input
        ref={ref}
        id={id}
        value={value}
        autoComplete="off"
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => (openOnFocus || value) && setOpen(true)}
        onKeyDown={onKeyDown}
        className={inputClassName}
        {...inputProps}
      />
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={heading || 'Suggestions'}
          className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-80 overflow-y-auto rounded-md border border-line bg-surface p-1 shadow-lift"
        >
          {heading && (
            <li role="presentation" className="eyebrow px-3 pb-1 pt-2">
              {heading}
            </li>
          )}
          {items.map((item, i) => (
            <li
              key={item.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(item);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center gap-3 rounded px-3 py-2 text-sm ${i === active ? 'bg-surface-3 text-ink' : 'text-ink-2'}`}
            >
              {renderItem(item, i === active)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
