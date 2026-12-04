import * as React from 'react';

import type { CellValue } from './types';

/**
 * EAV values arrive as text; only booleans and blanks need special casing.
 *
 * Shared by the queue grid and the entry-candidate picker so both render a
 * value the same way — a column the study does not define is a dash carrying
 * the reason, not an empty cell.
 */
export function formatCell(value: CellValue | undefined, column?: { isAvailable: boolean }): React.ReactNode {
  if (column && !column.isAvailable) return <span title="Not defined for this study">—</span>;
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}
