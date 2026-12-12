import { http, type HttpHandler } from 'msw';
import { db } from './db';
import { lockProject } from './teammates';

// The lock date passing on its own (SRS 2b, 5a, 9b; REQ-14, REQ-26, REQ-41), as the server's lock
// job does: before answering any call, every project created in the app whose lock date has
// passed becomes locked, and its pending requests expire. E2E-5 moves the browser clock past the
// lock date (Playwright page.clock); the mock runs in the page, so it sees the same time.
// Only projects created in the app: the seeded ones keep their fixed states, so unit tests
// don't change behaviour when the calendar passes a seeded lock date.

export function applyLockDates(now = Date.now()): void {
  for (const id of Object.values(db.createdByKey)) {
    const detail = db.projectDetails[id];
    if (!detail || detail.state !== 'open' || Date.parse(detail.lockAt) > now) continue;
    const item = db.projects.find((p) => p.id === id);
    const off = item?.findTeammates === 'off';
    lockProject(id);
    // lockProject stamps the current time; the lock job locks at the lock date itself.
    Object.assign(detail, { state: 'locked', lockedAt: detail.lockAt });
    if (item && off) item.findTeammates = 'off'; // requests stay off, not "closed"
  }
}

/** First in the handler list: applies the lock dates, then lets the real handler answer. */
export const clockHandlers: HttpHandler[] = [
  http.all('*/api/v1/*', () => {
    applyLockDates();
    // No response: MSW goes on to the next matching handler.
  }),
];
