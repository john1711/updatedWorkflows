/** Table pagination page-size options. */
export const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50, 100];

/** Rows a paged table opens on. Must be one of PAGE_SIZE_OPTIONS, or the
 *  picker would open showing a size it cannot offer. */
export const DEFAULT_PAGE_SIZE = 10;

/** `worklists.js` MAX_BULK_RECORDS — a transition request is rejected above this. */
export const MAX_BULK_RECORDS = 500;

/*
 * The entities a workflow can anchor are NOT listed here. They are the
 * server's registry and are read from `GET /workflows/entities` through
 * `store/referenceStore.ts`, so the picker cannot drift from what
 * `POST /workflows` accepts.
 */

/** `worklist.worklist_type`. */
export const WORKLIST_TYPES = ['SYSTEM', 'CUSTOM'] as const;

/** `worklist_field.field_source` (HANDLER is emitted by CUSTOM worklists at runtime). */
export const FIELD_SOURCES = ['ENTITY_COLUMN', 'ENTITY_ATTRIBUTE'] as const;

/** `worklist_field.filter_type`. */
export const FILTER_TYPES = ['text', 'number', 'date'] as const;

/** `worklist_filter.operator`. */
export const FILTER_OPERATORS = ['EQ', 'NOT_EQ', 'IN', 'IS_NOT_EMPTY'] as const;

/** `worklist_filter.value_source`. LITERAL carries its value in `value_literal`. */
export const FILTER_VALUE_SOURCES = ['CURRENT_USER_NAME', 'CURRENT_USER_ID', 'CURRENT_USER_FULLNAME', 'LITERAL'] as const;

/** The one value source that is typed rather than resolved from the caller. */
export const LITERAL_VALUE_SOURCE = 'LITERAL';

/** The one operator that tests presence and therefore takes no value source. */
export const PRESENCE_OPERATOR = 'IS_NOT_EMPTY';
