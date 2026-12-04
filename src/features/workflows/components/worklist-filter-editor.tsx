import * as React from 'react';
import { ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  FILTER_OPERATORS, FILTER_VALUE_SOURCES, LITERAL_VALUE_SOURCE, PRESENCE_OPERATOR,
} from '@/lib/constants';

import { filterKey } from '../document';
import type {
  AvailableField, DocWorklistFilter, FilterOperator, FilterValueSource,
} from '../types';
import { FieldPicker } from './worklist-field-picker';
import { FieldSourceIcon } from './worklist-field-source-icon';

/** Select cannot hold null, so "every role" needs a sentinel. */
const ALL_ROLES = '__all_roles__';

/** How each operator reads in a sentence about the caller. */
const OPERATOR_LABELS: Record<FilterOperator, string> = {
  EQ: 'is',
  NOT_EQ: 'is not',
  IN: 'includes',
  IS_NOT_EMPTY: 'is set',
};

/** How each value source reads inside the sentence describing the predicate. */
const VALUE_SOURCE_LABELS: Record<FilterValueSource, string> = {
  CURRENT_USER_NAME: 'your username',
  CURRENT_USER_ID: 'your user id',
  CURRENT_USER_FULLNAME: 'your full name',
  LITERAL: 'a fixed value',
};

/** How each value source reads as a choice in the Bound to picker. */
const VALUE_SOURCE_OPTIONS: Record<FilterValueSource, string> = {
  CURRENT_USER_NAME: 'Current user name',
  CURRENT_USER_ID: 'Current user id',
  CURRENT_USER_FULLNAME: 'Current user full name',
  LITERAL: 'Literal value…',
};

/** The right-hand side of the predicate, for the plain-English summary. */
const valuePhrase = (f: DocWorklistFilter): string => {
  if (f.valueSource !== LITERAL_VALUE_SOURCE) {
    return f.valueSource ? VALUE_SOURCE_LABELS[f.valueSource] : '…';
  }
  const literal = f.valueLiteral?.trim();
  return literal ? `“${literal}”` : '…';
};

/**
 * Row filters: predicates the server applies to every read of this queue — the
 * list, the counts, the single record and the transition endpoint. Narrowing,
 * not shape and not access.
 *
 * Not the same thing as a field's Filter toggle. That one offers the end user
 * a box to type in; this narrows the queue before they see it and cannot be
 * cleared, which is what makes it a control.
 *
 * `role` scopes a predicate to one role (role-scoped narrowing: reviewers see
 * their own assignments, a lead sees all). An exclusion (NOT_EQ) is
 * segregation of duties and must bind every role, so it is locked to "All
 * roles".
 *
 * A predicate binds either to the caller (the CURRENT_USER_* sources) or to a
 * literal the author types. A literal is the twin of a field's Filter box that
 * the end user cannot clear: a fixed scope restriction — one site, one vendor
 * — applied before they ever see the queue.
 */
export function FilterEditor({
  filters,
  roles,
  unfilteredRoles: unfiltered,
  entityName,
  entityFields,
  pickable,
  readOnly,
  onChange,
}: {
  filters: DocWorklistFilter[];
  /** The worklist's roles: the only ones a predicate may be scoped to. */
  roles: string[];
  unfilteredRoles: string[];
  entityName: string;
  /** The whole field universe: what each existing row is checked against. */
  entityFields: AvailableField[];
  /** What a new row filter may be on: the fields already added to this worklist. */
  pickable: AvailableField[];
  readOnly: boolean;
  onChange: (filters: DocWorklistFilter[]) => void;
}) {
  const [query, setQuery] = React.useState('');

  // A field is not used up by being filtered on: the same one can carry a
  // second predicate under a different role or operator.
  const candidates = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pickable;
    return pickable.filter(
      (f) => f.fieldName.toLowerCase().includes(q) || (f.displayName ?? '').toLowerCase().includes(q),
    );
  }, [pickable, query]);
  const isWorklistField = (f: DocWorklistFilter) =>
    pickable.some((p) => p.fieldSource === f.fieldSource && p.fieldName === f.fieldName);

  const add = (candidate: AvailableField) => {
    onChange([
      ...filters,
      {
        role: null,
        fieldSource: candidate.fieldSource,
        fieldName: candidate.fieldName,
        // The default is the segregation-of-duties shape, since that is the
        // requirement only this table can serve.
        operator: 'NOT_EQ',
        valueSource: 'CURRENT_USER_NAME',
        valueLiteral: null,
      },
    ]);
    setQuery('');
  };

  const patch = (index: number, changes: Partial<DocWorklistFilter>) =>
    onChange(filters.map((f, i) => (i === index ? { ...f, ...changes } : f)));

  // The presence test carries no value source; an exclusion carries no role.
  // Both follow the operator in lockstep, since the ck constraints refuse
  // anything else.
  const setOperator = (index: number, operator: FilterOperator) => {
    const valueSource =
      operator === PRESENCE_OPERATOR ? null : filters[index].valueSource ?? 'CURRENT_USER_NAME';
    patch(index, {
      operator,
      valueSource,
      valueLiteral: valueSource === LITERAL_VALUE_SOURCE ? filters[index].valueLiteral ?? '' : null,
      role: operator === 'NOT_EQ' ? null : filters[index].role,
    });
  };

  // Only a literal carries a typed value; switching away drops it rather than
  // leaving a value the server would refuse (ck_wklx_value_literal).
  const setValueSource = (index: number, valueSource: FilterValueSource) =>
    patch(index, {
      valueSource,
      valueLiteral: valueSource === LITERAL_VALUE_SOURCE ? filters[index].valueLiteral ?? '' : null,
    });

  // First occurrence wins; the rest are flagged, because the unique index
  // is (role, source, name, operator).
  const firstAt = new Map<string, number>();
  filters.forEach((f, i) => {
    const k = filterKey(f);
    if (!firstAt.has(k)) firstAt.set(k, i);
  });

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="space-y-1">
        <Label className="flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5" />
          Row filters ({filters.length})
        </Label>
        <p className="type-caption text-muted-foreground">
          Applied by the server on every read of this queue, bound either to whoever is looking or to
          a value you type. A caller gets every &ldquo;All roles&rdquo; row plus the rows for their own
          role, ANDed. The end user cannot see or clear these.
        </p>
      </div>

      {unfiltered.length > 0 ? (
        <p className="type-caption flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning-50 p-2 text-warning-700 dark:bg-warning/10 dark:text-warning">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            {unfiltered.map((r, i) => (
              <React.Fragment key={r}>
                {i > 0 ? ', ' : ''}
                <span className="font-semibold">{r}</span>
              </React.Fragment>
            ))}{' '}
            {unfiltered.length === 1 ? 'has' : 'have'} no role-scoped filter while other roles do, so{' '}
            {unfiltered.length === 1 ? 'it sees' : 'they see'} the whole queue (minus all-role rows). Make sure
            that is intended.
          </span>
        </p>
      ) : null}

      {filters.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead className="w-[170px]">Applies to</TableHead>
                <TableHead>Field</TableHead>
                <TableHead className="w-[140px]">Operator</TableHead>
                <TableHead className="w-[200px]">Bound to</TableHead>
                <TableHead className="w-[44px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filters.map((filter, i) => {
                const meta = entityFields.find(
                  (f) => f.fieldSource === filter.fieldSource && f.fieldName === filter.fieldName,
                );
                const duplicate = firstAt.get(filterKey(filter)) !== i;
                const presence = filter.operator === PRESENCE_OPERATOR;
                const literal = !presence && filter.valueSource === LITERAL_VALUE_SOURCE;
                const blankLiteral = literal && !filter.valueLiteral?.trim();
                const exclusion = filter.operator === 'NOT_EQ';
                const deadRole = filter.role !== null && !roles.includes(filter.role);
                return (
                  <TableRow
                    key={`${filter.role ?? ''}-${filter.fieldSource}-${filter.fieldName}-${filter.operator}-${i}`}
                    className="group/filter"
                  >
                    <TableCell>
                      <Select
                        value={filter.role ?? ALL_ROLES}
                        onValueChange={(v) => patch(i, { role: v === ALL_ROLES ? null : v })}
                        disabled={readOnly || exclusion}
                      >
                        <SelectTrigger className="h-8" aria-label={`Role for filter on ${filter.fieldName}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ALL_ROLES}>All roles</SelectItem>
                          {roles.map((r) => (
                            <SelectItem key={r} value={r}>{r}</SelectItem>
                          ))}
                          {deadRole ? (
                            <SelectItem value={filter.role!}>{filter.role} (no access)</SelectItem>
                          ) : null}
                        </SelectContent>
                      </Select>
                      {exclusion ? (
                        <p className="type-caption mt-1 text-muted-foreground">
                          Exclusions bind every role.
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="font-mono text-xs">{filter.fieldName}</code>
                        <FieldSourceIcon fieldSource={filter.fieldSource} />
                        {exclusion ? <Badge variant="info">segregation of duties</Badge> : null}
                      </div>
                      <p className="type-caption text-muted-foreground">
                        {filter.role ? `${filter.role} sees` : 'Everyone sees'} records where{' '}
                        <span className="font-medium">{filter.fieldName}</span>{' '}
                        {OPERATOR_LABELS[filter.operator]}
                        {presence ? '' : ` ${valuePhrase(filter)}`}
                        {exclusion && filter.fieldSource === 'ENTITY_ATTRIBUTE' ? ' (or is not set yet)' : ''}.
                      </p>
                      {duplicate ? (
                        <p className="type-caption text-destructive">
                          Same role, field and operator as another row — the save will be refused.
                        </p>
                      ) : null}
                      {deadRole ? (
                        <p className="type-caption text-destructive">
                          {filter.role} cannot open this worklist; remove the row or grant the role.
                        </p>
                      ) : null}
                      {/* New row filters can only be on the worklist's own
                          fields; one saved before that rule keeps working, but
                          says so. */}
                      {!isWorklistField(filter) ? (
                        <p className="type-caption text-muted-foreground">
                          Not one of this worklist&apos;s fields. Add it under Fields, or remove this filter.
                        </p>
                      ) : null}
                      {!meta && filter.fieldSource === 'ENTITY_ATTRIBUTE' ? (
                        <p className="type-caption text-warning-700 dark:text-warning">
                          Not defined in any assigned study of <code className="font-mono">{entityName}</code>.
                          Fails closed: a study that lacks it shows an empty queue rather than dropping the
                          filter.
                        </p>
                      ) : null}
                      {meta && filter.fieldSource === 'ENTITY_ATTRIBUTE'
                        && meta.totalStudies > 0 && meta.availableInStudies < meta.totalStudies ? (
                        <p className="type-caption text-destructive">
                          Defined in {meta.availableInStudies}/{meta.totalStudies} assigned studies. Every
                          assigned study must define it, so this cannot be saved until they do or it is
                          removed.
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell>
                      <Select
                        value={filter.operator}
                        onValueChange={(v) => setOperator(i, v as FilterOperator)}
                        disabled={readOnly}
                      >
                        <SelectTrigger className="h-8" aria-label={`Operator for ${filter.fieldName}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FILTER_OPERATORS.map((op) => (
                            <SelectItem key={op} value={op}>{op}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>

                    <TableCell>
                      {presence ? (
                        <span className="type-caption text-muted-foreground">— presence test</span>
                      ) : (
                        <div className="space-y-1.5">
                          <Select
                            value={filter.valueSource ?? 'CURRENT_USER_NAME'}
                            onValueChange={(v) => setValueSource(i, v as FilterValueSource)}
                            disabled={readOnly}
                          >
                            <SelectTrigger className="h-8" aria-label={`Value source for ${filter.fieldName}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {FILTER_VALUE_SOURCES.map((vs) => (
                                <SelectItem key={vs} value={vs}>{VALUE_SOURCE_OPTIONS[vs]}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {literal ? (
                            <>
                              <Input
                                className="h-8 font-mono text-xs"
                                value={filter.valueLiteral ?? ''}
                                onChange={(e) => patch(i, { valueLiteral: e.target.value })}
                                placeholder="Value to compare against"
                                aria-label={`Literal value for ${filter.fieldName}`}
                                disabled={readOnly}
                              />
                              {blankLiteral ? (
                                <p className="type-caption text-destructive">
                                  A literal needs a value; the save will be refused.
                                </p>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      )}
                    </TableCell>

                    <TableCell>
                      {!readOnly ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => onChange(filters.filter((_, j) => j !== i))}
                          aria-label={`Remove filter on ${filter.fieldName}`}
                          className="opacity-60 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover/filter:opacity-100"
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
          No row filters. Everyone with a role on this queue sees every record in it.
        </p>
      )}

      {!readOnly ? (
        <FieldPicker
          fields={candidates}
          query={query}
          onQueryChange={setQuery}
          onPick={add}
          actionLabel="as a row filter"
          placeholder="Add a row filter on one of this worklist's fields…"
          empty={
            pickable.length === 0
              ? 'This worklist has no fields yet. Add one under Fields to filter on it.'
              : 'No match.'
          }
        />
      ) : null}
    </div>
  );
}
