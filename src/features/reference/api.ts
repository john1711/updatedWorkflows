import axiosClient from '@/lib/axiosClient';

/**
 * Reference lists the studio needs but the v2 workflow API does not serve:
 * the role names its pickers offer, and (dev only) the identities the header's
 * switcher can act as.
 *
 * `PUT /workflows/:id` validates every role name against the live `role`
 * table, but the design lists no endpoint for reading it — in icorev5 roles
 * come from the BL/GraphQL layer, and the signed-in user comes from the JWT.
 * So, exactly as with the study picker (`features/workflows/studies.ts`), the
 * URLs are configurable and default to the dev server's stand-ins:
 *
 *   dev server:   `/api/v2/_dev/roles`, `/api/v2/_dev/identities`
 *   icorev5:      point `VITE_ROLES_URL` at the real roles endpoint; the
 *                 identity comes from the session and the switcher goes away.
 */

const ROLES_URL = (import.meta.env.VITE_ROLES_URL as string) || '/api/v2/_dev/roles';
const IDENTITIES_URL = (import.meta.env.VITE_IDENTITIES_URL as string) || '/api/v2/_dev/identities';

interface RoleOption {
  roleId: number;
  roleName: string;
  roleLabel: string | null;
}

interface IdentityOption {
  roleId: number;
  roleName: string;
  userName: string;
  userMasterId: number;
  fullName: string | null;
}

type RawRow = Record<string, unknown>;

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** Tolerates both this shape and a v1-style row, the way the study lookup does. */
function toRole(row: RawRow): RoleOption | null {
  const roleName = str(row.roleName ?? row.role_name ?? row.name);
  if (!roleName) return null;
  const roleId = Number(row.roleId ?? row.role_id);
  return {
    roleId: Number.isInteger(roleId) ? roleId : 0,
    roleName,
    roleLabel: str(row.roleLabel ?? row.role_label),
  };
}

function toIdentity(row: RawRow): IdentityOption | null {
  const roleName = str(row.roleName ?? row.role_name);
  const userName = str(row.userName ?? row.user_name);
  const roleId = Number(row.roleId ?? row.role_id);
  if (!roleName || !userName || !Number.isInteger(roleId) || roleId <= 0) return null;
  const userMasterId = Number(row.userMasterId ?? row.user_master_id);
  return {
    roleId,
    roleName,
    userName,
    userMasterId: Number.isInteger(userMasterId) ? userMasterId : 0,
    fullName: str(row.fullName ?? row.full_name),
  };
}

/** Absolute paths, so they bypass the client's `/api/v2` baseURL. */
const rows = (data: unknown): RawRow[] => {
  const body = data as { data?: unknown } | undefined;
  return Array.isArray(body?.data) ? (body!.data as RawRow[]) : [];
};

export const referenceApi = {
  async roles(searchTerm?: string): Promise<RoleOption[]> {
    const response = await axiosClient.get(ROLES_URL, {
      baseURL: '',
      params: { searchTerm: searchTerm || undefined },
    });
    return rows(response.data).map(toRole).filter((r): r is RoleOption => r !== null);
  },

  async identities(): Promise<IdentityOption[]> {
    const response = await axiosClient.get(IDENTITIES_URL, { baseURL: '' });
    return rows(response.data).map(toIdentity).filter((i): i is IdentityOption => i !== null);
  },
};
