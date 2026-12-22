import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { notifications } from '@mantine/notifications';
import { afterEach, describe, expect, it } from 'vitest';
import type { Schemas } from '../../api';
import { setLanguage } from '../../i18n';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderStudent } from './renderStudent';

const PROFILE = '*/api/v1/profile';

// Toasts live in Mantine's shared store; start every test without one.
afterEach(() => notifications.clean());

/** A complete, saved profile in the mock (as if saved earlier). */
function seedSavedProfile() {
  db.profile = {
    skills: [{ skillId: db.skills[0].id, name: db.skills[0].name, level: 'advanced' }],
    roles: [db.teamRoles[0]],
    hasExperience: true,
    workingPreferences: null,
    slots: [9, 10],
    isComplete: true,
    versionNo: 3,
    savedAt: '2026-11-25T09:00:00Z',
  };
}

async function openProfile(setup?: () => void) {
  const view = renderStudent('/student/profile', { setup });
  await screen.findByRole('heading', { name: 'Demo Student' });
  return view;
}

async function addSkill(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('combobox', { name: 'Select skill' }));
  await user.click(await screen.findByRole('option', { name }));
}

const section = (name: RegExp) => screen.getByRole('region', { name });

describe('My Profile (Manage Profile, REQ-8 – 13, USE-3, USE-4)', () => {
  it('2b first time: every section is empty and Save shows what is missing (6a), nothing saved', async () => {
    await openProfile();
    expect(screen.getByText(/not saved yet/)).toBeInTheDocument();
    expect(screen.getByText('0 h')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(
      await within(section(/^Skills/)).findByText('Add at least one skill with a level.'),
    ).toBeInTheDocument();
    expect(
      within(section(/^Roles you'd like/)).getByText('Choose at least one role.'),
    ).toBeInTheDocument();
    expect(
      within(section(/^Have you worked on a project team before/)).getByText(
        'Answer this question.',
      ),
    ).toBeInTheDocument();
    expect(
      within(section(/^When you're free/)).getByText('Mark at least one free hour.'),
    ).toBeInTheDocument();
    expect(db.profile.versionNo).toBeNull();
  });

  it('the required sections are marked with *, working preferences is not', async () => {
    await openProfile();
    for (const name of [/^Skills/, /^Roles you'd like/, /^Have you worked/, /^When you're free/]) {
      expect(within(section(name)).getByRole('heading')).toHaveTextContent('*');
    }
    expect(within(section(/^Working preferences/)).getByRole('heading')).not.toHaveTextContent('*');
  });

  it('#153: working preferences says "Optional" in its heading, as text screen readers read', async () => {
    await openProfile();
    const heading = within(section(/^Working preferences/)).getByRole('heading', { level: 2 });
    expect(heading).toHaveAccessibleName('Working preferences Optional');
    expect(within(heading).getByText('Optional')).not.toHaveAttribute('aria-hidden');
    expect(screen.getAllByText('Optional')).toHaveLength(1);
  });

  it('#153: the grid shows a hint that hours can be dragged, tied to the grid', async () => {
    await openProfile();
    const hint = within(section(/^When you're free/)).getByText(
      'Tap or drag across the hours to mark when you are free.',
    );
    expect(hint).toBeVisible();
    expect(screen.getByRole('grid', { name: "When you're free" })).toHaveAccessibleDescription(
      'Tap or drag across the hours to mark when you are free.',
    );
  });

  it('3a: skills and preferred roles can only be chosen from the shared lists', async () => {
    await openProfile();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Select skill' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(
      db.skills.map((skill) => skill.name).sort(),
    );
    expect(
      within(section(/^Roles you'd like/))
        .getAllByRole('checkbox')
        .map((option) => option.getAttribute('value'))
        .sort(),
    ).toEqual(db.teamRoles.map((role) => role.id).sort());
    // Free text cannot create a skill: a name outside the list has no option, Enter adds nothing.
    await user.type(screen.getByRole('combobox', { name: 'Select skill' }), 'Rust');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    await user.keyboard('{Enter}');
    expect(within(section(/^Skills/)).queryByText('Rust')).not.toBeInTheDocument();
  });

  it('7: a complete profile is saved, the toast says so, and the form shows the refetched values (REL-3)', async () => {
    await openProfile();
    const user = userEvent.setup();
    await addSkill(user, 'Python');
    await user.click(within(section(/^Skills/)).getByRole('radio', { name: 'Intermediate' }));
    await user.click(screen.getByRole('checkbox', { name: 'Tester' }));
    await user.click(screen.getByRole('radio', { name: 'No' }));
    await user.click(screen.getByRole('button', { name: 'Monday 09:00' }));
    expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    expect(db.profile.versionNo).toBe(1);
    expect(db.profile.skills).toEqual([
      expect.objectContaining({ name: 'Python', level: 'intermediate' }),
    ]);
    expect(db.profile.slots).toEqual([9]);
    await waitFor(() =>
      expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument(),
    );
    expect(screen.getByText(/last saved/)).toBeInTheDocument();
  });

  it("7b: saving the live profile does not replace a locked project's snapshot", async () => {
    await openProfile(seedSavedProfile);
    const lockedSnapshot =
      'Databases Group Assignment: locked 4 Dec 2026, 23:59, uses the version saved 18 Nov 2026, 13:00';
    expect(await screen.findByText(lockedSnapshot)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Friday 16:00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    expect(screen.getByText(lockedSnapshot)).toBeInTheDocument();
  });

  it('7c: repeated Save clicks during a slow response submit one update', async () => {
    let calls = 0;
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.use(
      http.put(PROFILE, async () => {
        calls += 1;
        await waiting;
        return HttpResponse.json(db.profile);
      }),
    );
    await openProfile(seedSavedProfile);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Friday 16:00' }));
    const save = screen.getByRole('button', { name: 'Save profile' });
    await user.click(save);
    expect(save).toBeDisabled();
    await user.click(save);
    expect(calls).toBe(1);
    finish();
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
  });

  it('6a: a chosen skill without a level is caught before anything is sent', async () => {
    let calls = 0;
    server.use(
      http.put(PROFILE, () => {
        calls += 1;
        return HttpResponse.json({});
      }),
    );
    await openProfile();
    const user = userEvent.setup();
    await addSkill(user, 'SQL');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(
      within(section(/^Skills/)).getByText('Add at least one skill with a level.'),
    ).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it('6a: other problem codes from error.fields appear under their section', async () => {
    server.use(
      http.put(PROFILE, () =>
        HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', fields: { slots: 'OUT_OF_RANGE' } } },
          { status: 422 },
        ),
      ),
    );
    await openProfile(seedSavedProfile);
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(
      await within(section(/^When you're free/)).findByText(
        'This value is outside the allowed range.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Some sections need your attention.');
  });

  it('7a: the save fails, a banner says so and the entered values stay', async () => {
    server.use(
      http.put(PROFILE, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    await openProfile(seedSavedProfile);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Friday 16:00' }));
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save your profile.");
    expect(screen.getByRole('button', { name: 'Friday 16:00' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
  });

  it.each([
    [
      429,
      { code: 'RATE_LIMITED', details: { retryAfterSeconds: 30 } },
      'Too many attempts. Try again in 30 seconds.',
    ],
    [403, { code: 'FORBIDDEN' }, 'Your account is not allowed to do this.'],
  ])(
    'a save refused with %s shows the shared message, values kept',
    async (status, error, text) => {
      server.use(http.put(PROFILE, () => HttpResponse.json({ error }, { status })));
      await openProfile(seedSavedProfile);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Friday 16:00' }));
      await user.click(screen.getByRole('button', { name: 'Save profile' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.getByRole('button', { name: 'Friday 16:00' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    },
  );

  it('6a: an unknown problem code falls back to the shared text', async () => {
    server.use(
      http.put(PROFILE, () =>
        HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', fields: { roleIds: 'SOMETHING_NEW' } } },
          { status: 422 },
        ),
      ),
    );
    await openProfile(seedSavedProfile);
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(
      await within(section(/^Roles you'd like/)).findByText('This value is not valid.'),
    ).toBeInTheDocument();
  });

  it('Discard goes back to the last saved values', async () => {
    await openProfile(seedSavedProfile);
    const user = userEvent.setup();
    expect(screen.getByText('2 h')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Monday 11:00' }));
    expect(screen.getByText('3 h')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByText('2 h')).toBeInTheDocument();
    expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument();
  });

  it('2a: the profile cannot be loaded: an error with Try again and no form', async () => {
    server.use(
      http.get(PROFILE, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    renderStudent('/student/profile');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load your profile.");
    expect(screen.queryByRole('button', { name: 'Save profile' })).not.toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Save profile' })).toBeInTheDocument();
  });

  it('2c: the banner lists each project with its lock date and the version it uses (REQ-13)', async () => {
    await openProfile();
    expect(
      await screen.findByText('Software Engineering Term Project: locks 11 Dec 2026, 23:59'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Databases Group Assignment: locked 4 Dec 2026, 23:59, uses the version saved 18 Nov 2026, 13:00',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Only instructors see your answer about experience/),
    ).toBeInTheDocument();
  });

  it('USE-3: every group and field is named by its section title and tied to its error (6a)', async () => {
    await openProfile();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText('Choose at least one role.');
    const described = (element: HTMLElement, text: string) =>
      expect(element).toHaveAccessibleDescription(text);
    described(
      screen.getByRole('combobox', { name: 'Select skill' }),
      'Add at least one skill with a level.',
    );
    described(screen.getByRole('group', { name: "Roles you'd like" }), 'Choose at least one role.');
    described(
      screen.getByRole('radiogroup', { name: 'Have you worked on a project team before?' }),
      'Answer this question.',
    );
    described(
      screen.getByRole('grid', { name: "When you're free" }),
      'Mark at least one free hour. Tap or drag across the hours to mark when you are free.',
    );
    expect(
      screen.getByRole('textbox', { name: 'Working preferences Optional' }),
    ).toBeInTheDocument();

    await addSkill(user, 'Python');
    expect(screen.getByRole('radiogroup', { name: 'Level for Python' })).toBeInTheDocument();
    // Its row goes away with the button: the focus moves to the skill list.
    await user.click(screen.getByRole('button', { name: 'Remove Python' }));
    expect(screen.getByRole('combobox', { name: 'Select skill' })).toHaveFocus();
  });

  it('USE-3, USE-4: the leave dialog has a named close button, and Escape stays on the page', async () => {
    const { router } = await openProfile();
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Tester' }));
    await user.click(screen.getByRole('link', { name: 'Back to home' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe('/student/profile');
    expect(screen.getByRole('checkbox', { name: 'Tester' })).toBeChecked();
  });

  it('USE-4: the back link leads home; with unsaved changes it asks first', async () => {
    const { router } = await openProfile();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Tuesday 10:00' }));
    await user.click(screen.getByRole('link', { name: 'Back to home' }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(router.state.location.pathname).toBe('/student/profile');
    await user.click(screen.getByRole('link', { name: 'Back to home' }));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/student'));
  });

  it('USE-4: without changes the back link leaves at once', async () => {
    const { router } = await openProfile();
    await userEvent.click(screen.getByRole('link', { name: 'Back to home' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/student'));
    expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument();
  });

  it('USE-1, USE-3: the groups and the leave dialog are named in Turkish', async () => {
    const { router } = renderStudent('/student/profile', {
      setup: () => {
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    const user = userEvent.setup();
    const roles = await screen.findByRole('group', { name: 'İstediğiniz roller' });
    expect(
      screen.getByRole('radiogroup', { name: 'Daha önce bir proje ekibinde çalıştınız mı?' }),
    ).toBeInTheDocument();
    await user.click(within(roles).getByRole('checkbox', { name: 'Tester' }));
    await user.click(screen.getByRole('link', { name: 'Ana sayfaya dön' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kaydetmeden çıkılsın mı?' });
    await user.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    expect(router.state.location.pathname).toBe('/student/profile');
  });

  it('USE-1: the page is in Turkish when the account language is TR', async () => {
    await setLanguage('tr');
    server.use(
      http.get('*/api/v1/auth/me', () =>
        HttpResponse.json<Schemas['User']>({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'student@std.medipol.edu.tr',
          fullName: 'Demo Student',
          role: 'student',
          language: 'tr',
        }),
      ),
    );
    await openProfile();
    expect(screen.getByRole('button', { name: 'Profili kaydet' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Daha önce bir proje ekibinde çalıştınız mı/ }),
    ).toBeInTheDocument();
    // #153, formal address like the rest of the page.
    expect(
      screen.getByRole('heading', { name: 'Çalışma tercihleri İsteğe bağlı' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Boş olduğunuz saatler' })).toHaveAccessibleDescription(
      'Müsait olduğunuz saatleri işaretlemek için saatlere dokunun veya üzerlerinde sürükleyin.',
    );
  });
  describe('save result at 360 px, next to the Save bar (frames 08 · 7 / 7a, G5)', () => {
    const asPhone = () => {
      const wide = window.matchMedia;
      window.matchMedia = ((query: string) => ({ ...wide(query), matches: true })) as typeof wide;
      return () => {
        window.matchMedia = wide;
      };
    };

    it('7: "Profile saved" shows above the Save bar, not as a toast', async () => {
      const restore = asPhone();
      try {
        await openProfile(seedSavedProfile);
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Friday 16:00' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const saved = await screen.findByText('Profile saved');
        expect(saved.closest('.ek-profile-dock')).not.toBeNull();
        expect(saved.closest('[role="status"]')).not.toBeNull();
        expect(screen.getAllByText('Profile saved')).toHaveLength(1);
        // The next edit clears it.
        await user.click(screen.getByRole('button', { name: 'Friday 17:00' }));
        expect(screen.queryByText('Profile saved')).not.toBeInTheDocument();
      } finally {
        restore();
      }
    });

    it('7a: the save error shows above the Save bar, not at the top of the form', async () => {
      server.use(
        http.put(PROFILE, () =>
          HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
        ),
      );
      const restore = asPhone();
      try {
        await openProfile(seedSavedProfile);
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Friday 16:00' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(
          "We couldn't save your profile. Your changes are still here. Try again.",
        );
        expect(alert.closest('.ek-profile-dock')).not.toBeNull();
      } finally {
        restore();
      }
    });

    it('desktop keeps the error at the top of the form', async () => {
      server.use(
        http.put(PROFILE, () =>
          HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
        ),
      );
      await openProfile(seedSavedProfile);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Friday 16:00' }));
      await user.click(screen.getByRole('button', { name: 'Save profile' }));
      expect((await screen.findByRole('alert')).closest('.ek-profile-dock')).toBeNull();
    });
  });
});
