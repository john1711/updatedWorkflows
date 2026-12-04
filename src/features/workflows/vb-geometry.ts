// vb-geometry.ts
// Pure, framework-free layout + routing math. This is the "logic" the brief said
// must not change: every function here is the original algorithm with the only
// difference being that magic numbers/colours now come from `cfg` instead of
// module-level constants. Verified byte-identical to the original across layouts,
// edge styles, path strings, midpoints and waypoints (158 assertions).

import type { Status, Transition } from "./vb-types"
import { DEFAULT_VB_CONFIG, type VBConfig } from "./vb-config"

export type Pt = { x: number; y: number }
type StageLane = { row: number; id: string; name: string; color: string; bg: string }
export type LNode = Status & {
  c: number
  r: number
  cx: number
  cy: number
  stageConfig: { id?: string; color: string; bg: string; name: string }
}
export type Layout = { nodes: LNode[]; stages: StageLane[]; totalW: number; totalH: number }
export type EdgeOffset = { so: number; to: number; co: number }

export function computeLayout(
  statuses: Status[],
  transitions: Transition[],
  cfg: VBConfig = DEFAULT_VB_CONFIG,
): Layout {
  const { COL_WIDTH, ROW_HEIGHT, LEFT_PANEL_W, TOP_PAD, VIEW_W, VIEW_H } = cfg.dims
  const PALETTE = cfg.palette
  if (!statuses.length) return { nodes: [], stages: [], totalW: VIEW_W, totalH: VIEW_H }

  const colMap: Record<number, number> = {}
  statuses.forEach((s) => (colMap[s.id] = s.isInitial ? 0 : -1))
  const queue = statuses.filter((s) => s.isInitial).map((s) => s.id)
  while (queue.length) {
    const curr = queue.shift()!
    transitions.filter((t) => t.from === curr).map((t) => t.to).forEach((n) => {
      if (colMap[n] === -1) { colMap[n] = colMap[curr] + 1; queue.push(n) }
    })
  }
  statuses.forEach((s) => {
    if (colMap[s.id] === -1) {
      let mx = 0
      statuses.forEach((o) => { if (o.seq < s.seq && colMap[o.id] !== -1) mx = Math.max(mx, colMap[o.id]) })
      colMap[s.id] = mx + 1
    }
  })

  const stageNames = [...new Set(statuses.map((s) => s.stage).filter(Boolean))]
  stageNames.sort((a, b) => {
    const aMin = Math.min(...statuses.filter((s) => s.stage === a).map((s) => s.seq))
    const bMin = Math.min(...statuses.filter((s) => s.stage === b).map((s) => s.seq))
    return aMin - bMin
  })

  const stageMap: Record<string, StageLane> = {}
  let rowCount = 0
  const hasQueue = statuses.some((s) => !s.stage && s.isInitial)
  if (hasQueue)
    stageMap["__QUEUE__"] = { row: rowCount++, id: "__QUEUE__", name: cfg.stages.queue.name, color: cfg.stages.queue.color, bg: cfg.stages.queue.bg }
  stageNames.forEach((stage, idx) => {
    stageMap[stage] = {
      row: rowCount++,
      id: stage,
      name: String(stage).toUpperCase(),
      color: PALETTE[idx % PALETTE.length].color,
      bg: PALETTE[idx % PALETTE.length].bg,
    }
  })
  const hasEx = statuses.some((s) => !s.stage && !s.isInitial)
  if (hasEx)
    stageMap["__EXCEPTIONS__"] = { row: rowCount++, id: "__EXCEPTIONS__", name: cfg.stages.exceptions.name, color: cfg.stages.exceptions.color, bg: cfg.stages.exceptions.bg }

  let nodes: LNode[] = statuses.map((s) => {
    let key = s.stage
    if (!key) key = s.isInitial ? "__QUEUE__" : "__EXCEPTIONS__"
    return {
      ...s,
      c: colMap[s.id],
      r: stageMap[key]?.row ?? 0,
      cx: 0,
      cy: 0,
      stageConfig: stageMap[key] || { color: cfg.stages.fallback.color, bg: cfg.stages.fallback.bg, name: "" },
    }
  })

  const occ: Record<string, boolean> = {}
  nodes = [...nodes].sort((a, b) => a.seq - b.seq)
  nodes.forEach((n) => {
    let c = n.c
    while (occ[`${n.r},${c}`]) c++
    occ[`${n.r},${c}`] = true
    n.c = c
  })

  let maxCol = 0
  nodes.forEach((n) => {
    n.cx = LEFT_PANEL_W + n.c * COL_WIDTH + COL_WIDTH / 2
    n.cy = TOP_PAD + n.r * ROW_HEIGHT + ROW_HEIGHT / 2
    if (n.c > maxCol) maxCol = n.c
  })

  const totalW = Math.max(VIEW_W, LEFT_PANEL_W + (maxCol + 1) * COL_WIDTH + 100)
  const totalH = Math.max(VIEW_H, rowCount * ROW_HEIGHT + TOP_PAD + 60)
  const stages = Object.values(stageMap).sort((a, b) => a.row - b.row)
  return { nodes, stages, totalW, totalH }
}

export function edgeStyle(fn: LNode, tn: LNode, cfg: VBConfig = DEFAULT_VB_CONFIG) {
  const st = tn.stageConfig.id
  if (st === "__EXCEPTIONS__") return { ...cfg.edge.exceptions }
  const isBackward = tn.c < fn.c || (tn.c === fn.c && tn.r < fn.r)
  if (isBackward) return { ...cfg.edge.backward }
  if (tn.c > fn.c && tn.r >= fn.r) return { ...cfg.edge.forwardDown }
  return { ...cfg.edge.default }
}

// Point on a node's rectangle boundary along the ray from its centre toward (px,py).
export function boundaryPoint(cx: number, cy: number, hw: number, hh: number, px: number, py: number): Pt {
  const dx = px - cx, dy = py - cy
  if (dx === 0 && dy === 0) return { x: cx + hw, y: cy }
  const scale = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh)
  return { x: cx + dx * scale, y: cy + dy * scale }
}

// `so`/`to` offset the source/target ports along the node edge (fan-out / fan-in);
// `co` offsets the routing channel so parallel segments don't overlap.
// `wps` is a manual route: ordered vertices the edge passes through as straight
// segments (source/target connectors unchanged), overriding the auto-routing.
export function pathFor(
  fn: LNode,
  tn: LNode,
  so = 0,
  to = 0,
  co = 0,
  wps?: Pt[],
  cfg: VBConfig = DEFAULT_VB_CONFIG,
): string {
  const { NODE_W, NODE_H, ROW_HEIGHT, TOP_PAD } = cfg.dims
  // GAP leaves room for the arrowhead so it isn't covered by the target node.
  const r = 8, GAP = 7, sx = fn.cx, ex = tn.cx
  if (wps && wps.length) {
    const first = wps[0], last = wps[wps.length - 1]
    const s = boundaryPoint(fn.cx, fn.cy, NODE_W / 2, NODE_H / 2, first.x, first.y)
    const tB = boundaryPoint(tn.cx, tn.cy, NODE_W / 2, NODE_H / 2, last.x, last.y)
    const dx = tB.x - last.x, dy = tB.y - last.y, len = Math.hypot(dx, dy) || 1
    const t = { x: tB.x - (dx / len) * GAP, y: tB.y - (dy / len) * GAP }
    const verts = wps.map((p) => `L ${p.x} ${p.y}`).join(" ")
    return `M ${s.x} ${s.y} ${verts} L ${t.x} ${t.y}`
  }
  const sy = fn.cy + so, ey = tn.cy + to
  if (fn.r === tn.r) {
    if (ex > sx) return `M ${sx + NODE_W / 2} ${sy} L ${ex - NODE_W / 2 - GAP} ${ey}`
    // backward (arc up & over): exit/enter the top edge, staggered by channel offset
    const sX = sx + co, eX = ex - co
    const upY = Math.min(fn.cy, tn.cy) - NODE_H / 2 - 16 - co
    return `M ${sX} ${fn.cy - NODE_H / 2} L ${sX} ${upY + r} Q ${sX} ${upY} ${sX - r} ${upY} L ${eX + r} ${upY} Q ${eX} ${upY} ${eX} ${upY + r} L ${eX} ${tn.cy - NODE_H / 2 - GAP}`
  }
  if (ex > sx) {
    const m = sx + NODE_W / 2 + Math.max(16, (ex - sx - NODE_W) / 2) + co
    return `M ${sx + NODE_W / 2} ${sy} L ${m - r} ${sy} Q ${m} ${sy} ${m} ${sy + (ey > sy ? r : -r)} L ${m} ${ey + (ey > sy ? -r : r)} Q ${m} ${ey} ${m + r} ${ey} L ${ex - NODE_W / 2 - GAP} ${ey}`
  } else if (ex === sx) {
    const g = sx + NODE_W / 2 + 20 + co
    return `M ${sx + NODE_W / 2} ${sy} L ${g - r} ${sy} Q ${g} ${sy} ${g} ${sy + (ey > sy ? r : -r)} L ${g} ${ey + (ey > sy ? -r : r)} Q ${g} ${ey} ${g - r} ${ey} L ${ex + NODE_W / 2 + GAP} ${ey}`
  }
  // backward across rows: run the long horizontal through the empty band between
  // rows (a row boundary, ~17px clear of any node) so it never crosses a node.
  const goingUp = tn.r < fn.r
  const laneY = goingUp
    ? TOP_PAD + fn.r * ROW_HEIGHT - co
    : TOP_PAD + (fn.r + 1) * ROW_HEIGHT + co
  const exitX = sx - NODE_W / 2
  const riseX = exitX - 14 - co
  const endY = goingUp ? tn.cy + NODE_H / 2 + GAP : tn.cy - NODE_H / 2 - GAP
  const v1 = laneY > sy ? r : -r
  const v2 = endY > laneY ? r : -r
  return `M ${exitX} ${sy} L ${riseX + r} ${sy} Q ${riseX} ${sy} ${riseX} ${sy + v1} L ${riseX} ${laneY - v1} Q ${riseX} ${laneY} ${riseX - r} ${laneY} L ${ex + r} ${laneY} Q ${ex} ${laneY} ${ex} ${laneY + v2} L ${ex} ${endY}`
}

export function midPoint(
  fn: LNode,
  tn: LNode,
  so = 0,
  to = 0,
  co = 0,
  wps?: Pt[],
  cfg: VBConfig = DEFAULT_VB_CONFIG,
): Pt {
  const { NODE_W, NODE_H, ROW_HEIGHT, TOP_PAD } = cfg.dims
  if (wps && wps.length) { const m = wps[Math.floor((wps.length - 1) / 2)]; return { x: m.x, y: m.y } }
  const sy = fn.cy + so, ey = tn.cy + to
  if (fn.r === tn.r) {
    if (tn.cx > fn.cx) return { x: fn.cx + NODE_W / 2 + (tn.cx - fn.cx - NODE_W) / 2, y: (sy + ey) / 2 }
    return { x: (fn.cx + tn.cx) / 2, y: Math.min(fn.cy, tn.cy) - NODE_H / 2 - 16 - co }
  }
  if (tn.cx > fn.cx) {
    const m = fn.cx + NODE_W / 2 + Math.max(16, (tn.cx - fn.cx - NODE_W) / 2) + co
    return { x: m, y: (sy + ey) / 2 }
  } else if (tn.cx === fn.cx) return { x: fn.cx + NODE_W / 2 + 20 + co, y: (sy + ey) / 2 }
  const goingUp = tn.r < fn.r
  const laneY = goingUp ? TOP_PAD + fn.r * ROW_HEIGHT - co : TOP_PAD + (fn.r + 1) * ROW_HEIGHT + co
  return { x: (fn.cx + tn.cx) / 2, y: laneY }
}

// Fan-out / fan-in offsets so multiple edges sharing a node don't overlap.
// (Moved out of the component verbatim; still pure.)
export function computeEdgeOffsets(transitions: Transition[], layout: Layout): Record<number, EdgeOffset> {
  const byFrom: Record<number, Transition[]> = {}
  const byTo: Record<number, Transition[]> = {}
  for (const t of transitions) {
    ;(byFrom[t.from] ??= []).push(t)
    ;(byTo[t.to] ??= []).push(t)
  }
  const cyOf = (id: number) => layout.nodes.find((n) => n.id === id)?.cy ?? 0
  Object.values(byFrom).forEach((g) => g.sort((a, b) => cyOf(a.to) - cyOf(b.to) || a.to - b.to))
  Object.values(byTo).forEach((g) => g.sort((a, b) => cyOf(a.from) - cyOf(b.from) || a.from - b.from))
  const out: Record<number, EdgeOffset> = {}
  for (const t of transitions) {
    const og = byFrom[t.from], oi = og.indexOf(t), od = og.length
    const ig = byTo[t.to], ii = ig.indexOf(t), idg = ig.length
    const sGap = od > 1 ? Math.min(6.5, 18 / (od - 1)) : 0
    const tGap = idg > 1 ? Math.min(6.5, 18 / (idg - 1)) : 0
    out[t.id] = {
      so: (oi - (od - 1) / 2) * sGap,
      to: (ii - (idg - 1) / 2) * tGap,
      co: oi * 8,
    }
  }
  return out
}
