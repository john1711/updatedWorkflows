import { Download, Pencil, Settings2, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getISTDateTimeSystemFormat } from '@/lib/utils.helpers';

import type { WorkflowDocument } from '../types';
import { Code } from './workflow-ui';
import { EntityPill } from './wf-pill';

/**
 * What the workflow is, read-only.
 *
 * The header used to hold a second editor for the name and the description,
 * opened by the pencil — a third surface for fields the Details card already
 * owned, with no indication that the three were the same fields. One field,
 * one place to edit it: the pencil is now a route to that place.
 *
 * The lifecycle pill went too, because the rail below says the same thing and
 * says it as a position rather than as a word.
 */
export function WorkflowHeader({
  document,
  name,
  description,
  readOnly,
  busy,
  onEditDetails,
  onExport,
  onDelete,
}: {
  document: WorkflowDocument;
  /** The draft's name, so a rename reads here before it is saved. */
  name: string;
  description: string | null;
  readOnly: boolean;
  busy: boolean;
  onEditDetails: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {name || document.workflowName}
          </h1>
          <EntityPill entityName={document.entityName} />
        </div>
        {description ? <p className="mt-1.5 text-sm text-muted-foreground">{description}</p> : null}
        <p className="mt-1 text-xs text-muted-foreground">
          Governs <Code>{document.entityName}</Code> · version {document.version} · last modified{' '}
          {getISTDateTimeSystemFormat(document.dateModified || document.dateCreated || '') || '—'}
          {document.modifiedBy ? ` by ${document.modifiedBy}` : ''}
        </p>
      </div>

      <div className="flex items-center gap-2">
        {!readOnly ? (
          <Button variant="outline" onClick={onEditDetails}>
            <Pencil className="size-4 mr-1" /> Edit details
          </Button>
        ) : null}
        <Button variant="outline" onClick={onExport} disabled={busy}>
          <Download className="size-4 mr-1" /> Export
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="h-8 w-8" aria-label="More actions">
              <Settings2 className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          {/* Deploy and Retire used to hide in here beside Delete. They are the
              point of the screen, so they moved out to the lifecycle bar and
              what is left is the one action that destroys something. */}
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem
              className="text-destructive focus:bg-destructive/10"
              onClick={onDelete}
            >
              <Trash2 className="size-4 mr-2" /> Delete workflow
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
