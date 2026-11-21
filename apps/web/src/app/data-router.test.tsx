// G-08: the shell mounts a data router, so features can call `useBlocker`.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useBlocker, useNavigate } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createRouter, renderScreen } from './testing';

function Blocked() {
  const navigate = useNavigate();
  const blocker = useBlocker(true);
  return (
    <>
      <button type="button" onClick={() => void navigate('/elsewhere')}>
        go
      </button>
      <p data-testid="blocker">{blocker.state}</p>
    </>
  );
}

describe('data router (G-08)', () => {
  it('useBlocker blocks a navigation instead of throwing', async () => {
    renderScreen(<Blocked />, { responder: createRouter({}), path: '/here' });
    await userEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(screen.getByTestId('blocker').textContent).toBe('blocked');
  });
});
