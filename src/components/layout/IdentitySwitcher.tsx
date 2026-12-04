import * as React from 'react';
import { UserCog } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAsync } from '@/hooks/use-async';
import { referenceApi } from '@/features/reference/api';
import { useIdentityStore } from '@/store/identityStore';

/**
 * Switches the (user, role) the API is called as.
 *
 * This exists because the workflow v2 dev server authenticates with `x-user`
 * and `x-role-id` headers instead of a JWT, and role is the single most
 * important variable in the runtime: it decides which worklists appear and
 * which transitions can be run. Being able to flip roles is what makes the
 * queue side testable at all.
 *
 * The identities on offer are fetched (`GET /api/v2/_dev/identities`), not
 * listed in the app: they are the (role, user) pairs the database actually
 * holds, so a preset cannot name a user the audit triggers would reject.
 *
 * In a real icorev5 deployment the session supplies both and this control goes
 * away — see src/store/identityStore.ts.
 */
export function IdentitySwitcher() {
  const identity = useIdentityStore((s) => s.identity);
  const setIdentity = useIdentityStore((s) => s.setIdentity);

  const [open, setOpen] = React.useState(false);
  const [userName, setUserName] = React.useState(identity.userName);
  const [roleIdText, setRoleIdText] = React.useState(String(identity.roleId));
  const [roleName, setRoleName] = React.useState(identity.roleName);

  React.useEffect(() => {
    if (!open) return;
    setUserName(identity.userName);
    setRoleIdText(String(identity.roleId));
    setRoleName(identity.roleName);
  }, [open, identity]);

  const roleId = Number(roleIdText);
  const valid = Number.isInteger(roleId) && roleId > 0 && userName.trim().length > 0;

  // Fetched when the dialog is first opened, not on every app load: nothing
  // outside this dialog needs the list.
  const presets = useAsync(() => referenceApi.identities(), [open], { enabled: open });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="gap-2">
        <UserCog className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">{identity.roleName}</span>
        <span className="type-caption hidden text-muted-foreground md:inline">{identity.userName}</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Acting as</DialogTitle>
            <DialogDescription className="type-body-sm mt-1">
              Sent as the <code className="font-mono">x-user</code> and{' '}
              <code className="font-mono">x-role-id</code> headers. The user must exist in{' '}
              <code className="font-mono">user_master</code>, because the audit triggers write against it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Preset identities</Label>
              {presets.loading ? (
                <p className="type-caption text-muted-foreground">Loading identities…</p>
              ) : presets.error ? (
                <p role="alert" className="type-caption text-destructive">
                  Could not load identities: {presets.error.message}. Type a role id and user below.
                </p>
              ) : (presets.data ?? []).length === 0 ? (
                <p className="type-caption text-muted-foreground">
                  No identities are configured; type a role id and user below.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {(presets.data ?? []).map((preset) => (
                    <Button
                      key={`${preset.roleId}-${preset.userName}`}
                      variant={roleId === preset.roleId && userName === preset.userName ? 'secondary' : 'outline'}
                      size="sm"
                      title={preset.fullName ? `${preset.fullName} (${preset.userName})` : preset.userName}
                      onClick={() => {
                        setRoleIdText(String(preset.roleId));
                        setRoleName(preset.roleName);
                        setUserName(preset.userName);
                      }}
                    >
                      {preset.roleName}
                      <span className="type-caption ml-1 text-muted-foreground">{preset.roleId}</span>
                    </Button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="id-role">Role id</Label>
                <Input
                  id="id-role"
                  value={roleIdText}
                  onChange={(e) => setRoleIdText(e.target.value.replace(/[^\d]/g, ''))}
                  inputMode="numeric"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="id-rolename">Label</Label>
                <Input
                  id="id-rolename"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Display only"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="id-user">User</Label>
              <Input
                id="id-user"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                placeholder="admin@indx.ai"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              disabled={!valid}
              onClick={() => {
                setIdentity({
                  userName: userName.trim(),
                  roleId,
                  roleName: roleName.trim() || String(roleId),
                });
                setOpen(false);
              }}
            >
              Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
