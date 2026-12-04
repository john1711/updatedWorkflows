import * as React from 'react';

/**
 * Drag-to-reorder for a list whose order *is* data — `sequenceOrder` on
 * statuses, `displayOrder` on worklist columns, the worklist order itself.
 *
 * Only the handle is draggable, not the row: a draggable ancestor stops the
 * text inputs inside these rows from taking a selection in Chrome. The row is
 * the drop target, so the whole width of it accepts a drop.
 *
 * The handle is also the keyboard path: focus it and Arrow Up/Down move the
 * item. Dragging is never the only way to reorder, but it used to take a pair
 * of arrow buttons per row to say so, which is three controls in a cell that
 * only needed one.
 *
 * `count` is the list length, needed to know where the ends are.
 */
export function useDragList({
  onReorder,
  count = 0,
  disabled = false,
}: {
  onReorder: (from: number, to: number) => void;
  count?: number;
  disabled?: boolean;
}) {
  const [dragIndex, setDragIndex] = React.useState<number | null>(null);
  const [overIndex, setOverIndex] = React.useState<number | null>(null);

  const reset = () => {
    setDragIndex(null);
    setOverIndex(null);
  };

  /** Spread onto the row/card. Marks it as the drop target for its index. */
  const itemProps = (index: number) =>
    disabled
      ? {}
      : {
          'data-drag-item': index,
          onDragOver: (e: React.DragEvent) => {
            if (dragIndex === null) return;
            // Without this the drop is refused and the browser plays the
            // "snap back" animation instead.
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (overIndex !== index) setOverIndex(index);
          },
          onDragLeave: () => {
            if (overIndex === index) setOverIndex(null);
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            if (dragIndex !== null && dragIndex !== index) onReorder(dragIndex, index);
            reset();
          },
        };

  /**
   * Spread onto the grip: it starts a drag, and it is the keyboard path.
   *
   * Focus stays on the moving item because the handle is re-rendered at its new
   * index with the same key, so Arrow Down can be pressed repeatedly to walk an
   * item down the list.
   */
  const handleProps = (index: number) =>
    disabled
      ? {}
      : {
          draggable: true,
          tabIndex: 0,
          role: 'button' as const,
          'aria-keyshortcuts': 'ArrowUp ArrowDown',
          onDragStart: (e: React.DragEvent<HTMLElement>) => {
            setDragIndex(index);
            e.dataTransfer.effectAllowed = 'move';
            // Firefox refuses to start a drag without payload.
            e.dataTransfer.setData('text/plain', String(index));
            // Drag the whole row, not the few pixels of the grip.
            const row = e.currentTarget.closest('[data-drag-item]');
            if (row instanceof HTMLElement) e.dataTransfer.setDragImage(row, 12, 12);
          },
          onDragEnd: reset,
          onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
            const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : null;
            if (to === null || to < 0 || to >= count) return;
            // Otherwise the surrounding page scrolls under the moving row.
            e.preventDefault();
            onReorder(index, to);
          },
        };

  /** Classes for the row/card: what is moving, and where it would land. */
  const itemClassName = (index: number) => {
    if (dragIndex === null) return undefined;
    if (dragIndex === index) return 'opacity-40';
    if (overIndex !== index) return undefined;
    // The indicator sits on the edge the item would arrive at.
    return index > dragIndex
      ? 'shadow-drop-below'
      : 'shadow-drop-above';
  };

  return { dragging: dragIndex !== null, itemProps, handleProps, itemClassName };
}
