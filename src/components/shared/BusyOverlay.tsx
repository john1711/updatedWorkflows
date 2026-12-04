interface BusyOverlayProps {
  /** Shown under the spinner so the user knows what is running. */
  label?: string;
}

/**
 * Full-screen blocker rendered while a mutation is in flight. It sits above
 * dialogs (which use z-50) so nothing else on the page can be triggered until
 * the request settles.
 */
export function BusyOverlay({ label = 'Working…' }: BusyOverlayProps) {
  return (
    <div
      role="alertdialog"
      aria-busy="true"
      aria-live="assertive"
      aria-label={label}
      className="fixed inset-0 z-[100] flex cursor-wait flex-col items-center justify-center gap-3 bg-background/60 supports-[backdrop-filter]:backdrop-blur-sm"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="h-7 w-7 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
    </div>
  );
}
