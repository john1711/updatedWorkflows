import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * One on/off setting of a worklist field (shown, filterable, sortable), as a
 * small icon button rather than a switch: a table of nine rows times three
 * switches read as a wall of pills, while an icon says which setting it is
 * and is tinted only when it is on.
 *
 * `role="checkbox"` + `aria-checked`, so assistive tech and tests read it as
 * the on/off control it is.
 */
export function FieldFlag({
  checked,
  onCheckedChange,
  icon: Icon,
  offIcon: OffIcon,
  label,
  title,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  icon: LucideIcon;
  /** Shown when off; defaults to the same icon, greyed. */
  offIcon?: LucideIcon;
  /** Accessible name, e.g. "Allow sorting on file_path". */
  label: string;
  /** Hover text; says what the current state means. */
  title?: string;
  disabled?: boolean;
}) {
  const Shown = !checked && OffIcon ? OffIcon : Icon;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'inline-flex h-7 w-7 items-center justify-center rounded-md border align-middle transition-colors duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
        'disabled:cursor-not-allowed disabled:opacity-40',
        checked
          ? 'border-primary/30 bg-primary/10 text-primary hover:bg-primary/15'
          : 'border-transparent text-muted-foreground/60 hover:border-border hover:bg-muted hover:text-muted-foreground',
      )}
    >
      <Shown className="h-3.5 w-3.5" strokeWidth={checked ? 2.25 : 1.75} />
    </button>
  );
}
