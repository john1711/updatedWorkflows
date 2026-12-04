import * as React from 'react';
import { FileUp } from 'lucide-react';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';
import { useEntities, useReferenceStore } from '@/store/referenceStore';

import { workflowApi } from '../api';
import type { ESignature, ImportReport, PortableDocument } from '../types';

/* ================================================================== */
/* Create                                                             */
/* ================================================================== */

/**
 * `POST /workflows` takes a name, the entity and a description — statuses,
 * transitions and worklists are authored afterwards on the detail screen. The
 * entity is picked here, once: it is the row grain of every worklist and it
 * locks as soon as a study is assigned. Always created as Draft.
 */
const KEEP_DOCUMENT_ENTITY = '__document__';

export function CreateWorkflowDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (workflowId: number) => void;
}) {
  const { entities, names: entityNames, status: entityStatus, error: entityError } = useEntities();

  const [name, setName] = React.useState('');
  const [entityName, setEntityName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [error, setError] = React.useState<ApiError | null>(null);
  const [signOpen, setSignOpen] = React.useState(false);
  const mutation = useMutation();

  React.useEffect(() => {
    if (open) {
      setName('');
      setEntityName('');
      setDescription('');
      setError(null);
    }
  }, [open]);

  // The registry arrives after the dialog opens, so the default is applied
  // when it lands rather than at mount. An entity this environment has no
  // records for is still offered: a Draft can be authored on it.
  React.useEffect(() => {
    if (!open || entityName) return;
    const first = entities.find((e) => e.isAvailable)?.entityName ?? entityNames[0];
    if (first) setEntityName(first);
  }, [open, entityName, entities, entityNames]);

  const submit = async (signature: ESignature) => {
    setError(null);
    try {
      const result = await mutation.run(
        () =>
          workflowApi.create({
            workflowName: name.trim(),
            entityName,
            description: description.trim() || null,
            ...signature,
          }),
        'Creating workflow…',
      );
      toast({
        title: 'Workflow created',
        description: `"${name.trim()}" starts as a Draft — add its statuses, transitions and worklists, then activate it.`,
        variant: 'success',
      });
      onCreated(result.id);
    } catch (err) {
      // WORKFLOW_NAME_TAKEN is the common one and is worth showing in place.
      setError(toApiError(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New workflow</DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            Created as a Draft. Add statuses and transitions, assign it to a study, then build its
            worklists and activate.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="wf-name">
              Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="wf-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim() && entityName) setSignOpen(true);
              }}
              placeholder="Single Image Review"
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="wf-entity">
              Entity <span className="text-destructive">*</span>
            </Label>
            <Select
              value={entityName}
              onValueChange={setEntityName}
              disabled={entityStatus === 'loading' || entityNames.length === 0}
            >
              <SelectTrigger id="wf-entity">
                <SelectValue
                  placeholder={
                    entityStatus === 'loading' ? 'Loading entities…' : 'Choose the entity this workflow governs'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {entities.map((e) => (
                  <SelectItem key={e.entityName} value={e.entityName}>
                    {e.entityName}
                    {e.isAvailable ? null : (
                      <span className="type-caption ml-1.5 text-muted-foreground">no records here</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {entityStatus === 'error' ? (
              <p role="alert" className="type-caption text-destructive">
                Could not load the entity list: {entityError}
              </p>
            ) : (
              <p className="type-caption text-muted-foreground">
                Every worklist of this workflow lists records of this entity. It cannot change once a study
                is assigned.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="wf-description">Description</Label>
            <Textarea
              id="wf-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
            />
          </div>
          {error ? <ApiErrorInline error={error} /> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.busy}>Cancel</Button>
          <Button onClick={() => setSignOpen(true)} disabled={!name.trim() || !entityName || mutation.busy}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>

      <ESignatureDialog
        open={signOpen}
        title="Create workflow"
        description={`"${name.trim()}" will be created as a Draft on ${entityName || 'the chosen entity'}.`}
        confirmLabel="Sign & create"
        onConfirm={async (model) => { setSignOpen(false); await submit(model as ESignature); }}
        onCancel={() => setSignOpen(false)}
      />
    </Dialog>
  );
}

/* ================================================================== */
/* Import                                                             */
/* ================================================================== */

/**
 * Imports a portable document exported from another environment. The API is
 * dry-run-first by design: `validateOnly` returns a resolution report naming
 * missing roles, missing CUSTOM handlers and name collisions, and only once
 * that is clean does the real import run. An import always lands as a new
 * Draft — it never overwrites an existing workflow.
 */
export function ImportWorkflowDialog({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (workflowId: number) => void;
}) {
  const learnRoles = useReferenceStore((s) => s.learnRoles);
  const { entities: importEntities } = useEntities();

  const [raw, setRaw] = React.useState('');
  const [parseError, setParseError] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<ImportReport | null>(null);
  const [roleMapping, setRoleMapping] = React.useState<Record<string, string>>({});
  // The document's entity unless overridden: how one state machine is reused
  // on another entity (§6.4).
  const [entityOverride, setEntityOverride] = React.useState(KEEP_DOCUMENT_ENTITY);
  const [error, setError] = React.useState<ApiError | null>(null);
  const [signOpen, setSignOpen] = React.useState(false);
  const mutation = useMutation();

  React.useEffect(() => {
    if (!open) return;
    setRaw('');
    setParseError(null);
    setReport(null);
    setRoleMapping({});
    setEntityOverride(KEEP_DOCUMENT_ENTITY);
    setError(null);
  }, [open]);

  const entityName = entityOverride === KEEP_DOCUMENT_ENTITY ? undefined : entityOverride;
  const documentEntity = React.useMemo(() => {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const document = (parsed.document ?? parsed) as Partial<PortableDocument>;
      return typeof document.entityName === 'string' ? document.entityName : null;
    } catch {
      return null;
    }
  }, [raw]);

  /** Accepts either a bare document or a full export envelope. */
  const parse = (): { formatVersion?: number; document: PortableDocument } | null => {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const document = (parsed.document ?? parsed) as PortableDocument;
      if (!document || typeof document !== 'object' || !('workflowName' in document)) {
        setParseError('That JSON has no workflowName — expected a workflow export or document.');
        return null;
      }
      setParseError(null);
      return {
        formatVersion: typeof parsed.formatVersion === 'number' ? parsed.formatVersion : undefined,
        document,
      };
    } catch (err) {
      setParseError(`Not valid JSON: ${(err as Error).message}`);
      return null;
    }
  };

  const readFile = async (file: File) => {
    setRaw(await file.text());
    setReport(null);
    setParseError(null);
  };

  const validate = async () => {
    const body = parse();
    if (!body) return;
    setError(null);
    try {
      const result = await mutation.run(
        () => workflowApi.validateImport({ ...body, entityName, roleMapping: cleanMapping(roleMapping) }),
        'Validating…',
      );
      setReport(result);
      // Seed the role picker with whatever the source document referenced.
      learnRoles(collectRoles(body.document));
    } catch (err) {
      setError(toApiError(err));
    }
  };

  const doImport = async (signature: ESignature) => {
    const body = parse();
    if (!body) return;
    setError(null);
    try {
      const result = await mutation.run(
        () =>
          workflowApi.import({
            ...body,
            entityName,
            roleMapping: cleanMapping(roleMapping),
            ...signature,
          }),
        'Importing…',
      );
      toast({
        title: 'Workflow imported',
        description: 'It came in as a Draft. Check its roles and assignments, then activate it.',
        variant: 'success',
      });
      onImported(result.id);
    } catch (err) {
      setError(toApiError(err));
    }
  };

  const unresolvedRoles = report?.missingRoles ?? [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.busy) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import workflow</DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            Paste an export (or a bare document). Validate first: the report names any role or CUSTOM
            handler this environment does not have. The import always lands as a new Draft; then check
            status attributes, assign, resolve unavailable fields, and activate.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <label className="cursor-pointer">
                <FileUp className="mr-1.5 h-3.5 w-3.5" />
                Choose file
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void readFile(file);
                  }}
                />
              </label>
            </Button>
            <span className="type-caption text-muted-foreground">or paste below</span>
          </div>

          <Textarea
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setReport(null);
            }}
            rows={10}
            placeholder='{ "formatVersion": 1, "document": { "workflowName": "…" } }'
            className="font-mono text-xs"
          />

          {parseError ? (
            <p role="alert" className="type-caption text-destructive">{parseError}</p>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="import-entity">Entity</Label>
              <Select
                value={entityOverride}
                onValueChange={(v) => {
                  setEntityOverride(v);
                  setReport(null);
                }}
              >
                <SelectTrigger id="import-entity">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP_DOCUMENT_ENTITY}>
                    As exported{documentEntity ? ` (${documentEntity})` : ''}
                  </SelectItem>
                  {importEntities
                    .filter((e) => e.entityName !== documentEntity)
                    .map((e) => (
                      <SelectItem key={e.entityName} value={e.entityName}>{e.entityName}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <p className="type-caption text-muted-foreground sm:max-w-[16rem]">
              Override to run the same state machine over another entity. Fields resolve against it like
              any study gap.
            </p>
          </div>

          {report ? (
            <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
              <p className="type-label">
                {report.valid ? 'Ready to import' : 'Not importable yet'}
                {report.entityName ? (
                  <span className="type-caption font-normal text-muted-foreground"> · lands on {report.entityName}</span>
                ) : null}
              </p>

              {report.formatVersionSupported === false ? (
                <p className="type-caption text-destructive">
                  The export&apos;s formatVersion is newer than this environment reads.
                </p>
              ) : null}

              {report.nameCollision ? (
                <p className="type-caption text-destructive">
                  A workflow with that name already exists. Rename it in the JSON before importing.
                </p>
              ) : null}

              {unresolvedRoles.length > 0 ? (
                <div className="space-y-2">
                  <p className="type-caption text-warning-700">
                    {unresolvedRoles.length} role name(s) do not exist here. Map each to a local role:
                  </p>
                  {unresolvedRoles.map((role) => (
                    <div key={role} className="flex items-center gap-2">
                      <code className="type-caption w-1/2 truncate font-mono">{role}</code>
                      <span className="type-caption text-muted-foreground">→</span>
                      <Input
                        value={roleMapping[role] ?? ''}
                        onChange={(e) => setRoleMapping((m) => ({ ...m, [role]: e.target.value }))}
                        placeholder="Local role name"
                        className="h-8 flex-1"
                      />
                    </div>
                  ))}
                </div>
              ) : null}

              {report.missingHandlers.length > 0 ? (
                <p className="type-caption text-destructive">
                  CUSTOM handler(s) not deployed here: {report.missingHandlers.join(', ')}. The
                  handler registry ships empty, so CUSTOM worklists cannot be imported yet.
                </p>
              ) : null}

              {report.errors.length > 0 ? (
                <ul className="max-h-40 space-y-0.5 overflow-y-auto">
                  {report.errors.map((e, i) => (
                    <li key={i} className="type-caption text-muted-foreground">
                      <code className="font-mono text-[11px] text-foreground">{e.path}</code> — {e.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {error ? <ApiErrorInline error={error} /> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.busy}>Cancel</Button>
          <Button variant="secondary" onClick={validate} disabled={!raw.trim() || mutation.busy}>
            Validate
          </Button>
          <Button
            onClick={() => setSignOpen(true)}
            disabled={!raw.trim() || mutation.busy || (report ? !report.valid : false)}
          >
            Import as Draft
          </Button>
        </DialogFooter>
      </DialogContent>

      <ESignatureDialog
        open={signOpen}
        title="Import workflow"
        description="The imported document is created as a new Draft. Nothing existing is overwritten."
        confirmLabel="Sign & import"
        onConfirm={async (model) => { setSignOpen(false); await doImport(model as ESignature); }}
        onCancel={() => setSignOpen(false)}
      />
    </Dialog>
  );
}

/** Drops blank targets so an unmapped role is left alone rather than blanked. */
function cleanMapping(mapping: Record<string, string>): Record<string, string> | undefined {
  const entries = Object.entries(mapping).filter(([, v]) => v.trim());
  if (!entries.length) return undefined;
  return Object.fromEntries(entries.map(([k, v]) => [k, v.trim()]));
}

function collectRoles(document: PortableDocument): string[] {
  const roles = new Set<string>();
  (document.transitions ?? []).forEach((t) => (t.roles ?? []).forEach((r) => roles.add(r)));
  (document.worklists ?? []).forEach((w) => (w.roles ?? []).forEach((r) => roles.add(r)));
  return [...roles];
}
