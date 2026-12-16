import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { renderUi } from '../../test/renderUi';
import { useAnnouncer } from './useAnnouncer';

function Example() {
  const { region, announce } = useAnnouncer();
  return (
    <>
      {region}
      <button onClick={() => announce('You cancelled your request to Kerem Aydın.')}>Cancel</button>
    </>
  );
}

it('USE-3, REQ-25: the same message twice in a row reaches the live region both times', async () => {
  const user = userEvent.setup();
  const { container } = renderUi(<Example />);
  const region = container.querySelector('[aria-live=polite]')!;
  const read: string[] = []; // what a screen reader is told: text added to the region
  const observer = new MutationObserver((records) => {
    for (const record of records)
      for (const node of [
        ...record.addedNodes,
        ...(record.type === 'characterData' ? [record.target] : []),
      ])
        if (node.textContent) read.push(node.textContent);
  });
  observer.observe(region, { childList: true, characterData: true, subtree: true });

  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(read).toHaveLength(1));
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(read).toHaveLength(2));
  expect(new Set(read)).toEqual(new Set(['You cancelled your request to Kerem Aydın.']));
  expect(region).toHaveTextContent(/^You cancelled your request to Kerem Aydın\.$/); // shown once
  observer.disconnect();
});
