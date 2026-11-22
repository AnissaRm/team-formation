import { useCallback, useState } from 'react';

/** A new Idempotency-Key (UUID) for POST /projects and POST .../teams/changes (REL-2). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/**
 * One key per opened form or preview: repeating the same request returns the first response.
 *
 *   const [idempotencyKey, renewKey] = useIdempotencyKey();
 *   client.POST('/projects', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } });
 *
 * Call renewKey() after a successful save if the form stays open for another, different save.
 */
export function useIdempotencyKey(): [key: string, renew: () => void] {
  const [key, setKey] = useState(newIdempotencyKey);
  const renew = useCallback(() => setKey(newIdempotencyKey()), []);
  return [key, renew];
}
