import { useCallback, useState, type ReactNode } from 'react';

/**
 * A live region for screen readers: what was just done, when on screen only a pill or a group
 * changes. Render `region` once, where it stays mounted, and call `announce(text)` after the action.
 * Each message is a new node, so the same text twice in a row is read twice (review on #114).
 */
export function useAnnouncer(): { region: ReactNode; announce: (text: string) => void } {
  const [message, setMessage] = useState({ id: 0, text: '' });
  const announce = useCallback(
    (text: string) => setMessage((previous) => ({ id: previous.id + 1, text })),
    [],
  );
  const region = (
    <p className="ek-sr-only" aria-live="polite">
      <span key={message.id}>{message.text}</span>
    </p>
  );
  return { region, announce };
}
