import * as React from 'react';
import { Check, Plus, Sparkles, TriangleAlert, X } from 'lucide-react';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAsync, useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';
import { cn } from '@/lib/utils';

import { workflowApi } from '../api';
import type { CreateStatusAttributeBody, ESignature, StatusAttributeCandidate } from '../types';
import { canHoldStatus, dataAttributes, statusAttributeOptions } from './assignment-helpers';

/** The catalog types the API accepts; `text` is what a status attribute wants. */
const DATA_TYPES = ['text', 'int', 'date', 'timestamp'] as const;

/** Candidates on (study, workflow entity), each flagged with the workflow that claims it. */
export function useStatusAttributeCandidates(workflowId: number, studyId: number | null, enabled: boolean) {
  return useAsync(() => workflowApi.statusAttributes(workflowId, studyId!), [workflowId, studyId], {
    enabled: enabled && !!studyId,
  });
}

/**
 * The claim that blocks using `value`, or null.
 *
 * `currentAttributeName` is the attribute an assignment already uses: it is
 * claimed by this very workflow, so it is not a conflict when editing.
 */
function blockingClaim(
  candidates: StatusAttributeCandidate[] | undefined,
  value: string,
  currentAttributeName?: string,
) {
  const hit = candidates?.find((c) => c.attributeName === value);
  if (!hit || hit.claimedBy === null) return null;
  if (currentAttributeName && hit.attributeName === currentAttributeName) return null;
  return hit;
}

export function StatusAttributePicker({
  candidates,
  value,
  onChange,
  inputId,
  workflowId,
  studyId,
  studyName,
  entityName,
  studyKnown,
  currentAttributeName,
}: {
  candidates: ReturnType<typeof useStatusAttributeCandidates>;
  value: string;
  onChange: (next: string) => void;
  inputId: string;
  workflowId: number;
  /** Needed to define a new attribute here; null until a study is chosen. */
  studyId: number | null;
  /** What to call that study on screen; `Study <id>` only as a last resort. */
  studyName: string;
  entityName: string;
  studyKnown: boolean;
  currentAttributeName?: string;
}) {
  const claimed = blockingClaim(candidates.data, value, currentAttributeName);
  const known = candidates.data ?? [];
  /*
   * Only attributes that already track a status, or hold nothing yet, can be
   * chosen. One holding data would lock those values against ordinary edits
   * in every study, so it is listed after them, disabled, with the reason.
   */
  const options = statusAttributeOptions(known);
  const unusable = dataAttributes(known);
  const typedHoldsData = known.find(
    (c) => c.attributeName === value.trim() && !canHoldStatus(c) && c.attributeName !== currentAttributeName,
  );
  const typedIsNew = value.trim().length > 0 && !known.some((c) => c.attributeName === value.trim());

  return (
    <div className="space-y-1.5">
      <Label htmlFor={inputId}>
        Status attribute <span className="text-destructive">*</span>
      </Label>

      {!studyKnown ? (
        <p className="type-caption rounded-lg border border-dashed border-border bg-muted/30 px-3 py-4 text-center text-muted-foreground">
          Choose a study above to list its attributes.
        </p>
      ) : candidates.loading ? (
        <div className="space-y-1.5 rounded-lg border border-border p-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-5 animate-pulse rounded bg-muted" style={{ width: `${80 - i * 15}%` }} />
          ))}
        </div>
      ) : candidates.error ? (
        <ApiErrorInline error={candidates.error} />
      ) : known.length === 0 ? (
        <p className="type-caption rounded-lg border border-dashed border-border bg-muted/30 px-3 py-3 text-muted-foreground">
          This study has no status attribute for <code className="font-mono">{entityName}</code> yet. Create the one
          this workflow should write its status into.
        </p>
      ) : (
        <div className="space-y-1.5">
          {options.length === 0 ? (
            <p className="type-caption rounded-lg border border-dashed border-border bg-muted/30 px-3 py-3 text-muted-foreground">
              None of this study&apos;s <code className="font-mono">{entityName}</code> attributes can hold a status.
              Create the one this workflow should write its status into.
            </p>
          ) : null}
          <div
            role="radiogroup"
            aria-label="Status attribute candidates"
            className="table-scroll max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border"
          >
            {options.map((candidate) => {
              const isCurrent = candidate.attributeName === currentAttributeName;
              const isClaimed = candidate.claimedBy !== null && !isCurrent;
              const selected = candidate.attributeName === value;
              return (
                <button
                  key={candidate.attributeName}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChange(candidate.attributeName)}
                  className={cn(
                    'flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors',
                    'hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    selected && 'bg-accent text-accent-foreground',
                    isClaimed && !selected && 'opacity-70',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                      selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                    )}
                  >
                    {selected ? <Check className="h-2.5 w-2.5" /> : null}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <code className="truncate font-mono text-xs">{candidate.attributeName}</code>
                    {candidate.displayName ? (
                      <span className="type-caption truncate text-muted-foreground">{candidate.displayName}</span>
                    ) : null}
                  </span>
                  {isCurrent ? (
                    <Badge variant="info" className="shrink-0">
                      in use here
                    </Badge>
                  ) : isClaimed ? (
                    <Badge variant="warning" className="shrink-0">
                      claimed by {candidate.claimedByName || `workflow ${candidate.claimedBy}`}
                    </Badge>
                  ) : candidate.usage === 'STATUS' ? (
                    <Badge
                      variant="info"
                      className="shrink-0"
                      title="Another study already tracks a workflow status in it"
                    >
                      status attribute
                    </Badge>
                  ) : candidate.usage === 'UNUSED' ? (
                    <Badge variant="outline" className="shrink-0" title="No record holds a value in it yet">
                      empty
                    </Badge>
                  ) : null}
                </button>
              );
            })}
            {/* Shown so a familiar name is not simply missing, but never selectable:
              the API refuses it (ATTRIBUTE_HOLDS_DATA) whatever the dialog does. */}
            {unusable.map((candidate) => (
              <button
                key={candidate.attributeName}
                type="button"
                role="radio"
                aria-checked={false}
                disabled
                aria-disabled
                title="Records already hold values in this attribute that no workflow wrote"
                className="flex w-full cursor-not-allowed items-center gap-2.5 bg-muted/30 px-3 py-2 text-left text-muted-foreground"
              >
                <span aria-hidden className="flex size-4 shrink-0 rounded-full border border-dashed border-border" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <code className="truncate font-mono text-xs line-through decoration-muted-foreground/60">
                    {candidate.attributeName}
                  </code>
                  {candidate.displayName ? (
                    <span className="type-caption truncate">{candidate.displayName}</span>
                  ) : null}
                </span>
                <Badge variant="destructive" className="shrink-0">
                  holds record data
                </Badge>
              </button>
            ))}
          </div>
          {unusable.length > 0 ? (
            <p className="type-caption text-muted-foreground">
              Attributes marked <span className="font-medium">holds record data</span> can&apos;t be used: tracking
              status in one would lock its existing values against edits in every study, and the first transition would
              overwrite them.
            </p>
          ) : null}
        </div>
      )}

      {typedHoldsData ? (
        <p
          role="alert"
          className="type-caption flex items-start gap-1.5 rounded-md border border-destructive/30 bg-error-50 p-2 text-destructive dark:bg-destructive/10"
        >
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            <code className="font-mono">{typedHoldsData.attributeName}</code> already holds data on{' '}
            <code className="font-mono">{entityName}</code> records. Tracking status in it would lock those values
            against edits in every study. Create a new attribute instead.
          </span>
        </p>
      ) : null}

      {claimed ? (
        <p
          role="alert"
          className="type-caption flex items-start gap-1.5 rounded-md border border-destructive/30 bg-error-50 p-2 text-destructive dark:bg-destructive/10"
        >
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            <code className="font-mono">{claimed.attributeName}</code> is already claimed by{' '}
            {claimed.claimedByName || `workflow ${claimed.claimedBy}`} for this study and entity. Pick another
            attribute.
          </span>
        </p>
      ) : null}

      <div className="space-y-1">
        <Input
          id={inputId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="image_workflow_status"
          className={cn('font-mono text-xs', (claimed || typedHoldsData) && 'border-destructive/50')}
        />
        <p className="type-caption text-muted-foreground">
          {options.length > 0 || candidates.loading
            ? 'Pick one above, or type a new name and create it below.'
            : 'Type a new name and create it below.'}
        </p>
      </div>

      {studyKnown && studyId ? (
        <CreateAttributeForm
          workflowId={workflowId}
          studyId={studyId}
          studyName={studyName}
          entityName={entityName}
          // Whatever has been typed is almost always the name they want.
          suggestedName={typedIsNew ? value.trim() : ''}
          // Nothing to pick from is a dead end otherwise, so lead with the form.
          // Only once the list is in: an empty list while loading is not "nothing to pick".
          openByDefault={!!candidates.data && !candidates.loading && (options.length === 0 || typedIsNew)}
          existingNames={options.map((c) => c.attributeName)}
          dataNames={known.filter((c) => !canHoldStatus(c)).map((c) => c.attributeName)}
          onCreated={(attributeName) => {
            onChange(attributeName);
            void candidates.reload();
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Defines a new `study_attribute` without leaving the dialog.
 *
 * The workflow API refuses an assignment whose attribute the study does not
 * define, and `GET /status-attributes` can only list what study design already
 * declared. Sending the author away to define it elsewhere and come back was
 * the whole friction here.
 *
 * It is deliberately a separate step rather than something "Assign" does
 * implicitly: the attribute is declared on the study for every workflow, not
 * just this one, so it takes its own button.
 */
function CreateAttributeForm({
  workflowId,
  studyId,
  studyName,
  entityName,
  suggestedName,
  openByDefault,
  existingNames,
  dataNames,
  onCreated,
}: {
  workflowId: number;
  /** The wire value — sent, never shown. */
  studyId: number;
  /** What to call that study on screen; `Study <id>` only as a last resort. */
  studyName: string;
  entityName: string;
  suggestedName: string;
  openByDefault: boolean;
  /** Usable attributes the study already declares: pick, don't re-create. */
  existingNames: string[];
  /** Declared attributes holding record data: the API refuses them. */
  dataNames: string[];
  onCreated: (attributeName: string) => void;
}) {
  const [open, setOpen] = React.useState(openByDefault);
  const [attributeName, setAttributeName] = React.useState(suggestedName);
  const [displayName, setDisplayName] = React.useState('');
  const [error, setError] = React.useState<ApiError | null>(null);
  const mutation = useMutation();

  // Typing in the picker above retargets the form, as long as the author has
  // not started editing the name here.
  const [touched, setTouched] = React.useState(false);
  React.useEffect(() => {
    if (!touched && suggestedName) setAttributeName(suggestedName);
  }, [suggestedName, touched]);

  React.useEffect(() => {
    if (openByDefault) setOpen(true);
  }, [openByDefault]);

  // Non-null while the signature for a create is being collected, and holds
  // the data type that create will use — the panel offers two (the default and
  // the one a type mismatch reported), so which was clicked has to survive.
  const [signFor, setSignFor] = React.useState<CreateStatusAttributeBody['dataType'] | null>(null);

  // Set only by ATTRIBUTE_TYPE_MISMATCH: the type this name already carries
  // platform-wide, which is the one declaration the API will accept.
  const existingDataType = DATA_TYPES.find(
    (t) => error?.code === 'ATTRIBUTE_TYPE_MISMATCH' && error.data?.existingDataType === t,
  );

  const name = attributeName.trim();
  const duplicate = existingNames.includes(name);
  const holdsData = dataNames.includes(name);
  // Mirrors the pattern the API enforces, so a refusal never comes as a surprise.
  const wellFormed = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

  /**
   * `text` is the default because the runtime writes the status id as a string
   * and `text` is the one declaration that cannot refuse a value it later
   * writes. The argument exists for the one case that overrides it: the name is
   * already in the platform-wide catalog under another type, and the API hands
   * that type back so the author can agree to it in one click.
   */
  const submit = async (signature: ESignature, dataType: CreateStatusAttributeBody['dataType'] = 'text') => {
    setError(null);
    try {
      const result = await mutation.run(
        () =>
          workflowApi.createStatusAttribute(workflowId, {
            studyId,
            attributeName: name,
            displayName: displayName.trim() || name,
            dataType,
            ...signature,
          }),
        'Creating attribute…',
      );
      toast({
        title: result.created ? 'Attribute created' : 'Attribute relabelled',
        description: result.created
          ? `${name} is now defined for ${entityName} in ${studyName}, and is selected below.`
          : `${name} was already declared here; its label is now "${result.displayName}".`,
        variant: 'success',
      });
      setDisplayName('');
      setTouched(false);
      onCreated(name);
    } catch (err) {
      setError(toApiError(err));
    }
  };

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Plus className="mr-1.5 h-3.5 w-3.5" />
        New attribute
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border bg-muted/20 p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="type-label flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
          New attribute for {studyName}
        </p>
        <Button variant="ghost" size="icon-xs" onClick={() => setOpen(false)} aria-label="Close the new attribute form">
          <X className="h-3 w-3" />
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="new-attr-name">
            Attribute name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="new-attr-name"
            value={attributeName}
            onChange={(e) => {
              setTouched(true);
              setAttributeName(e.target.value);
            }}
            placeholder="image_workflow_status"
            className="h-8 font-mono text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="new-attr-label">Display name</Label>
          <Input
            id="new-attr-label"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={name || 'Image workflow status'}
            className="h-8"
          />
        </div>
      </div>

      {name && !wellFormed ? (
        <p className="type-caption text-warning-700 dark:text-warning">
          Use a letter followed by letters, digits or underscores — the name is a key, not a label. Put the readable
          version in Display name.
        </p>
      ) : null}
      {duplicate ? (
        <p className="type-caption text-warning-700 dark:text-warning">
          <code className="font-mono">{name}</code> is already defined for this study and entity — pick it from the list
          above instead.
        </p>
      ) : null}
      {holdsData ? (
        <p className="type-caption text-destructive">
          <code className="font-mono">{name}</code> already holds record data — choose a name of its own.
        </p>
      ) : null}

      {error ? <ApiErrorInline error={error} /> : null}
      {existingDataType ? (
        <Button variant="outline" size="sm" disabled={mutation.busy} onClick={() => setSignFor(existingDataType)}>
          Declare it as {existingDataType} instead
        </Button>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <p className="type-caption text-muted-foreground">
          Added to <code className="font-mono">{entityName}</code> in this study, for every workflow.
        </p>
        <Button
          size="sm"
          onClick={() => setSignFor('text')}
          disabled={mutation.busy || !name || !wellFormed || duplicate || holdsData}
        >
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Create attribute
        </Button>
      </div>

      {/* Declaring an attribute changes the study's design, for every workflow
          on that entity — not a workflow-local edit, so it is signed too. */}
      <ESignatureDialog
        open={signFor !== null}
        title="Create status attribute"
        description={`${name} will be defined on ${entityName} in ${studyName} as ${signFor ?? 'text'}, for every workflow on that entity.`}
        confirmLabel="Sign & create"
        onConfirm={async (model) => {
          const dataType = signFor ?? 'text';
          setSignFor(null);
          await submit(model as ESignature, dataType);
        }}
        onCancel={() => setSignFor(null)}
      />
    </div>
  );
}
