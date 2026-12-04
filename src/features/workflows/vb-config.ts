// vb-config.ts
// Single source of truth for every dimension, colour, font and marker used by
// the Visual Builder. The DEFAULT_VB_CONFIG values are byte-identical to the
// literals in the original component, so the default render is pixel-for-pixel
// the same. Override any subset via the `config` prop to re-skin/re-size.

type StageColor = { color: string; bg: string }
type EdgeStyleDef = { color: string; dashed: boolean; width: number }

export type VBConfig = {
  dims: {
    COL_WIDTH: number
    ROW_HEIGHT: number
    NODE_W: number
    NODE_H: number
    LEFT_PANEL_W: number
    TOP_PAD: number
    VIEW_W: number
    VIEW_H: number
  }
  /** Stage swimlane colours, cycled by stage order. */
  palette: StageColor[]
  /** Special/auto lanes + the fallback for an unmatched node. */
  stages: {
    queue: { color: string; bg: string; name: string }        // stage-less initial nodes  -> "INITIAL"
    exceptions: { color: string; bg: string; name: string }   // stage-less non-initial     -> "UNCLASSIFIED"
    fallback: StageColor
  }
  /** Edge colour rules (order = the branch order in edgeStyle). */
  edge: {
    exceptions: EdgeStyleDef   // target is an exception lane (red, dashed)
    backward: EdgeStyleDef     // goes left / up (purple)
    forwardDown: EdgeStyleDef  // forward & same-or-lower lane (green)
    default: EdgeStyleDef      // everything else (grey)
    selected: string           // stroke when an edge is selected
  }
  /** Colours that need arrowhead markers. MUST include every edge colour + `selected`. */
  markerColors: string[]
  grid: { stroke: string; cell: number }
  leftPanelFill: string
  laneDivider: string          // horizontal lane separators + strong vertical rule
  node: {
    fill: string
    nameColor: string
    stageColor: string
    initialDot: string
    finalRing: string
    selected: string
    nameFontSize: number
    stageFontSize: number
    rx: number
    baseStroke: number         // idle border width
    hoverStroke: number        // hover/selected border width
    srcHighlight: string       // dashed ring shown on the connect-mode source
    laneCircleOpacity: number  // opacity of the lane-label badge circle
    laneBgOpacity: number      // opacity of the swimlane background fill
  }
  label: {
    fill: string
    stroke: string
    strokeActive: string       // when moved / rotated / selected
    textColor: string
    fontSize: number
    rx: number
    widthPerChar: number       // w = name.length * widthPerChar + widthPad
    widthPad: number
    height: number
  }
  approval: { stroke: string }
  handles: { ghost: string; vertex: string }
  /** Custom rotate cursor (circular arrow with white halo). */
  rotateCursor: string
}

const _ROT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
  '<g stroke="#ffffff" stroke-width="4.5"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v5h-5"/></g>' +
  '<g stroke="#1a56db" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v5h-5"/></g></svg>'

const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(_ROT_SVG)}") 12 12, grab`

export const DEFAULT_VB_CONFIG: VBConfig = {
  dims: { COL_WIDTH: 200, ROW_HEIGHT: 90, NODE_W: 75, NODE_H: 28, LEFT_PANEL_W: 140, TOP_PAD: 28, VIEW_W: 800, VIEW_H: 600 },
  palette: [
    { color: "#10b981", bg: "#f0fdf4" },
    { color: "#f59e0b", bg: "#fffbeb" },
    { color: "#8b5cf6", bg: "#f5f3ff" },
    { color: "#06b6d4", bg: "#ecfeff" },
    { color: "#14b8a6", bg: "#f0fdfa" },
    { color: "#ec4899", bg: "#fdf2f8" },
  ],
  stages: {
    queue: { color: "#3b82f6", bg: "#f8fafc", name: "INITIAL" },
    exceptions: { color: "#ef4444", bg: "#fef2f2", name: "UNCLASSIFIED" },
    fallback: { color: "#94a3b8", bg: "#f1f5f9" },
  },
  edge: {
    exceptions: { color: "#ef4444", dashed: true, width: 2 },
    backward: { color: "#8b5cf6", dashed: false, width: 2 },
    forwardDown: { color: "#10b981", dashed: false, width: 2 },
    default: { color: "#94a3b8", dashed: false, width: 1.5 },
    selected: "#1a56db",
  },
  markerColors: ["10b981", "8b5cf6", "ef4444", "94a3b8", "1a56db"],
  grid: { stroke: "#e5e9f0", cell: 24 },
  leftPanelFill: "#ffffff",
  laneDivider: "#e5e9f0",
  node: {
    fill: "#ffffff",
    nameColor: "#111827",
    stageColor: "#6b7280",
    // The theme's --info and --success: initial blue and final green, as the
    // status pills and the transition cards' rails show them.
    initialDot: "#3456c9",
    finalRing: "#3eaf8a",
    selected: "#1a56db",
    nameFontSize: 6,
    stageFontSize: 5,
    rx: 6,
    baseStroke: 1.25,
    hoverStroke: 1.75,
    srcHighlight: "#1a56db",
    laneCircleOpacity: 0.18,
    laneBgOpacity: 0.35,
  },
  label: {
    fill: "#ffffff",
    stroke: "#e2e8f0",
    strokeActive: "#1a56db",
    textColor: "#475569",
    fontSize: 6.25,
    rx: 3,
    widthPerChar: 3.75,
    widthPad: 11,
    height: 11,
  },
  approval: { stroke: "#f59e0b" },
  handles: { ghost: "#94a3b8", vertex: "#1a56db" },
  rotateCursor: ROTATE_CURSOR,
}
