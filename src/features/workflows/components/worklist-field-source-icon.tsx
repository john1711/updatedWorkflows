import { Columns3, ListTree } from 'lucide-react';

import { cn } from '@/lib/utils';

import type { DocWorklistField } from '../types';

const SOURCE_META = {
  ENTITY_COLUMN: {
    Icon: Columns3,
    label: 'column',
    title: 'Entity column — fixed on the entity, so every study has it',
    tone: 'text-muted-foreground',
  },
  ENTITY_ATTRIBUTE: {
    Icon: ListTree,
    label: 'attribute',
    title: 'Study attribute — declared per study, so a study may not define it',
    tone: 'text-primary',
  },
} as const;

/**
 * Where a field comes from, as an icon rather than a word.
 *
 * The distinction repeats on every row of three tables, and "column" /
 * "attribute" spelled out costs more width than it earns beside a field name
 * that is already the interesting part. The word is not lost: it is the
 * tooltip and the accessible name, so hovering and a screen reader both still
 * get it, and the icon carries the shape at a glance — the fixed columns of
 * the entity against the per-study tree an attribute hangs in.
 */
export function FieldSourceIcon({
  fieldSource,
  className,
}: {
  fieldSource: DocWorklistField['fieldSource'];
  className?: string;
}) {
  const { Icon, label, title, tone } = SOURCE_META[fieldSource];
  return (
    <span title={title} className={cn('inline-flex shrink-0 items-center', tone, className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}
