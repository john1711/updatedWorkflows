"use client"

import * as React from "react"
import { Link2, Maximize2, Minimize2, Plus, Save, Trash2 } from "lucide-react"

import type { Status, Transition } from "../vb-types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"

import { DEFAULT_VB_CONFIG, type VBConfig } from "../vb-config"
import { computeEdgeOffsets, computeLayout, midPoint, type LNode, type Pt } from "../vb-geometry"
import { renderCanvas, type CanvasHandlers, type CanvasState } from "../vb-canvas"

type StatusInput = { name: string; stage: string; isInitial: boolean; isFinal: boolean }
type TransInput = { from: number; to: number; name: string; requiresApproval: boolean }

// ---- deep merge so a partial `config` prop overrides only what it names ----
type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }
function isPlainObject(v: any): v is Record<string, any> {
  return v != null && typeof v === "object" && !Array.isArray(v)
}
function deepMerge<T>(base: T, override?: DeepPartial<T>): T {
  if (!override) return base
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) }
  for (const k of Object.keys(override) as (keyof T)[]) {
    const ov = (override as any)[k]
    if (ov === undefined) continue
    out[k] = isPlainObject(ov) && isPlainObject((base as any)[k]) ? deepMerge((base as any)[k], ov) : ov
  }
  return out
}

type Pop =
  | { kind: "add"; statusName: string; statusStage: string; isInitial: boolean; isFinal: boolean; anchor: Pt }
  | { kind: "node"; id: number; statusName: string; statusStage: string; isInitial: boolean; isFinal: boolean; anchor: Pt }
  | { kind: "edge"; id: number; t: Transition; transitionName: string; requiredApproval: boolean; anchor: Pt }

export function VisualBuilder({
  statuses,
  transitions,
  onAddStatus,
  onUpdateStatus,
  onDeleteStatus,
  onAddTransition,
  onUpdateTransition,
  onDeleteTransition,
  waypoints = {},
  onSetRoute,
  labelPos = {},
  onSetLabelPos,
  labelRot = {},
  onSetLabelRot,
  config,
  readOnly = false,
  showStage = true,
}: {
  statuses: Status[]
  transitions: Transition[]
  onAddStatus: (s: StatusInput) => void
  onUpdateStatus: (id: number, s: StatusInput) => void
  onDeleteStatus: (id: number) => void
  onAddTransition: (t: TransInput) => void
  onUpdateTransition: (id: number, t: TransInput) => void
  onDeleteTransition: (id: number) => void
  waypoints?: Record<number, Pt[]>
  onSetRoute?: (id: number, pts: Pt[] | null) => void
  labelPos?: Record<number, Pt>
  onSetLabelPos?: (id: number, pt: Pt | null) => void
  labelRot?: Record<number, number>
  onSetLabelRot?: (id: number, deg: number | null) => void
  /** Partial overrides for any dimension / colour / font. Omit for the exact default look. */
  config?: DeepPartial<VBConfig>
  /** v2: a Retired workflow is read-only — the canvas stays explorable, the edits go away. */
  readOnly?: boolean
  /** v2: the schema has no stage column, so the adapter derives the lanes and hides the field. */
  showStage?: boolean
}) {
  const cfg = React.useMemo(() => deepMerge(DEFAULT_VB_CONFIG, config), [config])
  const { NODE_H, VIEW_W, VIEW_H } = cfg.dims

  const [view, setView] = React.useState({ x: 0, y: 0, scale: 1 })
  const [zoomDraft, setZoomDraft] = React.useState<string | null>(null)
  const [popover, setPopover] = React.useState<Pop | null>(null)
  const [connectMode, setConnectMode] = React.useState(false)
  const [connectSource, setConnectSource] = React.useState<number | null>(null)
  const [hoveredNode, setHoveredNode] = React.useState<number | null>(null)
  const [hoveredEdge, setHoveredEdge] = React.useState<number | null>(null)
  const [hoveredLabel, setHoveredLabel] = React.useState<number | null>(null)
  const [selectedNode, setSelectedNode] = React.useState<number | null>(null)
  const [selectedEdge, setSelectedEdge] = React.useState<number | null>(null)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [toast, setToast] = React.useState("")

  const svgRef = React.useRef<SVGSVGElement | null>(null)
  const canvasRef = React.useRef<HTMLDivElement | null>(null)
  const panning = React.useRef(false)
  const didPan = React.useRef(false)
  const dragVertex = React.useRef<{ id: number; index: number } | null>(null)
  const dragLabel = React.useRef<{ id: number; mp: Pt } | null>(null)
  const dragLabelRot = React.useRef<{ id: number; cx: number; cy: number } | null>(null)
  const panStart = React.useRef({ x: 0, y: 0 })
  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const layout = React.useMemo(() => computeLayout(statuses, transitions, cfg), [statuses, transitions, cfg])
  const edgeOffsets = React.useMemo(() => computeEdgeOffsets(transitions, layout), [transitions, layout])

  // Suggestions for the stage field: the stages statuses actually name, not the
  // lanes they are drawn in — a derived lane is not a stage anyone chose.
  const stageListId = React.useId()
  const authoredStages = React.useMemo(
    () => [...new Set(statuses.map((s) => s.authoredStage.trim()).filter(Boolean))],
    [statuses],
  )

  function showToast(msg: string) {
    setToast(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(""), 3500)
  }

  // Use the SVG's real transform so screen↔user mapping stays exact regardless
  // of canvas aspect / letterboxing.
  function svgCoord(clientX: number, clientY: number): Pt {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return { x: 0, y: 0 }
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const o = pt.matrixTransform(ctm.inverse())
    return { x: o.x, y: o.y }
  }
  function screenCoord(ux: number, uy: number): Pt {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    const r = svg?.getBoundingClientRect()
    if (!svg || !ctm || !r) return { x: 0, y: 0 }
    const pt = svg.createSVGPoint()
    pt.x = ux
    pt.y = uy
    const s = pt.matrixTransform(ctm)
    return { x: s.x - r.left, y: s.y - r.top }
  }

  // wheel zoom (unchanged)
  React.useEffect(() => {
    const node = svgRef.current
    if (!node) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setView((v) => {
        const delta = -e.deltaY * 0.001
        const newScale = Math.min(Math.max(0.2, v.scale * (1 + delta)), 3)
        const r = node.getBoundingClientRect()
        const mx = e.clientX - r.left,
          my = e.clientY - r.top
        const svgX = mx / v.scale + v.x,
          svgY = my / v.scale + v.y
        return { x: svgX - mx / newScale, y: svgY - my / newScale, scale: newScale }
      })
    }
    node.addEventListener("wheel", onWheel, { passive: false })
    return () => node.removeEventListener("wheel", onWheel)
  }, [])

  function zoomBy(f: number) {
    setView((v) => ({ ...v, scale: Math.min(3, Math.max(0.2, v.scale * f)) }))
  }
  function fit() {
    const scale = Math.min(VIEW_W / layout.totalW, VIEW_H / layout.totalH, 1)
    setView({ x: 0, y: 0, scale })
  }
  function reset() {
    setView({ x: 0, y: 0, scale: 1 })
  }
  function applyZoom(raw: string) {
    const n = parseFloat(raw)
    if (!isNaN(n) && n > 0) setView((v) => ({ ...v, scale: Math.min(3, Math.max(0.2, n / 100)) }))
    setZoomDraft(null)
  }
  function toggleConnect() {
    setConnectMode((c) => !c)
    setConnectSource(null)
    setPopover(null)
  }
  function openAdd() {
    setPopover({ kind: "add", statusName: "", statusStage: "", isInitial: statuses.length === 0, isFinal: false, anchor: { x: 0, y: 60 } })
  }

  function onNodeClick(s: LNode, e: MouseEvent) {
    e.stopPropagation()
    if (connectMode) {
      if (connectSource === null) {
        setConnectSource(s.id)
        return
      }
      if (connectSource === s.id) {
        setConnectSource(null)
        return
      }
      const dup = transitions.some((t) => t.from === connectSource && t.to === s.id)
      if (dup) {
        showToast("That transition already exists.")
        setConnectSource(null)
        return
      }
      const fn = statuses.find((x) => x.id === connectSource)?.name || ""
      onAddTransition({ from: connectSource, to: s.id, name: `${fn} → ${s.name}`, requiresApproval: false })
      setConnectSource(null)
      return
    }
    setSelectedNode(s.id)
    setSelectedEdge(null)
    const sc = screenCoord(s.cx, s.cy + NODE_H / 2)
    setPopover({ kind: "node", id: s.id, statusName: s.name, statusStage: s.authoredStage, isInitial: s.isInitial, isFinal: s.isFinal, anchor: sc })
  }
  function onEdgeClick(t: Transition, fn: LNode, tn: LNode, e: MouseEvent) {
    e.stopPropagation()
    if (connectMode) return
    setSelectedEdge(t.id)
    setSelectedNode(null)
    const mp = midPoint(fn, tn, 0, 0, 0, undefined, cfg)
    setPopover({ kind: "edge", id: t.id, t, transitionName: t.name, requiredApproval: t.requiresApproval, anchor: screenCoord(mp.x, mp.y) })
  }

  // ---- D3 render bridge -----------------------------------------------------
  // React owns the <svg> (attributes + viewBox); D3 owns its contents. The
  // handlers are kept fresh in a ref so panning (a `view` change) does NOT
  // re-run the content render — only data / interaction state does.
  const handlers: CanvasHandlers = {
    onNodeEnter: (id) => setHoveredNode(id),
    onNodeLeave: () => setHoveredNode(null),
    onNodeClick,
    onEdgeEnter: (id) => setHoveredEdge(id),
    onEdgeLeave: (id) => setHoveredEdge((h) => (h === id ? null : h)),
    onEdgeClick,
    onLabelEnter: (id) => setHoveredLabel(id),
    onLabelLeave: (id) => setHoveredLabel((h) => (h === id ? null : h)),
    onGhostDown: (t, seg, x, y, ev) => {
      ev.stopPropagation()
      const route = waypoints[t.id]
      const wps = route && route.length ? route : undefined
      const base = wps ? [...wps] : []
      base.splice(seg, 0, { x, y })
      onSetRoute?.(t.id, base)
      dragVertex.current = { id: t.id, index: seg }
      setSelectedEdge(t.id)
      setSelectedNode(null)
    },
    onVertexDown: (t, index, ev) => {
      ev.stopPropagation()
      dragVertex.current = { id: t.id, index }
      setSelectedEdge(t.id)
      setSelectedNode(null)
    },
    onVertexDblClick: (t, index) => {
      const route = waypoints[t.id]
      const wps = route && route.length ? route : undefined
      if (!wps) return
      const next = wps.filter((_, k) => k !== index)
      onSetRoute?.(t.id, next.length ? next : null)
    },
    onLabelDown: (t, mp, ev) => {
      ev.stopPropagation()
      dragLabel.current = { id: t.id, mp }
      setSelectedEdge(t.id)
      setSelectedNode(null)
    },
    onLabelDblClick: (t) => onSetLabelPos?.(t.id, null),
    onRotateDown: (t, lp, ev) => {
      ev.stopPropagation()
      dragLabelRot.current = { id: t.id, cx: lp.x, cy: lp.y }
      setSelectedEdge(t.id)
      setSelectedNode(null)
    },
    onRotateDblClick: (t) => onSetLabelRot?.(t.id, null),
  }

  const renderRef = React.useRef<() => void>(() => {})
  renderRef.current = () => {
    const svg = svgRef.current
    if (!svg) return
    const state: CanvasState = {
      layout,
      transitions,
      edgeOffsets,
      waypoints,
      labelPos,
      labelRot,
      hoveredNode,
      hoveredEdge,
      hoveredLabel,
      selectedNode,
      selectedEdge,
      connectMode,
      connectSource,
      canRoute: !!onSetRoute,
      canMoveLabel: !!onSetLabelPos,
      canRotateLabel: !!onSetLabelRot,
    }
    renderCanvas(svg, state, handlers, cfg)
  }

  // Re-render SVG contents on data / interaction changes (NOT on pan/zoom).
  React.useLayoutEffect(() => {
    renderRef.current()
  }, [
    layout,
    transitions,
    edgeOffsets,
    waypoints,
    labelPos,
    labelRot,
    hoveredNode,
    hoveredEdge,
    hoveredLabel,
    selectedNode,
    selectedEdge,
    connectMode,
    connectSource,
    cfg,
  ])

  // ---- canvas-level pan + drag (unchanged) ----------------------------------
  function onCanvasMouseDown(e: React.MouseEvent) {
    if ((e.target as Element).closest("[data-node],[data-edge],[data-label]")) return
    panning.current = true
    didPan.current = false
    panStart.current = { x: e.clientX, y: e.clientY }
  }
  function onCanvasMouseMove(e: React.MouseEvent) {
    if (dragLabelRot.current) {
      const { id, cx, cy } = dragLabelRot.current
      const c = svgCoord(e.clientX, e.clientY)
      const deg = (Math.atan2(c.y - cy, c.x - cx) * 180) / Math.PI + 90
      onSetLabelRot?.(id, Math.round(deg))
      return
    }
    if (dragLabel.current) {
      const { id, mp } = dragLabel.current
      const c = svgCoord(e.clientX, e.clientY)
      onSetLabelPos?.(id, { x: c.x - mp.x, y: c.y - mp.y })
      return
    }
    if (dragVertex.current) {
      const { id, index } = dragVertex.current
      const cur = waypoints[id] ? [...waypoints[id]] : []
      if (index < cur.length) {
        cur[index] = svgCoord(e.clientX, e.clientY)
        onSetRoute?.(id, cur)
      }
      return
    }
    if (!panning.current) return
    const dx = (e.clientX - panStart.current.x) / view.scale
    const dy = (e.clientY - panStart.current.y) / view.scale
    if (Math.abs(e.clientX - panStart.current.x) + Math.abs(e.clientY - panStart.current.y) > 4) didPan.current = true
    setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }))
    panStart.current = { x: e.clientX, y: e.clientY }
  }
  function onCanvasMouseUp() {
    if (dragLabelRot.current) {
      dragLabelRot.current = null
      didPan.current = true
    }
    if (dragLabel.current) {
      dragLabel.current = null
      didPan.current = true
    }
    if (dragVertex.current) {
      dragVertex.current = null
      didPan.current = true
    }
    panning.current = false
  }
  function onCanvasClick() {
    if (didPan.current) {
      didPan.current = false
      return
    }
    setPopover(null)
    setSelectedNode(null)
    setSelectedEdge(null)
    if (connectMode) setConnectSource(null)
  }

  function savePopover() {
    if (!popover) return
    if (popover.kind === "add") {
      if (!popover.statusName.trim()) {
        showToast("Name is required")
        return
      }
      onAddStatus({ name: popover.statusName.trim(), stage: popover.statusStage.trim(), isInitial: popover.isInitial, isFinal: popover.isFinal })
    } else if (popover.kind === "node") {
      if (!popover.statusName.trim()) {
        showToast("Name is required")
        return
      }
      onUpdateStatus(popover.id, { name: popover.statusName.trim(), stage: popover.statusStage.trim(), isInitial: popover.isInitial, isFinal: popover.isFinal })
    } else {
      onUpdateTransition(popover.id, { from: popover.t.from, to: popover.t.to, name: popover.transitionName.trim() || popover.t.name, requiresApproval: popover.requiredApproval })
    }
    setPopover(null)
  }
  function deleteFromPopover() {
    if (!popover) return
    const pop = popover
    setPopover(null)
    if (pop.kind === "node") onDeleteStatus(pop.id)
    else if (pop.kind === "edge") onDeleteTransition(pop.t.id)
  }

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (popover) {
          setPopover(null)
          return
        }
        if (connectMode) {
          setConnectMode(false)
          setConnectSource(null)
          return
        }
        if (selectedNode !== null || selectedEdge !== null) {
          setSelectedNode(null)
          setSelectedEdge(null)
          return
        }
        if (fullscreen) {
          setFullscreen(false)
          return
        }
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !popover) {
        const tag = (e.target as Element)?.tagName?.toLowerCase()
        if (tag === "input" || tag === "textarea") return
        if (selectedNode !== null) {
          const s = statuses.find((x) => x.id === selectedNode)
          if (s) onDeleteStatus(s.id)
        } else if (selectedEdge !== null) {
          const t = transitions.find((x) => x.id === selectedEdge)
          if (t) onDeleteTransition(t.id)
        }
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [popover, connectMode, selectedNode, selectedEdge, statuses, transitions, fullscreen])

  // popover positioning (unchanged)
  const pop = popover
  const cw = canvasRef.current?.clientWidth ?? 0
  const ch = canvasRef.current?.clientHeight ?? 0
  const POP_W = 280,
    POP_H = 280,
    GAP = 12,
    PAD = 8
  const popPos = pop
    ? (() => {
        const ax = pop.anchor.x,
          ay = pop.anchor.y
        const left = cw ? Math.max(PAD, Math.min(ax - POP_W / 2, cw - POP_W - PAD)) : Math.max(PAD, ax - POP_W / 2)
        const fitsBelow = !ch || ay + GAP + POP_H + PAD <= ch
        const top = fitsBelow ? Math.max(PAD, ay + GAP) : Math.max(PAD, ay - GAP - POP_H)
        return { left, top }
      })()
    : { left: 0, top: 0 }

  return (
    <div
      className={cn(
        "relative flex flex-col overflow-hidden border",
        fullscreen ? "fixed inset-0 z-40 h-dvh rounded-none bg-background" : "h-[600px] rounded-xl bg-muted/20"
      )}
    >
      {/* Toolbar */}
      <div className={cn("flex items-center justify-between gap-2.5 border-b bg-card px-3.5 py-2.5", connectMode && "border-chart-4/40 bg-chart-4/10")}>
        <div className="flex items-center gap-2">
          {readOnly ? null : (
          <Button onClick={openAdd}>
            <Plus className="size-4 mr-1" /> Add Status
          </Button>
          )}
          {readOnly ? null : (
          <button
            onClick={toggleConnect}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium",
              connectMode ? "border-chart-4 bg-chart-4/10 text-chart-4" : "border-border bg-card hover:bg-muted/50"
            )}
          >
            <Link2 className="size-3.5 mr-1" /> Connect: {connectMode ? "ON" : "OFF"}
          </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => zoomBy(0.85)} aria-label="Zoom out" className="rounded-md border bg-card px-2 py-1 text-sm hover:bg-muted/50">
            −
          </button>
          <div className="inline-flex items-center rounded-md border bg-card pr-1 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Zoom percentage"
              value={zoomDraft ?? String(Math.round(view.scale * 100))}
              onChange={(e) => setZoomDraft(e.target.value.replace(/[^0-9]/g, ""))}
              onFocus={(e) => {
                setZoomDraft(String(Math.round(view.scale * 100)))
                e.target.select()
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  applyZoom(zoomDraft ?? "")
                  e.currentTarget.blur()
                } else if (e.key === "Escape") {
                  setZoomDraft(null)
                  e.currentTarget.blur()
                }
              }}
              onBlur={() => applyZoom(zoomDraft ?? "")}
              className="w-9 bg-transparent py-1 text-center text-xs text-foreground tabular-nums outline-none"
            />
            <span className="text-xs text-muted-foreground">%</span>
          </div>
          <button onClick={() => zoomBy(1.15)} aria-label="Zoom in" className="rounded-md border bg-card px-2 py-1 text-sm hover:bg-muted/50">
            +
          </button>
          <button onClick={fit} className="rounded-md border bg-card px-2.5 py-1 text-xs font-medium hover:bg-muted/50">
            Fit
          </button>
          <button onClick={reset} title="Reset zoom to 100%" className="rounded-md border bg-card px-2.5 py-1 text-xs font-medium hover:bg-muted/50">
            Reset
          </button>
          <button
            onClick={() => setFullscreen((f) => !f)}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            title={fullscreen ? "Exit full screen (Esc)" : "Full screen"}
            className="ml-0.5 inline-flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-xs font-medium hover:bg-muted/50"
          >
            {fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            {fullscreen ? "Exit" : "Full screen"}
          </button>
        </div>
      </div>

      {connectMode ? (
        <div className="border-b border-chart-4/40 bg-chart-4/10 px-3.5 py-1.5 text-xs text-chart-4">
          {connectSource === null ? (
            "Click a source status to start connecting…"
          ) : (
            <>
              Source: <b>{statuses.find((s) => s.id === connectSource)?.name}</b> — click a target status. Press Esc to cancel.
            </>
          )}
        </div>
      ) : null}

      {/* Canvas */}
      <div
        ref={canvasRef}
        className="relative flex-1 select-none overflow-hidden"
        style={{ cursor: connectMode ? "crosshair" : "grab" }}
        onMouseDown={onCanvasMouseDown}
        onMouseMove={onCanvasMouseMove}
        onMouseUp={onCanvasMouseUp}
        onMouseLeave={onCanvasMouseUp}
        onClick={onCanvasClick}
      >
        {/* React owns this <svg> element; D3 renders everything inside it. */}
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          viewBox={`${view.x} ${view.y} ${VIEW_W / view.scale} ${VIEW_H / view.scale}`}
          preserveAspectRatio="xMinYMin meet"
        />

        {/* Empty hints */}
        {statuses.length === 0 ? (
          <div className="absolute left-1/2 top-1/2 max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-card p-5 text-center shadow-sm">
            <div className="text-sm font-bold">
              Click <b>+ Add Status</b> to begin
            </div>
            <div className="mt-1.5 text-xs text-muted-foreground">Define the states an item can be in, then turn on Connect to draw transitions.</div>
            {readOnly ? null : (
            <div className="mt-3.5">
              <Button size="sm" onClick={openAdd}>
                <Plus className="size-4 mr-1" /> Add status
              </Button>
            </div>
            )}
          </div>
        ) : transitions.length === 0 && statuses.length === 1 ? (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-lg border bg-card px-3.5 py-2.5 text-xs text-muted-foreground shadow-sm">
            Add another status, then turn on <b>Connect</b> and click two statuses to link them.
          </div>
        ) : null}

        {/* Legend */}
        <div className="absolute bottom-3 right-3 flex gap-3 rounded-lg border bg-card px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground shadow-sm">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-chart-3" /> Initial
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-full border-2 border-primary" /> Final
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rotate-45 border-2 border-chart-4" /> Approval
          </span>
        </div>

        {/* Popover */}
        {pop ? (
          <div
            className="absolute z-40 w-70 rounded-xl border bg-card p-3.5 shadow-xl text-foreground"
            style={{ left: popPos.left, top: popPos.top }}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-primary">
              {pop.kind === "add" ? "New status" : pop.kind === "node" ? "Edit status" : "Edit transition"}
            </div>
            <div className="space-y-2">
              {pop.kind === "add" || pop.kind === "node" ? (
                <>
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">Name</span>
                    <Input value={pop.statusName} placeholder="e.g. In Review" className="h-9 bg-card" disabled={readOnly} onChange={(e) => setPopover({ ...pop, statusName: e.target.value })} />
                  </div>
                  {showStage ? (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">Stage (optional)</span>
                    <Input value={pop.statusStage} placeholder="e.g. Open / In Progress" className="h-9 bg-card" disabled={readOnly} list={stageListId} onChange={(e) => setPopover({ ...pop, statusStage: e.target.value })} />
                    <datalist id={stageListId}>
                      {authoredStages.map((st) => <option key={st} value={st} />)}
                    </datalist>
                  </div>
                  ) : null}
                  <div className="flex gap-4 pt-0.5">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={pop.isInitial} disabled={readOnly} onCheckedChange={(v) => setPopover({ ...pop, isInitial: v })} /> Initial
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={pop.isFinal} disabled={readOnly} onCheckedChange={(v) => setPopover({ ...pop, isFinal: v })} /> Final
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">Label</span>
                    <Input value={pop.transitionName} placeholder="Auto-generated if blank" className="h-9 bg-card" disabled={readOnly} onChange={(e) => setPopover({ ...pop, transitionName: e.target.value })} />
                  </div>
                  <label className="flex items-center gap-2 pt-0.5 text-sm">
                    <Switch checked={pop.requiredApproval} disabled={readOnly} onCheckedChange={(v) => setPopover({ ...pop, requiredApproval: v })} /> Requires approval
                  </label>
                </>
              )}
            </div>
            <div className="mt-3 flex items-center gap-1.5">
              {pop.kind !== "add" && !readOnly ? (
                <Button variant="destructive" onClick={deleteFromPopover}>
                  <Trash2 className="size-4 mr-1" /> Delete
                </Button>
              ) : null}
              <div className="flex-1" />
              <Button variant="outline" onClick={() => setPopover(null)}>
                {readOnly ? "Close" : "Cancel"}
              </Button>
              {readOnly ? null : (
              <Button onClick={savePopover}>
                <Save className="size-4 mr-1" /> Save
              </Button>
              )}
            </div>
          </div>
        ) : null}

        {toast ? (
          <div className="absolute bottom-14 left-1/2 -translate-x-1/2 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground shadow-lg">{toast}</div>
        ) : null}
      </div>
    </div>
  )
}