import { CheckCircle2, CircleAlert, Info, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import {
  Toast, ToastClose, ToastDescription, ToastIcon, ToastMessage, ToastProgress, ToastProvider,
  ToastTitle, ToastViewport,
} from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';

type Variant = 'default' | 'destructive' | 'success' | 'warning' | 'info';

/**
 * How long each kind of message stays up. An error has to survive being read,
 * copied and acted on, so it gets the longest run; a confirmation only has to
 * register, so it gets the shortest. Hovering a toast pauses its timer.
 */
const DURATION: Record<Variant, number> = {
  destructive: 15000,
  warning: 10000,
  info: 7000,
  success: 5000,
  default: 5000,
};

const ICON: Record<Variant, LucideIcon> = {
  destructive: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  success: CheckCircle2,
  default: Info,
};

export function Toaster() {
  const { toasts } = useToast();
  return (
    <ToastProvider>
      {toasts.map(({ id, title, description, action, ...props }) => {
        const variant = (props.variant ?? 'default') as Variant;
        const duration = DURATION[variant] ?? DURATION.default;
        const Icon = ICON[variant] ?? ICON.default;
        return (
          <Toast key={id} duration={duration} {...props}>
            <ToastIcon>
              <Icon />
            </ToastIcon>
            <ToastMessage>
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && <ToastDescription>{description}</ToastDescription>}
              {action ? <div className="mt-2 flex gap-2">{action}</div> : null}
            </ToastMessage>
            <ToastClose aria-label="Dismiss" />
            <ToastProgress duration={duration} />
          </Toast>
        );
      })}
      <ToastViewport />
    </ToastProvider>
  );
}
