/**
 * The graph shapes the visual builder works in.
 *
 * The builder came over from icorev5_react, where a status and a transition
 * were rows with surrogate ids. The v2 authoring document is name-keyed and
 * has no ids (see `types.ts`), so `vb-adapter.ts` projects a draft onto these
 * shapes — the id is the item's index in the draft — and maps every callback
 * back onto the draft. Keeping the builder on its own types is what lets
 * `vb-canvas.ts`, `vb-geometry.ts` and `visual-builder.tsx` stay line-for-line
 * comparable with the originals.
 */

export type Status = {
  id: number;
  name: string;
  seq: number;
  isInitial: boolean;
  isFinal: boolean;
  /**
   * Swimlane the node is drawn in: the status's authored stage, or — when it
   * names none — one the adapter derives from the flags, so the lanes still
   * read Entry / Active / Final.
   */
  stage: string;
  /**
   * The stage actually stored on the status, empty when it names none. The
   * editor binds to this rather than to `stage`: seeding the field with a
   * derived lane would turn "open this node and save" into "stamp Active onto
   * it for good".
   */
  authoredStage: string;
};

export type Transition = {
  id: number;
  from: number;
  to: number;
  name: string;
  requiresApproval: boolean;
};
