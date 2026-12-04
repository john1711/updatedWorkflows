import { Building2, CircleX } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

import type { AvailableField } from '../types';

/**
 * An attribute picked for a worklist that some assigned study does not
 * contain. The worklists may only read what every assigned study defines —
 * saving otherwise is refused (ATTRIBUTES_MISSING) — so the field is not
 * added, and this says why at the moment of picking rather than leaving a
 * problem in the save bar. Defining the attribute for a study is study
 * design's job, not this screen's.
 */
export function MissingAttributeDialog({
  open,
  entityName,
  field,
  lacking,
  onClose,
}: {
  open: boolean;
  entityName: string;
  field: AvailableField | null;
  /** The assigned studies that do not contain it. */
  lacking: Array<{ studyId: number; label: string }>;
  onClose: () => void;
}) {
  if (!field) return null;
  const name = field.fieldName;
  const many = lacking.length > 1;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleX className="h-4 w-4 text-destructive" />
            {many ? `${lacking.length} assigned studies do` : `${lacking[0]?.label} does`} not contain {name}
          </DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            <code className="font-mono">{name}</code> is not defined on {entityName} in the
            {many ? ' studies' : ' study'} below, so it cannot be added to this worklist: the worklist
            could not be applied to {many ? 'them' : 'that study'}. The field was not added.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-1.5 rounded-lg border border-border p-3">
          {lacking.map((s) => (
            <li key={s.studyId} className="type-body-sm flex items-center gap-2">
              <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {s.label}
            </li>
          ))}
        </ul>

        <DialogFooter>
          <Button onClick={onClose}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
