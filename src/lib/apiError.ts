import axios from 'axios';

/**
 * icorev5 shapes every failure through utils/error.js as
 *   { code: 'INDX011', description: <string | { msg, data }>, locked: boolean }
 * where `description` is an object whenever the thrower passed JSON. The
 * workflow module uses that to carry structured blockers, so the studio can
 * react to a specific `data.code` instead of parsing prose.
 *
 * See workflow_new_version/api/v2/utils/workflowErrors.js:
 *   001 -> 404, 004 -> 400, 007 -> 403, 011 -> 409.
 */

/** Structured blocker codes the workflow API can return. */
type ApiErrorCode =
  | 'VERSION_CONFLICT'
  | 'STATUS_IN_USE'
  | 'WORKLIST_IN_USE'
  | 'WORKFLOW_IN_USE'
  | 'ASSIGNMENT_CONFLICT'
  | 'ASSIGNMENT_IN_USE'
  | 'WORKFLOW_NAME_TAKEN'
  | 'WORKFLOW_RETIRED'
  | 'INVALID_STATE'
  | 'CONFIRMATION_REQUIRED'
  | 'ATTRIBUTE_TYPE_MISMATCH'
  | 'INVALID_DOCUMENT';

/** One entry of an INVALID_DOCUMENT report. */
interface DocumentError {
  path: string;
  message: string;
}

export interface ApiError {
  /** HTTP status, 0 when the request never reached the server. */
  status: number;
  /** `INDX011`, `INDX004`, … when the server supplied one. */
  indxCode: string | null;
  /** The structured blocker code, when `description` was JSON. */
  code: ApiErrorCode | null;
  /** Human-readable single line, always populated. */
  message: string;
  /** The `description.data` payload verbatim, for code-specific rendering. */
  data: Record<string, unknown> | null;
  /** Populated for INVALID_DOCUMENT; every problem found, not just the first. */
  errors: DocumentError[];
}

const GENERIC = 'Something went wrong. Please try again.';

function messageFor(code: ApiErrorCode | null, data: Record<string, unknown> | null, status: number): string {
  const d = (key: string) => (data && data[key] !== undefined && data[key] !== null ? String(data[key]) : '');
  switch (code) {
    case 'VERSION_CONFLICT':
      return `This workflow was changed by someone else (now at version ${d('currentVersion')}, you loaded ${d('sentVersion')}). Reload before saving.`;
    case 'STATUS_IN_USE':
      return `Status "${d('statusName')}" still holds records and cannot be removed.`;
    case 'WORKLIST_IN_USE':
      return `Worklist "${d('worklistName')}" still has records in its queue and cannot be removed.`;
    case 'WORKFLOW_IN_USE':
      return 'This workflow cannot be deleted while records still hold one of its statuses.';
    case 'ASSIGNMENT_CONFLICT':
      return 'Another workflow already claims this status attribute for that study and entity.';
    case 'ASSIGNMENT_IN_USE':
      return `This assignment has ${d('count')} record(s) holding a status, so it cannot be removed or moved to another status attribute.`;
    case 'WORKFLOW_NAME_TAKEN':
      return `A workflow named "${d('workflowName')}" already exists.`;
    case 'WORKFLOW_RETIRED':
      return d('message') || 'A retired workflow cannot be changed.';
    case 'INVALID_STATE':
      return d('message') || 'The workflow is not in a state that allows this action.';
    case 'CONFIRMATION_REQUIRED':
      return d('message') || 'This transition requires confirmation.';
    case 'ATTRIBUTE_TYPE_MISMATCH':
      return (
        d('message')
        || `Attribute "${d('attributeName')}" already exists platform-wide as ${d('existingDataType')}.`
      );
    case 'INVALID_DOCUMENT':
      return 'The workflow is not valid yet. Fix the listed problems and try again.';
    default:
      return status === 403
        ? 'Your role is not allowed to do that.'
        : status === 404
          ? 'That resource no longer exists.'
          : GENERIC;
  }
}

/** Normalises anything thrown by the API layer into an `ApiError`. */
export function toApiError(err: unknown): ApiError {
  if (!axios.isAxiosError(err)) {
    return { status: 0, indxCode: null, code: null, message: (err as Error)?.message || GENERIC, data: null, errors: [] };
  }
  const status = err.response?.status ?? 0;
  if (!err.response) {
    return { status: 0, indxCode: null, code: null, message: 'Cannot reach the API. Is the dev server running?', data: null, errors: [] };
  }

  const body = err.response.data as
    | { code?: string; description?: string | { msg?: string; data?: Record<string, unknown> }; errors?: unknown }
    | undefined;
  const indxCode = typeof body?.code === 'string' ? body.code : null;
  const description = body?.description;

  // Structured: description is { msg, data: { code, ... } }.
  if (description && typeof description === 'object') {
    const data = (description.data ?? null) as Record<string, unknown> | null;
    const code = (data && typeof data.code === 'string' ? (data.code as ApiErrorCode) : null);
    const errors = Array.isArray(data?.errors) ? (data!.errors as DocumentError[]) : [];
    return { status, indxCode, code, message: messageFor(code, data, status), data, errors };
  }

  // Unstructured: "Invalid Values :: changeReasonDetail is required". The part
  // after the last "::" is the thrower's own text, which is the useful half.
  if (typeof description === 'string') {
    const detail = description.includes('::') ? description.split('::').pop()!.trim() : description.trim();
    return { status, indxCode, code: null, message: detail || messageFor(null, null, status), data: null, errors: [] };
  }

  // express-openapi-validator rejections from the dev server.
  const validatorErrors = Array.isArray(body?.errors)
    ? (body!.errors as Array<{ path?: string; message?: string }>).map((e) => ({ path: e.path || '', message: e.message || '' }))
    : [];
  return {
    status,
    indxCode,
    code: null,
    message: validatorErrors.length ? 'The request was rejected as invalid.' : messageFor(null, null, status),
    data: null,
    errors: validatorErrors,
  };
}
