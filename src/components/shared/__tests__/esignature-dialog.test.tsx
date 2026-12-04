import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ESignatureDialog } from '../ESignatureDialog';

/**
 * The dialog is the only thing standing between a privileged action and the
 * audit row it writes, so what it refuses matters as much as what it sends.
 *
 * Standing alone this app has no auth client, which is the case these cover:
 * no password is asked for, the signature goes out identity-only, and the
 * dialog says so rather than implying a credential was checked.
 */

vi.mock('@/lib/auth-client', () => ({
  auth: () => null,
  isAuthAvailable: () => false,
  loadAuth: async () => {},
}));

const onConfirm = vi.fn();
const onCancel = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  onConfirm.mockResolvedValue(undefined);
});

function renderDialog(props: Partial<React.ComponentProps<typeof ESignatureDialog>> = {}) {
  return render(
    <ESignatureDialog open title="Deploy workflow" onConfirm={onConfirm} onCancel={onCancel} {...props} />,
  );
}

describe('ESignatureDialog', () => {
  it('holds the signature until the reason is long enough to mean something', async () => {
    renderDialog();

    const submit = screen.getByRole('button', { name: 'Sign & Submit' });
    expect(submit).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/Reason for this operation/), 'oops');
    expect(submit).toBeDisabled();
    expect(screen.getByText(/at least 5 characters/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Reason for this operation/), ' here');
    expect(submit).toBeEnabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('signs with the identity and reason, and says no credential was verified', async () => {
    renderDialog();

    // No broker, so no password is asked for — a box that cannot be checked
    // would claim an identity check that never happened.
    expect(screen.queryByLabelText(/^Password/)).not.toBeInTheDocument();
    expect(screen.getByText(/No authentication service is connected/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Reason for this operation/), 'Deploying for UAT');
    await userEvent.click(screen.getByRole('button', { name: 'Sign & Submit' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [model] = onConfirm.mock.calls[0];
    expect(model).toMatchObject({ changeReasonDetail: 'Deploying for UAT' });
    expect(model.username).toBeTruthy();
    expect(model.password).toBeUndefined();
    expect(model.kc_token).toBeUndefined();
  });

  it('trims the reason and starts clean each time it opens', async () => {
    const { rerender } = renderDialog();

    await userEvent.type(screen.getByLabelText(/Reason for this operation/), '   Padded reason   ');
    await userEvent.click(screen.getByRole('button', { name: 'Sign & Submit' }));
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ changeReasonDetail: 'Padded reason' });

    // Reopening must not carry the last reason over: it would attribute this
    // act to the previous one's justification.
    rerender(<ESignatureDialog open={false} onConfirm={onConfirm} onCancel={onCancel} />);
    rerender(<ESignatureDialog open onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByLabelText(/Reason for this operation/)).toHaveValue('');
  });

  it('refuses to submit while a caller-supplied condition is unmet', async () => {
    renderDialog({ confirmDisabled: true });

    await userEvent.type(screen.getByLabelText(/Reason for this operation/), 'A good reason');
    expect(screen.getByRole('button', { name: 'Sign & Submit' })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('keeps what was typed when signing fails, so it can be retried', async () => {
    onConfirm.mockRejectedValueOnce(new Error('Broker said no'));
    renderDialog();

    await userEvent.type(screen.getByLabelText(/Reason for this operation/), 'Retry me');
    await userEvent.click(screen.getByRole('button', { name: 'Sign & Submit' }));

    expect(await screen.findByText('Broker said no')).toBeInTheDocument();
    expect(screen.getByLabelText(/Reason for this operation/)).toHaveValue('Retry me');
    expect(screen.getByRole('button', { name: 'Sign & Submit' })).toBeEnabled();
  });
});
