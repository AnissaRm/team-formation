import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderStudent } from './renderStudent';

// Find Teammates, Suggested tab (SRS 3.2 Find Teammates steps 1 – 3; REQ-14 – 17), on the mock (#64).

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const page = (projectId = OPEN) => `/student/projects/${projectId}/teammates`;
const RECOMMENDATIONS = '*/api/v1/projects/:projectId/teammates/recommendations';

/** The student has a complete profile, free Monday 14:00 – 17:00. */
const completeProfile = () => {
  db.profile = { ...db.profile, isComplete: true, slots: [14, 15, 16], versionNo: 1 };
};

describe('Find Teammates · Suggested (REQ-14 – 17)', () => {
  it('USE-5: skeleton cards while loading', async () => {
    renderStudent(page(), { setup: completeProfile });
    expect(
      await screen.findByRole('status', { name: 'Loading suggested teammates…' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Ayla Demir' })).toBeInTheDocument();
  });

  it('step 3, REQ-16, REQ-17: subtitle, my links, one card per classmate in server order, request status', async () => {
    renderStudent(page(), { setup: completeProfile });
    const list = await screen.findByRole('list', { name: 'Suggested' });
    expect(
      screen.getByText(
        'Best fit for you and this project first, by skills, roles and shared hours.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Suggested', level: 2 })).toBeInTheDocument(); // USE-3
    expect(screen.getByText('Your links')).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument(); // Ayla's pending request
    const names = within(list)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(names).toEqual([
      'Ayla Demir',
      'Mert Kaya',
      'Kerem Aydın',
      'Elif Şahin',
      'Zeynep Arslan',
    ]);
    const ayla = screen.getByRole('region', { name: 'Ayla Demir' });
    expect(within(ayla).getByText('Pending')).toHaveAttribute('data-kind', 'neutral'); // clock pill
    expect(
      within(screen.getByRole('region', { name: 'Elif Şahin' })).getByText('Declined'),
    ).toBeInTheDocument();
    expect(within(ayla).queryByRole('button')).not.toBeInTheDocument(); // her request is pending: the pill, no Send
  });

  it('SEC-3, REQ-20: nothing beyond the card fields, linksUsed and maxLinks is rendered', async () => {
    server.use(
      http.get(RECOMMENDATIONS, () =>
        HttpResponse.json({
          linksUsed: 0,
          maxLinks: 3,
          recommendations: [
            {
              studentId: '00000000-0000-4000-8000-000000000999',
              fullName: 'Ece Demo',
              skills: [],
              roles: [],
              sharedHours: 0,
              sharedSlots: [],
              requestStatus: null,
              canSendRequest: true,
              sendBlockedReason: null,
              email: 'ece.demo@std.medipol.edu.tr',
              hasExperience: true,
              linksUsed: 2,
              score: 0.93,
            },
          ],
        }),
      ),
    );
    renderStudent(page(), { setup: completeProfile });
    const card = await screen.findByRole('region', { name: 'Ece Demo' });
    expect(screen.getByText('0 of 3')).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/ece\.demo@|0\.93|true|2 of|experience/i);
  });

  it('2a REQ-14: requests off -> the page says so, no list', async () => {
    renderStudent(page(), {
      setup: () => {
        completeProfile();
        db.projects[0].findTeammates = 'off';
      },
    });
    expect(
      await screen.findByText("Find Teammates isn't available for this project."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Suggested' })).not.toBeInTheDocument();
  });

  it('2b REQ-14, REQ-26: after the lock date -> the fixed message and a link to the requests', async () => {
    const user = userEvent.setup();
    const { router } = renderStudent(page(LOCKED), { setup: completeProfile });
    expect(await screen.findByText('Requests are closed for this project')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Suggested' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'See your requests' }));
    expect(router.state.location.search).toBe('?tab=requests');
    expect(screen.getByRole('tab', { name: 'Requests' })).toHaveAttribute('aria-selected', 'true');
  });

  it('2c REQ-15: own profile incomplete -> "Complete your profile" and a link to My Profile', async () => {
    const user = userEvent.setup();
    const { router } = renderStudent(page());
    expect(await screen.findByText('Complete your profile to find teammates.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Go to my profile' }); // it navigates (review on #66)
    expect(link).toHaveAttribute('href', '/student/profile');
    expect(link).toHaveAttribute('data-kind', 'primary'); // the primary button's look
    await user.click(link);
    expect(router.state.location.pathname).toBe('/student/profile');
  });

  it('3a REQ-16: no classmate with a complete profile -> "No recommended teammates found yet."', async () => {
    renderStudent(page(), {
      setup: () => {
        completeProfile();
        for (const c of db.classmates) c.complete = false;
      },
    });
    expect(await screen.findByText('No recommended teammates found yet.')).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
  });

  it('3b USE-5: any other error -> the reason and Try again, which loads the list', async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get(RECOMMENDATIONS, () =>
        ++calls === 1
          ? HttpResponse.json({ error: { code: 'SOMETHING_NEW' } }, { status: 500 })
          : undefined,
      ),
    );
    renderStudent(page(), { setup: completeProfile });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong on our side. Try again in a moment.'); // INTERNAL_ERROR fallback
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Ayla Demir' })).toBeInTheDocument(),
    );
  });

  it('USE-1: Turkish title, tabs, subtitle, links and status', async () => {
    await setLanguage('tr');
    renderStudent(page(), {
      setup: () => {
        completeProfile();
        db.session = { ...db.session!, language: 'tr' }; // the account language wins (LanguageSync)
      },
    });
    expect(await screen.findByRole('region', { name: 'Ayla Demir' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Takım arkadaşı bul', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Önerilenler' })).toBeInTheDocument();
    expect(screen.getByText('Bağlantılarınız')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByText('Beklemede')).toBeInTheDocument();
  });
});
