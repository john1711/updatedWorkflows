import * as React from 'react';

import type { Section } from './steps';

/**
 * Which section is open, and how anything on screen sends the author to
 * another one.
 *
 * Two separate problems, solved together because they are the same move. The
 * section was local state, so a refresh, a deep link or the back button all
 * dropped the author back on Overview; and a problem reported in one tab had
 * no way to point at the control in another. `goTo` switches the tab, waits
 * for it to render, scrolls its anchor into view and puts the cursor in it.
 *
 * The section can be driven from outside (the studio screen keeps it in the
 * query string) or held locally, so the pane still works unrouted — which is
 * how it is mounted in the tests.
 */

export interface NavTarget {
  section: Section;
  /** DOM id to scroll to. Ignored when nothing on screen carries it. */
  anchor?: string;
  /** Scrolled to instead when `anchor` is not rendered — typically the step's card. */
  fallbackAnchor?: string;
}

export interface SectionNav {
  section: Section;
  /** Plain tab switch: no scrolling, the author is already looking at the top. */
  setSection: (section: Section) => void;
  goTo: (target: NavTarget) => void;
}

interface Controlled {
  section: Section;
  onSectionChange: (section: Section) => void;
}

/** First thing inside the anchor worth putting a cursor in. */
function focusInside(el: HTMLElement): void {
  const candidate = el.querySelector<HTMLElement>(
    'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  if (candidate) {
    candidate.focus({ preventScroll: true });
    return;
  }
  // Nothing focusable (a read-only card, a list that is empty): move focus to
  // the card itself so a keyboard reader lands where the scroll did.
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

export function useSectionNav(controlled?: Controlled): SectionNav {
  const [local, setLocal] = React.useState<Section>('overview');
  const section = controlled?.section ?? local;
  const onSectionChange = controlled?.onSectionChange;

  const setSection = React.useCallback(
    (next: Section) => {
      if (onSectionChange) onSectionChange(next);
      else setLocal(next);
    },
    [onSectionChange],
  );

  /*
   * The token makes the same target requested twice two distinct states, so
   * pressing one "Fix" button repeatedly scrolls every time instead of once.
   */
  const token = React.useRef(0);
  const [pending, setPending] = React.useState<
    { anchor?: string; fallback?: string; token: number } | null
  >(null);

  const goTo = React.useCallback(
    (target: NavTarget) => {
      setSection(target.section);
      if (target.anchor || target.fallbackAnchor) {
        token.current += 1;
        setPending({ anchor: target.anchor, fallback: target.fallbackAnchor, token: token.current });
      }
    },
    [setSection],
  );

  React.useEffect(() => {
    if (!pending) return;
    // The target section mounts in this commit; a frame later it has a layout
    // position to scroll to. Reading it any sooner finds nothing.
    const frame = window.requestAnimationFrame(() => {
      const el =
        (pending.anchor ? window.document.getElementById(pending.anchor) : null) ??
        (pending.fallback ? window.document.getElementById(pending.fallback) : null);
      if (el) {
        // jsdom does not implement scrollIntoView, and a missing scroll is not
        // worth failing a render over.
        el.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        focusInside(el);
      }
      setPending(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pending, section]);

  return { section, setSection, goTo };
}
