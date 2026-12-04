import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// Variant colors mirror the ims-prototype badge (semantic tokens, not raw chart colors).
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/80',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        destructive: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
        outline: 'border-border text-foreground',
        success: 'bg-success/10 text-success dark:bg-success/20',
        warning: 'bg-warning/15 text-warning-700 dark:bg-warning/20 dark:text-warning',
        info: 'bg-info/10 text-info dark:bg-info/20',
        gold: 'bg-gold/15 text-gold-700 dark:bg-gold/20 dark:text-gold',
      },
    },
    defaultVariants: { variant: 'default' },
  }
);

interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

/*
 * A span, not a div: badges sit inside running text (`EntityPill` in a
 * paragraph, status pills in table cells), and `<div>` inside `<p>` is invalid
 * — the browser closes the paragraph at the badge rather than nesting it, which
 * breaks the line. The base variant is already `inline-flex`, so the box
 * behaves identically.
 */
function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
