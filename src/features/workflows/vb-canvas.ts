// vb-canvas.ts
// D3 renderer for the Visual Builder canvas. React owns the <svg> element and its
// `viewBox` (so pan/zoom stays cheap and identical to the original); D3 owns
// everything *inside* the svg, built with keyed data-joins. Each drawn element
// gets the exact same attributes as the original JSX so the output is
// pixel-for-pixel identical. Interaction handlers are thin: they call back into
// the React component, which still holds all state and the drag/pan logic.

// @ts-ignore -- no @types/d3 installed
import * as d3 from "d3-selection"
import type { Transition } from "./vb-types"
import type { VBConfig } from "./vb-config"
import {
  boundaryPoint,
  edgeStyle,
  midPoint,
  pathFor,
  type EdgeOffset,
  type Layout,
  type LNode,
  type Pt,
} from "./vb-geometry"

export type CanvasState = {
  layout: Layout
  transitions: Transition[]
  edgeOffsets: Record<number, EdgeOffset>
  waypoints: Record<number, Pt[]>
  labelPos: Record<number, Pt>
  labelRot: Record<number, number>
  hoveredNode: number | null
  hoveredEdge: number | null
  hoveredLabel: number | null
  selectedNode: number | null
  selectedEdge: number | null
  connectMode: boolean
  connectSource: number | null
  // capability flags (mirror whether the matching callback prop was supplied)
  canRoute: boolean
  canMoveLabel: boolean
  canRotateLabel: boolean
}

export type CanvasHandlers = {
  onNodeEnter: (id: number) => void
  onNodeLeave: () => void
  onNodeClick: (node: LNode, ev: MouseEvent) => void
  onEdgeEnter: (id: number) => void
  onEdgeLeave: (id: number) => void
  onEdgeClick: (t: Transition, fn: LNode, tn: LNode, ev: MouseEvent) => void
  onLabelEnter: (id: number) => void
  onLabelLeave: (id: number) => void
  onGhostDown: (t: Transition, segIndex: number, x: number, y: number, ev: MouseEvent) => void
  onVertexDown: (t: Transition, index: number, ev: MouseEvent) => void
  onVertexDblClick: (t: Transition, index: number) => void
  onLabelDown: (t: Transition, mp: Pt, ev: MouseEvent) => void
  onLabelDblClick: (t: Transition) => void
  onRotateDown: (t: Transition, lp: Pt, ev: MouseEvent) => void
  onRotateDblClick: (t: Transition) => void
}

type Sel = d3.Selection<any, any, any, any>

// select-or-append a uniquely-classed direct child (idempotent across renders)
function child(g: Sel, cls: string, tag: string): Sel {
  let s: Sel = g.select(`${tag}.${cls}`)
  if (s.empty()) s = g.append(tag).attr("class", cls)
  return s
}
/** Word-wrap an SVG <text> into at most `maxLines` tspans of `maxW` px, vertically centred on `cy`. */
function wrapLabel(text: Sel, label: string, x: number, cy: number, maxW: number, maxLines = 3, lineH = 13) {
  text.text(null)
  text.selectAll("title").remove()
  if (!label) return
  const node = text.node() as SVGTextElement
  const probe = text.append("tspan")
  /*
   * Text metrics are only available once the node is laid out by a real SVG
   * engine. Where there is none — jsdom under test, a detached or display:none
   * subtree — `getComputedTextLength` is either missing outright or throws, so
   * it is probed rather than called, and the width falls back to the character
   * estimate below. Calling it bare took the whole canvas down with it.
   */
  const measure = (): number => {
    try {
      return typeof node.getComputedTextLength === "function" ? node.getComputedTextLength() : 0
    } catch {
      return 0
    }
  }
  const fits = (s: string) => {
    probe.text(s)
    const w = measure()
    return (w || s.length * 7) <= maxW // fall back to an estimate if not yet laid out
  }

  const lines: string[] = []
  let cur = ""
  for (const word of label.split(/\s+/).flatMap((w) => w.split(/(?<=-)/))) {
    const next = cur ? (cur.endsWith("-") ? cur + word : `${cur} ${word}`) : word
    if (!cur || fits(next)) cur = next
    else { lines.push(cur); cur = word }
  }
  if (cur) lines.push(cur)
  if (lines.length > maxLines) {
    lines.length = maxLines
    lines[maxLines - 1] += "…"
  }
  // Truncate any single line that is still too wide (e.g. one very long word).
  for (let i = 0; i < lines.length; i++) {
    if (fits(lines[i])) continue
    let s = lines[i].replace(/…$/, "")
    while (s.length > 1 && !fits(s + "…")) s = s.slice(0, -1)
    lines[i] = s + "…"
  }
  probe.remove()

  const y0 = cy - ((lines.length - 1) * lineH) / 2
  lines.forEach((ln, i) => text.append("tspan").attr("x", x).attr("y", y0 + i * lineH).text(ln))
  text.append("title").text(label)
}
function layer(svg: Sel, cls: string): Sel {
  let s: Sel = svg.select(`g.${cls}`)
  if (s.empty()) s = svg.append("g").attr("class", cls)
  return s
}

const LAYER_ORDER = ["vb-grid", "vb-lanes", "vb-leftpanel", "vb-lanelabels", "vb-divider", "vb-edges", "vb-nodes", "vb-labels"]

function ensureScaffold(svg: Sel, cfg: VBConfig) {
  // defs (pattern + arrowhead markers) — created once
  let defs: Sel = svg.select("defs")
  if (defs.empty()) {
    defs = svg.append("defs")
    const cell = cfg.grid.cell
    const pat = defs
      .append("pattern")
      .attr("id", "vb-grid")
      .attr("width", cell)
      .attr("height", cell)
      .attr("patternUnits", "userSpaceOnUse")
    pat
      .append("path")
      .attr("d", `M ${cell} 0 L 0 0 0 ${cell}`)
      .attr("fill", "none")
      .attr("stroke", cfg.grid.stroke)
      .attr("stroke-width", 1)
    cfg.markerColors.forEach((c) => {
      const m = defs
        .append("marker")
        .attr("id", `vb-arr-${c}`)
        .attr("markerWidth", 6)
        .attr("markerHeight", 6)
        .attr("refX", 5)
        .attr("refY", 3)
        .attr("orient", "auto")
      m.append("path").attr("d", "M0,0 L6,3 L0,6 Z").attr("fill", `#${c}`)
    })
  }
  // layer groups in paint order
  LAYER_ORDER.forEach((name) => layer(svg, name))
}

export function renderCanvas(svgEl: SVGSVGElement, state: CanvasState, handlers: CanvasHandlers, cfg: VBConfig) {
  const svg = d3.select(svgEl)
  ensureScaffold(svg, cfg)

  const { ROW_HEIGHT, NODE_W, NODE_H, LEFT_PANEL_W, TOP_PAD } = cfg.dims
  const { layout, transitions } = state
  const { totalW, totalH } = layout
  const nodeById = new Map(layout.nodes.map((n) => [n.id, n] as const))

  // ---------------------------------------------------------------- grid rect
  layer(svg, "vb-grid")
    .selectAll("rect")
    .data([0])
    .join("rect")
    .attr("x", -2000)
    .attr("y", -2000)
    .attr("width", 6000)
    .attr("height", 6000)
    .attr("fill", "url(#vb-grid)")

  // ---------------------------------------------------------------- swimlanes
  layer(svg, "vb-lanes")
    .selectAll<SVGGElement, any>("g.lane")
    .data(layout.stages, (d: any) => d.id)
    .join((enter) => {
      const g = enter.append("g").attr("class", "lane")
      g.append("rect")
      g.append("line")
      return g
    })
    .each(function (this: SVGGElement, st: any) {
      const g = d3.select(this)
      g.select("rect")
        .attr("x", LEFT_PANEL_W)
        .attr("y", TOP_PAD + st.row * ROW_HEIGHT)
        .attr("width", totalW - LEFT_PANEL_W)
        .attr("height", ROW_HEIGHT)
        .attr("fill", st.bg)
        .attr("opacity", cfg.node.laneBgOpacity)
      g.select("line")
        .attr("x1", LEFT_PANEL_W)
        .attr("y1", TOP_PAD + st.row * ROW_HEIGHT + ROW_HEIGHT)
        .attr("x2", totalW)
        .attr("y2", TOP_PAD + st.row * ROW_HEIGHT + ROW_HEIGHT)
        .attr("stroke", cfg.laneDivider)
        .attr("stroke-width", 1)
    })

  // ---------------------------------------------------------- left panel cover
  layer(svg, "vb-leftpanel")
    .selectAll("rect")
    .data([0])
    .join("rect")
    .attr("x", 0)
    .attr("y", TOP_PAD)
    .attr("width", LEFT_PANEL_W)
    .attr("height", Math.max(totalH - TOP_PAD, 0))
    .attr("fill", cfg.leftPanelFill)

  // ---------------------------------------------------------------- lane labels
  layer(svg, "vb-lanelabels")
    .selectAll<SVGGElement, any>("g.lanelabel")
    .data(layout.stages, (d: any) => d.id)
    .join((enter) => enter.append("g").attr("class", "lanelabel"))
    .each(function (this: SVGGElement, st: any) {
      const g = d3.select(this)
      const cy = TOP_PAD + st.row * ROW_HEIGHT + ROW_HEIGHT / 2
      child(g, "ll-rect", "rect")
        .attr("x", 0)
        .attr("y", TOP_PAD + st.row * ROW_HEIGHT)
        .attr("width", LEFT_PANEL_W)
        .attr("height", ROW_HEIGHT)
        .attr("fill", cfg.leftPanelFill)
      child(g, "ll-line", "line")
        .attr("x1", 0)
        .attr("y1", TOP_PAD + st.row * ROW_HEIGHT + ROW_HEIGHT)
        .attr("x2", LEFT_PANEL_W)
        .attr("y2", TOP_PAD + st.row * ROW_HEIGHT + ROW_HEIGHT)
        .attr("stroke", cfg.laneDivider)
        .attr("stroke-width", 1)
      const show = st.name ? null : "none"
      child(g, "ll-circle", "circle")
        .attr("cx", 22)
        .attr("cy", cy)
        .attr("r", 10)
        .attr("fill", st.color)
        .attr("opacity", cfg.node.laneCircleOpacity)
        .style("display", () => show)
      child(g, "ll-initial", "text")
        .attr("x", 22)
        .attr("y", cy)
        .attr("font-size", 10)
        .attr("fill", st.color)
        .attr("font-weight", "bold")
        .attr("text-anchor", "middle")
        .attr("dominant-baseline", "middle")
        .style("display", () => show)
        .text(st.name ? st.name[0] : "")
      const nameText = child(g, "ll-name", "text")
        .attr("x", 40)
        .attr("y", cy)
        .attr("font-size", 11)
        .attr("font-weight", 700)
        .attr("fill", st.color)
        .attr("dominant-baseline", "middle")
        .style("display", () => show)
      wrapLabel(nameText, st.name || "", 40, cy, LEFT_PANEL_W - 40 - 8)
    })

  // ------------------------------------------------------------ strong divider
  layer(svg, "vb-divider")
    .selectAll("line")
    .data([0])
    .join("line")
    .attr("x1", LEFT_PANEL_W)
    .attr("y1", TOP_PAD)
    .attr("x2", LEFT_PANEL_W)
    .attr("y2", totalH)
    .attr("stroke", cfg.laneDivider)
    .attr("stroke-width", 2)

  // ------------------------------------------------------------------- edges
  type EData = {
    t: Transition
    fn: LNode
    tn: LNode
    d: string
    style: ReturnType<typeof edgeStyle>
    dim: boolean
    sel: boolean
    active: boolean
    mp: Pt
    showHandles: boolean
    segMids: { x: number; y: number; seg: number }[]
    wps?: Pt[]
  }
  const edgeData: EData[] = []
  for (const t of transitions) {
    const fn = nodeById.get(t.from)
    const tn = nodeById.get(t.to)
    if (!fn || !tn) continue
    const off = state.edgeOffsets[t.id] ?? { so: 0, to: 0, co: 0 }
    const route = state.waypoints[t.id]
    const wps = route && route.length ? route : undefined
    const style = edgeStyle(fn, tn, cfg)
    const d = pathFor(fn, tn, off.so, off.to, off.co, wps, cfg)
    const dim = state.hoveredNode !== null && state.hoveredNode !== t.from && state.hoveredNode !== t.to
    const sel = state.selectedEdge === t.id
    const active = state.hoveredEdge === t.id || sel
    const mp = midPoint(fn, tn, off.so, off.to, off.co, wps, cfg)
    const showHandles = state.canRoute && !state.connectMode && active
    let segMids: { x: number; y: number; seg: number }[] = []
    if (showHandles) {
      if (!wps) {
        segMids = [{ x: mp.x, y: mp.y, seg: 0 }]
      } else {
        const S = boundaryPoint(fn.cx, fn.cy, NODE_W / 2, NODE_H / 2, wps[0].x, wps[0].y)
        const T = boundaryPoint(tn.cx, tn.cy, NODE_W / 2, NODE_H / 2, wps[wps.length - 1].x, wps[wps.length - 1].y)
        const full = [S, ...wps, T]
        for (let i = 0; i < full.length - 1; i++)
          segMids.push({ x: (full[i].x + full[i + 1].x) / 2, y: (full[i].y + full[i + 1].y) / 2, seg: i })
      }
    }
    edgeData.push({ t, fn, tn, d, style, dim, sel, active, mp, showHandles, segMids, wps })
  }

  layer(svg, "vb-edges")
    .selectAll<SVGGElement, EData>("g.edge")
    .data(edgeData, (e: any) => e.t.id)
    .join((enter) => enter.append("g").attr("class", "edge"))
    .each(function (this: SVGGElement, e: EData) {
      const g = d3.select(this)
      g.attr("opacity", e.dim ? 0.2 : 1)
        .attr("data-edge", e.t.id)
        .style("transition", "opacity 0.2s")
        .on("mouseenter", () => handlers.onEdgeEnter(e.t.id))
        .on("mouseleave", () => handlers.onEdgeLeave(e.t.id))

      const strokeCol = e.sel ? cfg.edge.selected : e.style.color
      const markerCol = e.sel ? "1a56db" : e.style.color.replace("#", "")
      child(g, "e-main", "path")
        .attr("d", e.d)
        .attr("fill", "none")
        .attr("stroke", strokeCol)
        .attr("stroke-width", e.sel ? e.style.width + 1 : e.style.width)
        .attr("stroke-dasharray", e.style.dashed ? "6,4" : "none")
        .attr("marker-end", `url(#vb-arr-${markerCol})`)

      child(g, "e-hit", "path")
        .attr("d", e.d)
        .attr("fill", "none")
        .attr("stroke", "transparent")
        .attr("stroke-width", 18)
        .style("cursor", "pointer")
        .on("click", (event: MouseEvent) => handlers.onEdgeClick(e.t, e.fn, e.tn, event))

      // approval diamond
      const diamond = child(g, "e-approval", "rect")
      if (e.t.requiresApproval) {
        diamond
          .attr("x", e.mp.x - 7)
          .attr("y", e.mp.y - 7)
          .attr("width", 14)
          .attr("height", 14)
          .attr("fill", "#fff")
          .attr("stroke", cfg.approval.stroke)
          .attr("stroke-width", 2)
          .attr("transform", `rotate(45 ${e.mp.x} ${e.mp.y})`)
          .attr("pointer-events", "none")
          .style("display", null)
      } else {
        diamond.style("display", "none")
      }

      // ghost "add bend" handles
      child(g, "e-ghosts", "g")
        .selectAll<SVGCircleElement, any>("circle")
        .data(e.showHandles ? e.segMids : [], (g2: any) => g2.seg)
        .join("circle")
        .attr("cx", (g2: any) => g2.x)
        .attr("cy", (g2: any) => g2.y)
        .attr("r", 5)
        .attr("fill", "#fff")
        .attr("stroke", cfg.handles.ghost)
        .attr("stroke-width", 1.5)
        .attr("stroke-dasharray", "2,2")
        .attr("opacity", 0.75)
        .style("cursor", "copy")
        .on("mousedown", (event: MouseEvent, g2: any) => handlers.onGhostDown(e.t, g2.seg, g2.x, g2.y, event))

      // draggable vertex handles (only when a manual route exists)
      child(g, "e-verts", "g")
        .selectAll<SVGCircleElement, any>("circle")
        .data(e.showHandles && e.wps ? e.wps.map((v, j) => ({ v, j })) : [], (o: any) => o.j)
        .join("circle")
        .attr("cx", (o: any) => o.v.x)
        .attr("cy", (o: any) => o.v.y)
        .attr("r", 6)
        .attr("fill", "#fff")
        .attr("stroke", cfg.handles.vertex)
        .attr("stroke-width", 2)
        .style("cursor", "grab")
        .on("mousedown", (event: MouseEvent, o: any) => handlers.onVertexDown(e.t, o.j, event))
        .on("dblclick", (event: MouseEvent, o: any) => { event.stopPropagation(); handlers.onVertexDblClick(e.t, o.j) })
    })

  // ------------------------------------------------------------------- nodes
  layer(svg, "vb-nodes")
    .selectAll<SVGGElement, LNode>("g.node")
    .data(layout.nodes, (s: any) => s.id)
    .join((enter) => enter.append("g").attr("class", "node"))
    .each(function (this: SVGGElement, s: LNode) {
      const g = d3.select(this)
      const isHover = state.hoveredNode === s.id
      const isDim = state.hoveredNode !== null && !isHover
      const isSrc = state.connectMode && state.connectSource === s.id
      const isSel = state.selectedNode === s.id

      g.attr("data-node", s.id)
        .attr("opacity", isDim ? 0.35 : 1)
        .style("cursor", "pointer")
        .style("transition", "opacity 0.2s")
        .on("mouseenter", () => handlers.onNodeEnter(s.id))
        .on("mouseleave", () => handlers.onNodeLeave())
        .on("click", (event: MouseEvent) => handlers.onNodeClick(s, event))

      // connect-source dashed halo
      const halo = child(g, "n-src", "rect")
      if (isSrc) {
        halo
          .attr("x", s.cx - NODE_W / 2 - 2)
          .attr("y", s.cy - NODE_H / 2 - 2)
          .attr("width", NODE_W + 4)
          .attr("height", NODE_H + 4)
          .attr("rx", 8)
          .attr("fill", "none")
          .attr("stroke", cfg.node.srcHighlight)
          .attr("stroke-width", 1.5)
          .attr("stroke-dasharray", "4,3")
          .style("display", null)
      } else {
        halo.style("display", "none")
      }

      child(g, "n-rect", "rect")
        .attr("x", s.cx - NODE_W / 2)
        .attr("y", s.cy - NODE_H / 2)
        .attr("width", NODE_W)
        .attr("height", NODE_H)
        .attr("rx", cfg.node.rx)
        .attr("fill", cfg.node.fill)
        .attr("stroke", isSel ? cfg.node.selected : s.stageConfig.color)
        .attr("stroke-width", isHover || isSel ? cfg.node.hoverStroke : cfg.node.baseStroke)

      child(g, "n-name", "text")
        .attr("x", s.cx)
        .attr("y", s.cy - 3)
        .attr("font-size", cfg.node.nameFontSize)
        .attr("font-weight", 700)
        .attr("fill", cfg.node.nameColor)
        .attr("text-anchor", "middle")
        .attr("dominant-baseline", "middle")
        .text(s.name.length > 22 ? s.name.slice(0, 20) + "…" : s.name)

      const stageT = child(g, "n-stage", "text")
      if (s.stage) {
        stageT
          .attr("x", s.cx)
          .attr("y", s.cy + 5)
          .attr("font-size", cfg.node.stageFontSize)
          .attr("fill", cfg.node.stageColor)
          .attr("text-anchor", "middle")
          .attr("dominant-baseline", "middle")
          .style("font-family", "ui-monospace,monospace")
          .style("display", null)
          .text(s.stage)
      } else {
        stageT.style("display", "none")
      }

      const dot = child(g, "n-initial", "circle")
      if (s.isInitial) {
        dot
          .attr("cx", s.cx - NODE_W / 2 + 5)
          .attr("cy", s.cy - NODE_H / 2 + 5)
          .attr("r", 2.5)
          .attr("fill", cfg.node.initialDot)
          .style("display", null)
      } else {
        dot.style("display", "none")
      }

      const fin = child(g, "n-final", "g")
      if (s.isFinal) {
        fin.attr("transform", `translate(${s.cx + NODE_W / 2 - 9}, ${s.cy - NODE_H / 2 + 3})`).style("display", null)
        child(fin, "fmr-outer", "circle")
          .attr("cx", 3)
          .attr("cy", 3)
          .attr("r", 3)
          .attr("fill", "none")
          .attr("stroke", cfg.node.finalRing)
          .attr("stroke-width", 1.25)
        child(fin, "fmr-inner", "circle").attr("cx", 3).attr("cy", 3).attr("r", 1.25).attr("fill", cfg.node.finalRing)
      } else {
        fin.style("display", "none")
      }
    })

  // ---------------------------------------------------------- transition labels
  type LData = { t: Transition; lp: Pt; mp: Pt; rot: number; w: number; dimL: boolean; moved: boolean; activeLbl: boolean; movable: boolean }
  const labelData: LData[] = []
  for (const t of transitions) {
    if (!t.name) continue
    const fn = nodeById.get(t.from)
    const tn = nodeById.get(t.to)
    if (!fn || !tn) continue
    const off = state.edgeOffsets[t.id] ?? { so: 0, to: 0, co: 0 }
    const route = state.waypoints[t.id]
    const wps = route && route.length ? route : undefined
    const mp = midPoint(fn, tn, off.so, off.to, off.co, wps, cfg)
    const lblOff = state.labelPos[t.id]
    const lp = { x: mp.x + (lblOff?.x ?? 0), y: mp.y + (lblOff?.y ?? -14) }
    const dimL = state.hoveredNode !== null && state.hoveredNode !== t.from && state.hoveredNode !== t.to
    const moved = !!lblOff
    const rot = state.labelRot[t.id] ?? 0
    const w = t.name.length * cfg.label.widthPerChar + cfg.label.widthPad
    const movable = state.canMoveLabel && !state.connectMode
    const activeLbl = state.hoveredLabel === t.id || state.selectedEdge === t.id
    labelData.push({ t, lp, mp, rot, w, dimL, moved, activeLbl, movable })
  }

  layer(svg, "vb-labels")
    .selectAll<SVGGElement, LData>("g.tlabel")
    .data(labelData, (l: any) => l.t.id)
    .join((enter) => enter.append("g").attr("class", "tlabel"))
    .each(function (this: SVGGElement, l: LData) {
      const g = d3.select(this)
      const half = cfg.label.height / 2
      g.attr("opacity", l.dimL ? 0.25 : 1)
        .attr("transform", l.rot ? `rotate(${l.rot} ${l.lp.x} ${l.lp.y})` : null)
        .style("cursor", l.movable ? "move" : "default")
        .style("transition", "opacity 0.2s")
        .on("mouseenter", () => handlers.onLabelEnter(l.t.id))
        .on("mouseleave", () => handlers.onLabelLeave(l.t.id))
      if (l.movable) {
        g.on("mousedown", (event: MouseEvent) => handlers.onLabelDown(l.t, l.mp, event))
        g.on("dblclick", (event: MouseEvent) => { event.stopPropagation(); handlers.onLabelDblClick(l.t) })
      } else {
        g.on("mousedown", null)
        g.on("dblclick", null)
      }

      const activeStroke = state.selectedEdge === l.t.id || l.moved || l.rot
      child(g, "l-rect", "rect")
        .attr("x", l.lp.x - l.w / 2)
        .attr("y", l.lp.y - half)
        .attr("width", l.w)
        .attr("height", cfg.label.height)
        .attr("rx", cfg.label.rx)
        .attr("fill", cfg.label.fill)
        .attr("stroke", activeStroke ? cfg.label.strokeActive : cfg.label.stroke)
        .attr("stroke-width", 0.9)
        .attr("opacity", 0.97)

      child(g, "l-text", "text")
        .attr("x", l.lp.x)
        .attr("y", l.lp.y + 0.5)
        .attr("font-size", cfg.label.fontSize)
        .attr("fill", cfg.label.textColor)
        .attr("text-anchor", "middle")
        .attr("dominant-baseline", "middle")
        .style("user-select", "none")
        .text(l.t.name)

      // rotation grip
      const grip = child(g, "l-grip", "g")
      if (state.canRotateLabel && l.activeLbl && !state.connectMode) {
        grip.style("display", null)
        child(grip, "g-line", "line")
          .attr("x1", l.lp.x)
          .attr("y1", l.lp.y - half)
          .attr("x2", l.lp.x)
          .attr("y2", l.lp.y - 13)
          .attr("stroke", cfg.handles.vertex)
          .attr("stroke-width", 0.75)
          .attr("pointer-events", "none")
        child(grip, "g-dot", "circle")
          .attr("cx", l.lp.x)
          .attr("cy", l.lp.y - 15)
          .attr("r", 3)
          .attr("fill", "#fff")
          .attr("stroke", cfg.handles.vertex)
          .attr("stroke-width", 1)
          .attr("pointer-events", "none")
        child(grip, "g-hit", "circle")
          .attr("cx", l.lp.x)
          .attr("cy", l.lp.y - 15)
          .attr("r", 9)
          .attr("fill", "transparent")
          .style("cursor", cfg.rotateCursor)
          .on("mousedown", (event: MouseEvent) => handlers.onRotateDown(l.t, l.lp, event))
          .on("dblclick", (event: MouseEvent) => { event.stopPropagation(); handlers.onRotateDblClick(l.t) })
      } else {
        grip.style("display", "none")
      }
    })
}
