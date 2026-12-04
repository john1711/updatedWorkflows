import * as React from 'react';
import { ArrowUpDown, Columns3, Eye, EyeOff, Funnel, FunnelX, Trash2, TriangleAlert } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DragHandle } from '@/components/shared/DragHandle';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { useDragList } from '@/hooks/use-drag-list';
import { cn } from '@/lib/utils';

import { derivedFilterType, isInertField, move, type ScopeStudy } from '../document';
import type { AvailableField, DocWorklistField } from '../types';
import { FieldFlag } from './worklist-field-flag';
import { MissingAttributeDialog } from './worklist-field-missing-dialog';
import { StatusAttributeMismatchDialog } from './worklist-status-mismatch-dialog';
import { FieldPicker } from './worklist-field-picker';
import { FieldSourceIcon } from './worklist-field-source-icon';
import { QueuePreview, type QueuePreviewContext } from './worklist-queue-preview';

/**
 * The fields a worklist renders (`worklist_field`): which columns show, which
 * can be filtered or sorted on, and in what order.
 */
export function FieldEditor({
  fields,
  entityName,
  entityFields,
  fieldsLoading,
  assignmentCount,
  readOnly,
  ownStatusAttributes,
  worklistStatusAttribute = null,
  coveredStudies = [],
  onGoToStudies,
  preview,
  onGoToAssignments,
  onChange,
}: {
  fields: DocWorklistField[];
  entityName: string;
  entityFields: AvailableField[];
  fieldsLoading: boolean;
  assignmentCount: number;
  readOnly: boolean;
  /** Attributes the queue already shows as its status column, per study. */
  ownStatusAttributes: Set<string>;
  /**
   * The worklist's own status attribute. When set it is the only status
   * attribute the worklist may read; the picker disables the others.
   */
  worklistStatusAttribute?: string | null;
  /**
   * The assigned studies this worklist covers, with where each keeps its
   * status. With no status attribute of its own, a status attribute may only
   * be added when every one of them uses it.
   */
  coveredStudies?: ScopeStudy[];
  /** Opens this worklist's Studies tab, to limit it to the studies that fit. */
  onGoToStudies?: () => void;
  preview: QueuePreviewContext;
  onGoToAssignments: () => void;
  onChange: (fields: DocWorklistField[]) => void;
}) {
  const [query, setQuery] = React.useState('');
  // An attribute picked that some assigned study lacks: refused, and shown
  // until the author dismisses the error.
  const [missing, setMissing] = React.useState<{
    candidate: AvailableField;
    lacking: Array<{ studyId: number; label: string }>;
  } | null>(null);
  // A status attribute picked while the worklist covers studies keeping
  // status elsewhere: refused the same way.
  const [mismatch, setMismatch] = React.useState<{ attributeName: string; studies: ScopeStudy[] } | null>(null);
  const chosen = React.useMemo(
    () => new Set(fields.map((f) => `${f.fieldSource}|${f.fieldName}`)),
    [fields],
  );

  const candidates = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return entityFields
      .filter((f) => !chosen.has(`${f.fieldSource}|${f.fieldName}`))
      .filter((f) => !q || f.fieldName.toLowerCase().includes(q) || (f.displayName ?? '').toLowerCase().includes(q));
  }, [entityFields, chosen, query]);

  const commit = (next: DocWorklistField[]) =>
    onChange(next.map((f, i) => ({ ...f, displayOrder: i + 1 })));

  /*
   * The worklists may only read what every assigned study defines, so an
   * attribute some assigned study lacks is not added: the author gets an
   * error naming the studies. The picker's counts are against the assigned
   * studies, so `studyIds` says which define it.
   */
  const add = (candidate: AvailableField) => {
    // STATUS_ATTRIBUTE_MISMATCH first: it is the more useful answer when both
    // apply, because picking the worklist's status attribute fixes both.
    if (candidate.fieldSource === 'ENTITY_ATTRIBUTE' && ownStatusAttributes.has(candidate.fieldName)) {
      if (worklistStatusAttribute) {
        // The picker disables these; this only guards a stale render.
        if (candidate.fieldName !== worklistStatusAttribute) return;
      } else {
        const others = coveredStudies.filter((s) => s.statusAttributeName !== candidate.fieldName);
        if (others.length) {
          setMismatch({ attributeName: candidate.fieldName, studies: others });
          return;
        }
      }
    }
    if (candidate.fieldSource === 'ENTITY_ATTRIBUTE' && candidate.totalStudies > 0) {
      const definedIn = new Set(candidate.studyIds ?? []);
      const lacking = preview.studies
        .filter((s) => !definedIn.has(s.studyId))
        .map(({ studyId, label }) => ({ studyId, label }));
      if (lacking.length) {
        setMissing({ candidate, lacking });
        return;
      }
    }
    addField(candidate);
  };

  const addField = (candidate: AvailableField) => {
    commit([
      ...fields,
      {
        fieldSource: candidate.fieldSource,
        fieldName: candidate.fieldName,
        // Null so the header falls back to field_name, matching
        // study_attribute.display_name; the author overrides it here.
        displayName: null,
        displayOrder: fields.length + 1,
        isVisible: true,
        isFilter: true,
        isSortable: true,
        // Derived from attribute_master.data_type at query time.
        filterType: null,
      },
    ]);
    setQuery('');
  };

  const patch = (index: number, changes: Partial<DocWorklistField>) =>
    commit(fields.map((f, i) => (i === index ? { ...f, ...changes } : f)));

  const [showPreview, setShowPreview] = React.useState(true);

  const drag = useDragList({
    disabled: readOnly,
    count: fields.length,
    onReorder: (from, to) => commit(move(fields, from, to)),
  });

  const visibleCount = fields.filter((f) => f.isVisible).length;
  const filterCount = fields.filter((f) => f.isFilter).length;
  // Sorting needs a rendered column, so this counts the ones that really are
  // offered rather than the flag on its own.
  const sortCount = fields.filter((f) => f.isSortable && f.isVisible).length;
  const inertCount = fields.filter(isInertField).length;

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Label className="flex flex-wrap items-center gap-1.5">
          <Columns3 className="h-3.5 w-3.5" />
          Fields ({fields.length})
          <span className="type-caption font-normal text-muted-foreground">
            · {visibleCount} visible · {filterCount} filterable · {sortCount} sortable
          </span>
          {fields.length > 1 && !readOnly ? (
            <span className="type-caption font-normal text-muted-foreground">
              · drag the grip, or focus it and use the arrow keys, to reorder
            </span>
          ) : null}
        </Label>
        {visibleCount > 0 || filterCount > 0 ? (
          <Button variant="ghost" size="xs" onClick={() => setShowPreview((v) => !v)}>
            {showPreview ? <EyeOff className="mr-1 h-3 w-3" /> : <Eye className="mr-1 h-3 w-3" />}
            {showPreview ? 'Hide preview' : 'Preview'}
          </Button>
        ) : null}
      </div>

      {inertCount > 0 ? (
        <p className="type-caption flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning-50 p-2 text-warning-700 dark:bg-warning/10 dark:text-warning">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          {inertCount} field{inertCount === 1 ? ' is' : 's are'} neither visible nor filterable. That is
          allowed — it stages the field — but it has no effect on the queue until one toggle is on.
        </p>
      ) : null}

      {showPreview && (visibleCount > 0 || filterCount > 0) ? (
        <QueuePreview
          fields={fields}
          entityName={entityName}
          preview={preview}
          ownStatusAttributes={ownStatusAttributes}
        />
      ) : null}

      {fields.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead className="w-[56px]">Order</TableHead>
                <TableHead>Field</TableHead>
                <TableHead className="w-[180px]">Display name</TableHead>
                <TableHead className="w-[60px] text-center">Visible</TableHead>
                <TableHead className="w-[60px] text-center">Filter</TableHead>
                <TableHead className="w-[60px] text-center">Sort</TableHead>
                <TableHead className="w-[110px]">Filter type</TableHead>
                <TableHead className="w-[44px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((field, i) => {
                const meta = entityFields.find(
                  (f) => f.fieldSource === field.fieldSource && f.fieldName === field.fieldName,
                );
                const partial =
                  field.fieldSource === 'ENTITY_ATTRIBUTE' &&
                  meta && meta.totalStudies > 0 && meta.availableInStudies < meta.totalStudies;
                const inert = isInertField(field);
                const hiddenFilter = !field.isVisible && field.isFilter;
                const effectiveType = field.filterType ?? derivedFilterType(meta?.dataType);
                return (
                  <TableRow
                    key={`${field.fieldSource}-${field.fieldName}`}
                    {...drag.itemProps(i)}
                    className={cn(
                      'group/column',
                      !field.isVisible && 'bg-muted/30',
                      drag.itemClassName(i),
                    )}
                  >
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <DragHandle {...drag.handleProps(i)} label={`Reorder ${field.fieldName}`} />
                        <span className="type-caption w-3.5 tabular-nums text-muted-foreground">{i + 1}</span>
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className={cn('flex flex-wrap items-center gap-1.5', !field.isVisible && 'opacity-70')}>
                        <code className="font-mono text-xs">{field.fieldName}</code>
                        <FieldSourceIcon fieldSource={field.fieldSource} />
                        {meta?.dataType ? (
                          <span className="type-caption text-muted-foreground">{meta.dataType}</span>
                        ) : null}
                        {inert ? (
                          <Badge variant="warning">inert</Badge>
                        ) : hiddenFilter ? (
                          <Badge variant="info">filter only</Badge>
                        ) : null}
                      </div>
                      {/* Not a cosmetic grey-out any more: the worklists may only
                          read what every assigned study defines (ATTRIBUTES_MISSING). */}
                      {partial ? (
                        <p className="type-caption text-destructive">
                          Defined in {meta!.availableInStudies}/{meta!.totalStudies} assigned studies. Every
                          assigned study must define it, so this cannot be saved until they do or it is
                          removed.
                        </p>
                      ) : null}
                      {!meta && !fieldsLoading ? (
                        <p className="type-caption text-muted-foreground">
                          Not defined in any assigned study yet; kept as authored.
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell>
                      <Input
                        value={field.displayName ?? ''}
                        onChange={(e) => patch(i, { displayName: e.target.value || null })}
                        // The fallback is what the header shows when this is blank.
                        placeholder={meta?.displayName || field.fieldName}
                        disabled={readOnly}
                        className="h-8"
                        aria-label={`Display name for ${field.fieldName}`}
                      />
                    </TableCell>

                    <TableCell className="text-center">
                      <FieldFlag
                        icon={Eye}
                        offIcon={EyeOff}
                        checked={field.isVisible}
                        onCheckedChange={(checked) => patch(i, { isVisible: checked })}
                        disabled={readOnly}
                        label={`Show ${field.fieldName} as a column`}
                        title={field.isVisible ? 'Shown as a column — click to hide' : 'Hidden — click to show as a column'}
                      />
                    </TableCell>

                    <TableCell className="text-center">
                      <FieldFlag
                        icon={Funnel}
                        offIcon={FunnelX}
                        checked={field.isFilter}
                        onCheckedChange={(checked) => patch(i, { isFilter: checked })}
                        disabled={readOnly}
                        label={`Allow filtering on ${field.fieldName}`}
                        title={field.isFilter ? 'Can be filtered on — click to turn off' : 'Not filterable — click to allow filtering'}
                      />
                    </TableCell>

                    <TableCell className="text-center">
                      {/* The server sorts on columns it renders, so a hidden
                          field has nothing to sort: the toggle is disabled
                          rather than quietly ignored. */}
                      <FieldFlag
                        icon={ArrowUpDown}
                        checked={field.isSortable && field.isVisible}
                        onCheckedChange={(checked) => patch(i, { isSortable: checked })}
                        disabled={readOnly || !field.isVisible}
                        label={`Allow sorting on ${field.fieldName}`}
                        title={
                          !field.isVisible
                            ? 'Hidden columns cannot be sorted on'
                            : field.isSortable
                              ? 'Can be sorted on — click to turn off'
                              : 'Not sortable — click to allow sorting'
                        }
                      />
                    </TableCell>

                    <TableCell>
                      {/* Read-only: derived from attribute_master.data_type (§7). */}
                      <span
                        className={cn('type-caption inline-flex items-center gap-1', !field.isFilter && 'text-muted-foreground')}
                        title={
                          field.filterType
                            ? 'Set explicitly on this field'
                            : `Derived from data type ${meta?.dataType ?? 'unknown'}`
                        }
                      >
                        <code className="font-mono">{effectiveType}</code>
                        <span className="text-muted-foreground">{field.filterType ? 'set' : 'auto'}</span>
                      </span>
                    </TableCell>

                    <TableCell>
                      {!readOnly ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => commit(fields.filter((_, j) => j !== i))}
                          aria-label={`Remove field ${field.fieldName}`}
                          className="opacity-60 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover/column:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="type-caption rounded-lg border border-dashed border-border px-3 py-4 text-center text-muted-foreground">
          No fields yet. The queue would show only the record id and its status.
        </p>
      )}

      {!readOnly ? (
        <FieldPicker
          fields={candidates}
          query={query}
          onQueryChange={setQuery}
          onPick={add}
          loading={fieldsLoading}
          actionLabel="as a field"
          shownAsStatus={ownStatusAttributes}
          disabledReason={(c) =>
            worklistStatusAttribute
            && c.fieldSource === 'ENTITY_ATTRIBUTE'
            && ownStatusAttributes.has(c.fieldName)
            && c.fieldName !== worklistStatusAttribute
              ? `This worklist works with ${worklistStatusAttribute}; ${c.fieldName} is another status attribute`
              : null}
          placeholder={`Add a field from ${entityName}…`}
          empty={
            assignmentCount === 0 && entityFields.length === 0 ? (
              <>
                No study declares any attribute on {entityName} yet.{' '}
                <button type="button" onClick={onGoToAssignments} className="underline hover:text-foreground">
                  Assign a study
                </button>{' '}
                and define attributes for it there.
              </>
            ) : entityFields.length === 0 ? (
              'No fields reported for this entity yet.'
            ) : query ? (
              'No match.'
            ) : (
              'Every available field is already configured.'
            )
          }
        />
      ) : null}

      <MissingAttributeDialog
        open={missing !== null}
        entityName={entityName}
        field={missing?.candidate ?? null}
        lacking={missing?.lacking ?? []}
        onClose={() => setMissing(null)}
      />
      <StatusAttributeMismatchDialog
        open={mismatch !== null}
        attributeName={mismatch?.attributeName ?? null}
        studies={mismatch?.studies ?? []}
        onGoToStudies={onGoToStudies}
        onClose={() => setMismatch(null)}
      />
    </div>
  );
}
