import * as React from 'react';
import { EyeOff, Filter, TriangleAlert } from 'lucide-react';

import { SearchableSelect } from '@/components/shared/SearchableSelect';
import { useAsync } from '@/hooks/use-async';
import { cn } from '@/lib/utils';

import { workflowApi } from '../api';
import { fieldLabel } from '../document';
import type { AvailableField, DocWorklistField, SampleRecord } from '../types';

/**
 * What the queue is drawn against. One field list serves every study, but what
 * it *renders* is per study: an undeclared attribute comes back blank, and the
 * header falls back to that study's own `study_attribute.display_name`. So the
 * preview names the study it is of.
 */
export interface QueuePreviewContext {
  /** Whose `sample-records` fill the rows. */
  workflowId: number;
  /**
   * Assigned studies it can be drawn against, in assignment order. `hint` is
   * the study's identifier where that is not already the label — people know a
   * study by either, so both are worth searching.
   */
  studies: Array<{ studyId: number; label: string; hint?: string }>;
  /** The one in force: the first assignment until the author picks another. */
  studyId: number | null;
  onStudyChange: (studyId: number) => void;
  /**
   * `available-fields` scoped to `studyId` — that study's labels, and by their
   * absence the attributes it does not declare. Undefined while it loads.
   */
  fields: AvailableField[] | undefined;
}

/**
 * What the queue will look like once saved: visible fields in authored order,
 * after the two the runtime always puts first. Hidden filter fields are named
 * underneath — they shape the queue without taking a column.
 *
 * Rows are the study's first records (`sample-records`), read with the draft's
 * field list so unsaved changes show at once. They are the *study's* records,
 * not the queue's — the draft's statuses and row filters are unsaved, so
 * nothing narrows them, and the caption says so. Before they load, blank bars
 * rather than invented values the author might believe.
 */
const PREVIEW_ROWS = 5;

/** A cell value as the preview shows it; null and empty read as a dash. */
function cellText(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

export function QueuePreview({
  fields,
  entityName,
  preview,
  ownStatusAttributes,
}: {
  fields: DocWorklistField[];
  entityName: string;
  preview: QueuePreviewContext;
  ownStatusAttributes: Set<string>;
}) {
  const visible = fields.filter((f) => f.isVisible);
  const hiddenFilters = fields.filter((f) => !f.isVisible && f.isFilter);

  const study = preview.studies.find((s) => s.studyId === preview.studyId) ?? null;
  const studyFields = React.useMemo(
    () => new Map((preview.fields ?? []).map((f) => [`${f.fieldSource}|${f.fieldName}`, f])),
    [preview.fields],
  );

  /*
   * Mirrors the runtime: `wf.display_name || sa.display_name || field_name`.
   * The study label is skipped for a status attribute — the picker annotates
   * that one "(status)", which is an authoring note, never a column heading.
   */
  const header = (field: DocWorklistField) => {
    const own = field.fieldSource === 'ENTITY_ATTRIBUTE' && ownStatusAttributes.has(field.fieldName);
    const label = own ? null : studyFields.get(`${field.fieldSource}|${field.fieldName}`)?.displayName;
    return field.displayName?.trim() || label?.trim() || field.fieldName;
  };

  /*
   * Absent from the study-scoped `available-fields` means that study never
   * declared it, so the runtime blanks the cell. Only asserted once the list is
   * in — saying it mid-request would flag every attribute in turn.
   */
  const undeclared = (field: DocWorklistField) =>
    preview.fields !== undefined &&
    study !== null &&
    field.fieldSource === 'ENTITY_ATTRIBUTE' &&
    !studyFields.has(`${field.fieldSource}|${field.fieldName}`);

  /*
   * What to read, as a stable key: sorted, so reordering fields reuses loaded
   * rows. A column is only asked for once the study's field list names it —
   * the endpoint refuses one outside the entity whitelist, blanking the preview.
   */
  const columns = visible
    .filter((f) => f.fieldSource === 'ENTITY_COLUMN' && studyFields.has(`ENTITY_COLUMN|${f.fieldName}`))
    .map((f) => f.fieldName)
    .sort();
  const attributes = visible
    .filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE')
    .map((f) => f.fieldName)
    .sort();
  const sampleKey = `${columns.join(',')}|${attributes.join(',')}`;
  const sample = useAsync(
    () => workflowApi.sampleRecords(preview.workflowId, { studyId: study!.studyId, columns, attributes }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview.workflowId, study?.studyId, sampleKey],
    { enabled: study !== null && preview.fields !== undefined },
  );
  // The last answer stays up while a field toggle reloads, so the rows do not
  // flash back to bars — but never another study's rows.
  const records = study !== null && !sample.error && sample.data?.studyId === study.studyId
    ? sample.data.data
    : undefined;

  const valueOf = (record: SampleRecord, field: DocWorklistField) =>
    cellText(field.fieldSource === 'ENTITY_COLUMN' ? record.columns[field.fieldName] : record.attributes[field.fieldName]);

  return (
    <section aria-label="Queue preview" className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <p className="type-overline text-muted-foreground">
          Queue preview · {entityName}
        </p>
        {study ? (
          <>
            <span className="type-overline text-muted-foreground">· as in</span>
            {preview.studies.length > 1 ? (
              <SearchableSelect
                value={study.studyId}
                options={preview.studies.map((s) => ({ value: s.studyId, label: s.label, hint: s.hint }))}
                onChange={preview.onStudyChange}
                label="Study the preview is drawn against"
                searchPlaceholder="Search studies…"
                className="h-6 max-w-56 border-dashed"
              />
            ) : (
              <span className="type-overline">{study.label}</span>
            )}
          </>
        ) : null}
      </div>
      <div className="table-scroll overflow-x-auto rounded-lg border border-dashed border-border bg-muted/20 p-2">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border">
              <th className="type-caption whitespace-nowrap px-2 py-1.5 text-left text-muted-foreground">Record</th>
              <th className="type-caption whitespace-nowrap px-2 py-1.5 text-left text-muted-foreground">Status</th>
              {visible.map((field) => {
                const blank = undeclared(field);
                return (
                  <th
                    key={`${field.fieldSource}-${field.fieldName}`}
                    className={cn(
                      'type-caption whitespace-nowrap px-2 py-1.5 text-left',
                      blank && 'text-warning-700 dark:text-warning',
                    )}
                    title={field.fieldName}
                  >
                    <span className="inline-flex items-center gap-1">
                      {header(field)}
                      {field.isFilter ? (
                        <Filter className="h-2.5 w-2.5 text-muted-foreground" aria-label="filterable" />
                      ) : null}
                      {blank ? (
                        <TriangleAlert
                          className="h-2.5 w-2.5"
                          aria-label={`not defined in ${study!.label}`}
                        />
                      ) : null}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {records && records.length === 0 ? (
              <tr className="border-t border-border/40">
                <td colSpan={visible.length + 2} className="type-caption px-2 py-3 text-center text-muted-foreground">
                  {study!.label} holds no {entityName} records yet.
                </td>
              </tr>
            ) : records ? (
              records.map((record) => (
                <tr key={record.recordId} className="border-t border-border/40">
                  <td className="type-caption px-2 py-1.5 tabular-nums">{record.recordId}</td>
                  <td
                    className={cn('type-caption whitespace-nowrap px-2 py-1.5', !record.statusName && 'text-muted-foreground')}
                    title={record.statusName ? undefined : 'Not in this workflow yet'}
                  >
                    {record.statusName ?? '—'}
                  </td>
                  {visible.map((field) => {
                    const text = valueOf(record, field);
                    return (
                      <td
                        key={`${field.fieldSource}-${field.fieldName}`}
                        className={cn('type-caption max-w-56 truncate px-2 py-1.5', text === null && 'text-muted-foreground')}
                        title={text ?? undefined}
                      >
                        {text ?? '—'}
                      </td>
                    );
                  })}
                </tr>
              ))
            ) : Array.from({ length: PREVIEW_ROWS }).map((_, row) => (
              <tr key={row} className="border-t border-border/40">
                {/* Widths vary per cell so five rows read as a list of
                    different records rather than one bar repeated. */}
                <td className="px-2 py-1.5"><Bar width={`${55 + (row % 3) * 8}%`} /></td>
                <td className="px-2 py-1.5"><Bar width={`${60 + ((row + 1) % 4) * 10}%`} /></td>
                {visible.map((field, col) => (
                  <td key={`${field.fieldSource}-${field.fieldName}`} className="px-2 py-1.5">
                    {/* Left empty rather than barred: this study does not
                        declare the attribute, so the cell really is blank. */}
                    {undeclared(field) ? null : <Bar width={`${90 - ((row * 2 + col) % 4) * 18}%`} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Says what the rows are, so real values are not taken for the queue's
          own rows, and bars are not taken for a load that never ends. */}
      {records && records.length > 0 ? (
        <p className="type-caption text-muted-foreground">
          The first {records.length} {entityName} record{records.length === 1 ? '' : 's'} of {study!.label}, by
          record id. The queue&apos;s statuses and row filters are not applied here.
        </p>
      ) : sample.error ? (
        <p className="type-caption text-muted-foreground">
          Sample records could not be loaded ({sample.error.message}); the columns are still as the queue
          will show them.
        </p>
      ) : study === null ? (
        <p className="type-caption text-muted-foreground">
          Layout only: columns as the queue will show them. Assign a study to see its records here.
        </p>
      ) : null}
      {preview.studies.length === 0 ? (
        <p className="type-caption text-muted-foreground">
          No study assigned yet. Entity columns are fixed on {entityName}, so these are already final;
          attribute labels and availability resolve per study once there is one.
        </p>
      ) : null}
      {hiddenFilters.length > 0 ? (
        <p className="type-caption flex flex-wrap items-center gap-1 text-muted-foreground">
          <EyeOff className="h-3 w-3" />
          Filter-only, no column:
          {hiddenFilters.map((f) => (
            <code key={f.fieldName} className="rounded bg-muted px-1 font-mono">{fieldLabel(f)}</code>
          ))}
        </p>
      ) : null}
    </section>
  );
}

function Bar({ width }: { width: string }) {
  return <span className="block h-2.5 rounded bg-muted" style={{ width }} />;
}
