// Presentational helper components used across the Workflow Studio screen.
// Pure/stateless — layout and copy only.
//
// Carried over from icorev5_react's workflow studio so this app wears the same
// UI. `NewWorkflowForm` is gone: v2 creates a workflow through the dialog in
// `workflow-dialogs.tsx`, because the anchor entity has to be chosen up front.
import * as React from "react"

export function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium text-foreground" title={value}>{value}</dd>
    </div>
  )
}

/**
 * `id` is the step's anchor: a problem reported against this card's contents
 * scrolls here. `scroll-mt` keeps the heading clear of anything sticky above.
 */
export function Card({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <div id={id} className="mb-4 scroll-mt-4 rounded-xl border bg-card p-5 border-border">
      {children}
    </div>
  )
}

export function KpiStrip({ items }: { items: { val: number; label: string }[] }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map((k) => (
        <div key={k.label} className="rounded-xl border bg-card px-4 py-3.5 border-border">
          <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">{k.val}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{k.label}</div>
        </div>
      ))}
    </div>
  )
}

export function StepHead({ step, title, sub }: { step: string; title: string; sub: React.ReactNode }) {
  return (
    <div className="mb-4">
      <span className="mb-1.5 inline-block rounded bg-accent px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary border border-primary/20">{step}</span>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
    </div>
  )
}

export function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground border border-border">{children}</code>
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col items-center gap-1.5 py-7 text-center text-sm text-muted-foreground">📋 <p>{children}</p></div>
}

