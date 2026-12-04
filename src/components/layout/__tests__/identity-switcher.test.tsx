import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { referenceApi } from '@/features/reference/api';
import { IdentitySwitcher } from '../IdentitySwitcher';

/**
 * The switcher used to carry its presets in the app. They are the dev
 * server's `user_role` rows now, so these tests are about the fetch: what it
 * offers, and what it does when the list cannot be read.
 */

vi.mock('@/features/reference/api', () => ({
  referenceApi: { roles: vi.fn(), identities: vi.fn() },
}));

const mocked = referenceApi as unknown as {
  roles: ReturnType<typeof vi.fn>;
  identities: ReturnType<typeof vi.fn>;
};

const IDENTITIES = [
  { roleId: 1, roleName: 'Workflow Admin', userName: 'admin@indx.ai', userMasterId: 1, fullName: 'Ada Admin' },
  { roleId: 3, roleName: 'Image Reviewer', userName: 'rita.reviewer', userMasterId: 2, fullName: 'Rita Reviewer' },
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocked.identities.mockResolvedValue(IDENTITIES);
});

describe('IdentitySwitcher', () => {
  it('offers the identities the API lists, and fills the fields from one', async () => {
    render(<IdentitySwitcher />);

    // Nothing is fetched until the dialog is opened.
    expect(mocked.identities).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Workflow Admin/ }));
    const dialog = await screen.findByRole('dialog');

    const preset = await within(dialog).findByRole('button', { name: /Image Reviewer/ });
    await userEvent.click(preset);

    expect(within(dialog).getByLabelText('Role id')).toHaveValue('3');
    expect(within(dialog).getByLabelText('User')).toHaveValue('rita.reviewer');
  });

  it('still lets an identity be typed when the list cannot be read', async () => {
    mocked.identities.mockRejectedValue(new Error('no identities endpoint here'));
    render(<IdentitySwitcher />);

    await userEvent.click(screen.getByRole('button', { name: /Workflow Admin/ }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText(/Could not load identities/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Role id')).toBeEnabled();
    expect(within(dialog).getByLabelText('User')).toBeEnabled();
  });
});
