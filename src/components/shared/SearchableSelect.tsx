import * as React from 'react';
import { Popover as PopoverPrimitive } from 'radix-ui';
import { Check, ChevronDown } from 'lucide-react';

import { SearchInput } from '@/components/ui/search-input';
import { cn } from '@/lib/utils';

export interface SearchableSelectOption<T extends string | number> {
  value: T;
  label: string;
  /** Second line — an identifier or code, where labels alone repeat. */
  hint?: string;
}

interface SearchableSelectProps<T extends string | number> {
  value: T | null;
  options: Array<SearchableSelectOption<T>>;
  onChange: (value: T) => void;
  /** Names the control for screen readers and tests. */
  label: string;
  /** Trigger text when nothing is selected. */
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  /** Classes for the trigger, so a call site can size it to its surroundings. */
  className?: string;
}

/**
 * Single-select with a search box, for a list too long to scan in a plain
 * `Select` — a workflow may be assigned to dozens of studies.
 *
 * Built on Radix's Popover rather than Select: Select's typeahead only jumps to
 * a prefix match, which is no help to someone who knows a study by a fragment
 * of its identifier. The search matches the label, the hint and the value, so
 * any of the three finds the row.
 *
 * Selecting closes and returns focus to the trigger (Popover's own behaviour),
 * and the query resets on close so the next open is not pre-filtered by a
 * search the author has forgotten making.
 */
export function SearchableSelect<T extends string | number>({
  value,
  options,
  onChange,
  label,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  disabled = false,
  className,
}: SearchableSelectProps<T>) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  // Which row Enter would take. Index into `matches`, not `options`.
  const [active, setActive] = React.useState(0);
  const listId = React.useId();

  const selected = options.find((o) => o.value === value) ?? null;

  const matches = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      [o.label, o.hint ?? '', String(o.value)].some((text) => text.toLowerCase().includes(q)));
  }, [options, query]);

  // A filtered list is a different list: whatever was highlighted may be gone,
  // so the highlight goes back to the top rather than to a stale row.
  React.useEffect(() => { setActive(0); }, [query]);

  const choose = (option: SearchableSelectOption<T>) => {
    onChange(option.value);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (matches.length === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + matches.length) % matches.length);
      return;
    }
    if (e.key === 'Enter' && matches[active]) {
      e.preventDefault();
      choose(matches[active]);
    }
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverPrimitive.Trigger
        disabled={disabled}
        aria-label={label}
        className={cn(
          'inline-flex items-center justify-between gap-1 rounded-md border border-border bg-transparent px-2 text-xs',
          'transition-colors hover:bg-accent hover:text-accent-foreground',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          'disabled:pointer-events-none disabled:opacity-50',
          className,
        )}
      >
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          className="z-50 w-64 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-md outline-none"
        >
          <SearchInput
            value={query}
            onValueChange={setQuery}
            onKeyDown={onKeyDown}
            placeholder={searchPlaceholder}
            aria-label={`Search ${label.toLowerCase()}`}
            aria-controls={listId}
            className="h-8"
          />

          {matches.length === 0 ? (
            <p className="type-caption px-2 py-3 text-center text-muted-foreground">
              No match for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <div
              id={listId}
              role="listbox"
              aria-label={label}
              className="table-scroll mt-1.5 max-h-56 overflow-y-auto"
            >
              {matches.map((option, i) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={String(option.value)}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => choose(option)}
                    // Follows the pointer so the keyboard and the mouse cannot
                    // disagree about which row Enter would take.
                    onMouseEnter={() => setActive(i)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                      i === active && 'bg-accent text-accent-foreground',
                    )}
                  >
                    <Check className={cn('size-3.5 shrink-0', !isSelected && 'opacity-0')} aria-hidden />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{option.label}</span>
                      {option.hint ? (
                        <span className="truncate text-[11px] text-muted-foreground">{option.hint}</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
