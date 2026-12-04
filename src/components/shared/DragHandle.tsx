import { GripVertical } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * The grip that reorders a row. Spread the `useDragList` handle props onto it.
 *
 * It is a real control, not decoration: the same grip that drags also takes
 * Arrow Up/Down from the keyboard, which is what lets the rows drop the pair of
 * arrow buttons they used to carry alongside it. So it is focusable and
 * announced, and it stays visible once focused rather than fading with the row.
 */
export function DragHandle({
  className,
  label,
  ...props
}: React.ComponentPropsWithoutRef<'span'> & { label?: string }) {
  return (
    <span
      {...props}
      title={`${label ?? 'Reorder'} — drag, or focus and press the up and down arrows`}
      aria-label={label ?? 'Reorder'}
      className={cn(
        'flex cursor-grab items-center justify-center rounded text-muted-foreground outline-none',
        'opacity-0 transition-opacity hover:text-foreground active:cursor-grabbing',
        'group-hover/row:opacity-100 group-hover/worklist:opacity-100 group-hover/column:opacity-100',
        // A control the keyboard can reach must be visible once it is reached.
        'focus-visible:opacity-100 focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <GripVertical className="h-3.5 w-3.5" />
    </span>
  );
}
