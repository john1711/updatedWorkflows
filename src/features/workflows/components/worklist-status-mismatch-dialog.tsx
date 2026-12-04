import { Building2, CircleX } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

import type { ScopeStudy } from '../document';

/**
 * A status attribute picked for a worklist that also covers studies keeping
 * their status somewhere else. The worklist would read every study it covers
 * through this one name, so in those studies it would filter on an attribute
 * that is not their status — the save is refused (STATUS_ATTRIBUTE_MISMATCH).
 * The field is not added; this says why at the moment of picking, and how to
 * get there: limit the worklist to the studies that use the attribute.
 */
export function StatusAttributeMismatchDialog({
  open,
  attributeName,
  studies,
  onGoToStudies,
  onClose,
}: {
  open: boolean;
  attributeName: string | null;
  /** The covered studies whose status lives in another attribute. */
  studies: ScopeStudy[];
  onGoToStudies?: () => void;
  onClose: () => void;
}) {
  if (!attributeName) return null;
  const many = studies.length > 1;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleX className="h-4 w-4 text-destructive" />
            {attributeName} is not the status of every study here
          </DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            <code className="font-mono">{attributeName}</code> is a status attribute, and this worklist also
            covers {many ? 'studies that keep' : 'a study that keeps'} status elsewhere. A worklist reads one
            status attribute for every study it covers, so the field was not added.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-1.5 rounded-lg border border-border p-3">
          {studies.map((s) => (
            <li key={s.studyId} className="type-body-sm flex items-center gap-2">
              <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {s.label}
              <span className="type-caption text-muted-foreground">
                status in <code className="font-mono">{s.statusAttributeName}</code>
              </span>
            </li>
          ))}
        </ul>

        <p className="type-caption text-muted-foreground">
          Limit this worklist to the studies that use <code className="font-mono">{attributeName}</code> on its
          Studies tab, and give the {many ? 'others' : 'other'} a worklist of {many ? 'their' : 'its'} own — or move{' '}
          {many ? 'them' : 'it'} to a separate workflow.
        </p>

        <DialogFooter>
          {onGoToStudies ? (
            <Button variant="outline" onClick={() => { onClose(); onGoToStudies(); }}>
              Open Studies tab
            </Button>
          ) : null}
          <Button onClick={onClose}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
