import * as React from 'react';
import { Check, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { compareAlphaThenNumeric } from '@/lib/utils.helpers';

interface TokenPickerProps {
  /** Currently selected names, in the order the document should carry them. */
  value: string[];
  onChange: (value: string[]) => void;
  /** Known names to offer. Selecting one is the normal path. */
  options: string[];
  /**
   * Allow names that are not in `options`. Role names need this: the API
   * validates them against the live role table but exposes no endpoint to
   * list it, so an author may have to type one the app has not seen yet.
   */
  allowCustom?: boolean;
  placeholder?: string;
  disabled?: boolean;
  emptyHint?: string;
  id?: string;
}

/**
 * Multi-select over a set of names, which is how the workflow document
 * references statuses and roles everywhere. Selection order is preserved so
 * `displayOrder`-like intent is not silently re-sorted.
 */
export function TokenPicker({
  value, onChange, options, allowCustom = false,
  placeholder = 'Search…', disabled = false, emptyHint = 'None selected', id,
}: TokenPickerProps) {
  const [query, setQuery] = React.useState('');

  const selected = React.useMemo(() => new Set(value), [value]);
  const available = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return options
      .filter((o) => !selected.has(o))
      .filter((o) => !q || o.toLowerCase().includes(q))
      .sort(compareAlphaThenNumeric);
  }, [options, selected, query]);

  const trimmedQuery = query.trim();
  const canAddCustom =
    allowCustom && trimmedQuery.length > 0 && !selected.has(trimmedQuery) && !options.includes(trimmedQuery);

  const add = (name: string) => {
    if (!name || selected.has(name)) return;
    onChange([...value, name]);
    setQuery('');
  };

  const remove = (name: string) => onChange(value.filter((v) => v !== name));

  return (
    <div className="space-y-2">
      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium"
            >
              {name}
              {!options.includes(name) ? (
                <span title="Not in the known list" className="text-warning-700">?</span>
              ) : null}
              {!disabled ? (
                <button
                  type="button"
                  onClick={() => remove(name)}
                  className="rounded-full p-0.5 hover:bg-foreground/10"
                  aria-label={`Remove ${name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : (
        <p className="type-caption text-muted-foreground">{emptyHint}</p>
      )}

      {!disabled ? (
        <>
          <div className="flex gap-2">
            <Input
              id={id}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (available.length === 1) add(available[0]);
                else if (canAddCustom) add(trimmedQuery);
              }}
              placeholder={placeholder}
              className="h-8"
            />
            {canAddCustom ? (
              <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => add(trimmedQuery)}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add
              </Button>
            ) : null}
          </div>

          {available.length > 0 ? (
            <div className="table-scroll max-h-40 overflow-y-auto rounded-md border border-border">
              {available.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => add(name)}
                  className={cn(
                    'flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs',
                    'hover:bg-accent hover:text-accent-foreground',
                  )}
                >
                  <span>{name}</span>
                  <Check className="h-3 w-3 opacity-0" />
                </button>
              ))}
            </div>
          ) : trimmedQuery && !canAddCustom ? (
            <p className="type-caption text-muted-foreground">No match.</p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
