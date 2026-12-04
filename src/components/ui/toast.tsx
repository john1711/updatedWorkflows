import * as React from 'react';
import * as ToastPrimitives from '@radix-ui/react-toast';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const ToastProvider = ToastPrimitives.Provider;
const ToastViewport = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Viewport
    ref={ref}
    className={cn('fixed top-0 z-[100] flex max-h-screen w-full flex-col-reverse gap-2 p-4 sm:bottom-0 sm:right-0 sm:top-auto sm:flex-col md:max-w-[440px]', className)}
    {...props}
  />
));
ToastViewport.displayName = ToastPrimitives.Viewport.displayName;

/**
 * Variants are tinted surfaces rather than solid fills, so a toast reads as the
 * same family as the inline banners that report the same outcomes. The left
 * rule carries the signal colour at full strength, which is what makes the
 * variant legible at a glance without shouting.
 */
const toastVariants = cva(
  'group pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-xl border border-l-4 p-4 pr-10 shadow-3 transition-all data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=move]:transition-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[swipe=end]:animate-out data-[state=closed]:fade-out-80 data-[state=closed]:slide-out-to-right-full data-[state=open]:slide-in-from-top-full data-[state=open]:sm:slide-in-from-bottom-full',
  {
    variants: {
      variant: {
        default: 'border-border border-l-primary bg-card text-card-foreground',
        destructive:
          'destructive border-destructive/30 border-l-destructive bg-error-50 text-error-700 dark:bg-destructive/15 dark:text-foreground',
        success:
          'border-success/30 border-l-success bg-success-50 text-success-700 dark:bg-success/15 dark:text-foreground',
        warning:
          'border-warning/30 border-l-warning bg-warning-50 text-warning-700 dark:bg-warning/15 dark:text-foreground',
        info: 'border-info/30 border-l-info bg-info-50 text-info-700 dark:bg-info/15 dark:text-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  }
);

const Toast = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Root> & VariantProps<typeof toastVariants>
>(({ className, variant, style, ...props }, ref) => (
  <ToastPrimitives.Root
    ref={ref}
    className={cn(toastVariants({ variant }), className)}
    style={{ userSelect: 'text', WebkitUserSelect: 'text', ...style }}
    {...props}
  />
));
Toast.displayName = ToastPrimitives.Root.displayName;

/** Variant glyph. Sized and tinted to sit on the message's first line. */
const ToastIcon = React.forwardRef<HTMLSpanElement, React.ComponentPropsWithoutRef<'span'>>(
  ({ className, ...props }, ref) => (
    <span
      ref={ref}
      aria-hidden
      className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center [&_svg]:size-5', className)}
      {...props}
    />
  )
);
ToastIcon.displayName = 'ToastIcon';

/**
 * Time left before the toast closes itself. It pauses whenever the pointer is
 * over the toast, which is also when Radix pauses its own timer — so the bar
 * never claims time the toast does not have.
 */
function ToastProgress({ duration }: { duration: number }) {
  return (
    <span
      aria-hidden
      className="absolute inset-x-0 bottom-0 h-0.5 origin-left motion-safe:animate-[toast-progress_linear_forwards] group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused]"
      style={{ backgroundColor: 'currentColor', opacity: 0.2, animationDuration: `${duration}ms` }}
    />
  );
}

const ToastAction = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Action>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Action>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Action
    ref={ref}
    className={cn('inline-flex h-7 shrink-0 items-center justify-center rounded-md border border-foreground/20 bg-transparent px-2.5 text-xs font-medium transition-colors hover:bg-foreground/10 focus:outline-none focus:ring-2 focus:ring-ring', className)}
    {...props}
  />
));
ToastAction.displayName = ToastPrimitives.Action.displayName;

const ToastClose = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Close>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Close>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Close
    ref={ref}
    className={cn('absolute right-2 top-2 rounded-md p-1 text-current opacity-50 transition-opacity hover:opacity-100 focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring', className)}
    toast-close=""
    {...props}
  >
    <X className="h-3.5 w-3.5" />
  </ToastPrimitives.Close>
));
ToastClose.displayName = ToastPrimitives.Close.displayName;

/**
 * Wraps the toast's text. Swallows pointer events so that dragging across the message
 * selects text instead of starting Radix's swipe-to-dismiss gesture; swiping the toast
 * by its padding/background still works.
 */
const ToastMessage = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<'div'>>(
  ({ className, onPointerDown, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('grid min-w-0 flex-1 gap-0.5 cursor-text', className)}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (!event.defaultPrevented) event.stopPropagation();
      }}
      {...props}
    />
  )
);
ToastMessage.displayName = 'ToastMessage';

const ToastTitle = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Title>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Title>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Title ref={ref} className={cn('text-sm font-semibold', className)} {...props} />
));
ToastTitle.displayName = ToastPrimitives.Title.displayName;

const ToastDescription = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Description ref={ref} className={cn('text-sm leading-snug opacity-90', className)} {...props} />
));
ToastDescription.displayName = ToastPrimitives.Description.displayName;

type ToastProps = React.ComponentPropsWithoutRef<typeof Toast>;
type ToastActionElement = React.ReactElement<typeof ToastAction>;

export {
  type ToastProps, type ToastActionElement,
  ToastProvider, ToastViewport, Toast, ToastTitle, ToastDescription, ToastClose, ToastAction,
  ToastMessage, ToastIcon, ToastProgress,
};
