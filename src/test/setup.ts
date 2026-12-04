import '@testing-library/jest-dom/vitest';

// jsdom has no matchMedia, which next-themes and the sidebar's useIsMobile read
// on mount.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

// jsdom implements no layout, so it has no scrollIntoView. Anything that moves
// the viewport to a card — the transition flow map jumping to an edge — calls
// it, and without this the call throws rather than being a no-op.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// Nor a ResizeObserver, which the floating-ui positioning behind Radix's
// popovers constructs the moment one opens. Without it the deploy-blockers
// popover throws instead of rendering.
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// jsdom implements no Pointer Capture API either, and Radix's Select asks the
// trigger whether it owns the gesture before opening. Unstubbed, clicking one
// throws instead of opening the list.
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}
