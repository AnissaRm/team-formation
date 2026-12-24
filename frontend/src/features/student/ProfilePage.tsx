import {
  Anchor,
  Avatar,
  Checkbox,
  Loader,
  Modal,
  Radio,
  Textarea,
  VisuallyHidden,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  client,
  errorMessage,
  fieldErrorMessages,
  isApiError,
  isUnexpected,
  unwrap,
  type Schemas,
} from '../../api';
import { useMe } from '../../app/session';
import { AvailabilityGrid, Button, SelectField, initialsOf } from '../../components';
import { formatDateTime } from '../../i18n/format';
import {
  hasSkillWithoutLevel,
  sameDraft,
  toDraft,
  toInput,
  type ProfileDraft,
  type ProfileSection,
} from './profileForm';
import { useLeaveGuard } from './useLeaveGuard';
import './profile.css';

const LEVELS: Schemas['Level'][] = ['beginner', 'intermediate', 'advanced'];
const profileKey = ['profile'] as const;
const snapshotsKey = ['profile', 'snapshots'] as const;

/** My Profile (Figma frame 08; REQ-8 – 13, USE-3, USE-4). Manage Profile flow, SRS 3.2. */
export function ProfilePage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const phone = useMediaQuery('(max-width: 600px)');
  const profile = useQuery({
    queryKey: profileKey,
    queryFn: () => unwrap(client.GET('/profile')),
    meta: { silent: true }, // this page shows its own error with Try again (USE-5)
  });
  const skills = useQuery({ queryKey: ['skills'], queryFn: () => unwrap(client.GET('/skills')) });
  const roles = useQuery({
    queryKey: ['team-roles'],
    queryFn: () => unwrap(client.GET('/team-roles')),
  });

  // null = no edits: the form shows the saved profile.
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [problems, setProblems] = useState<Partial<Record<ProfileSection, string>>>({});
  const saved = profile.data ? toDraft(profile.data) : null;
  const form = draft ?? saved;
  const dirty = Boolean(draft && saved && !sameDraft(draft, saved));
  const blocker = useLeaveGuard(dirty);
  const skillSelect = useRef<HTMLInputElement>(null);

  const save = useMutation({
    mutationFn: (body: Schemas['ProfileInput']) => unwrap(client.PUT('/profile', { body })),
    meta: { silent: true },
    onSuccess: async () => {
      // REL-3: show what the server has now, not what was typed.
      await queryClient.refetchQueries({ queryKey: profileKey, exact: true });
      void queryClient.invalidateQueries({ queryKey: snapshotsKey });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      setDraft(null);
      setProblems({});
      // On phones the result sits next to the Save bar instead (frames 08 · 7 / 7a, G5).
      if (!phone) notifications.show({ color: 'green', message: t('student.profile.saved') });
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 422) setProblems(sectionMessages(error, t));
    },
  });

  // 2a: the profile cannot be loaded: an error with Try again, and no form.
  if (profile.isError || skills.isError || roles.isError) {
    return (
      <div className="ek-profile">
        <BackLink />
        <PageName />
        <div className="ek-profile-notice" data-tone="negative" role="alert">
          <p>{t('student.profile.loadFailed')}</p>
          <Button
            kind="secondary"
            onClick={() => {
              void profile.refetch();
              void skills.refetch();
              void roles.refetch();
            }}
          >
            {t('student.profile.retry')}
          </Button>
        </div>
      </div>
    );
  }

  if (!form || !skills.data || !roles.data || !profile.data) {
    return (
      <div className="ek-profile">
        <PageName />
        <p className="ek-profile-muted" role="status">
          <Loader size="xs" mr="xs" />
          {t('student.profile.loading')}
        </p>
      </div>
    );
  }

  const edit = (change: Partial<ProfileDraft>) => setDraft({ ...form, ...change });

  const onSave = () => {
    // A chosen skill without a level is caught here; everything else is checked by the server.
    if (hasSkillWithoutLevel(form)) {
      setProblems({ skills: t('student.profile.errors.skills') });
      return;
    }
    setProblems({});
    save.mutate(toInput(form));
  };

  const skillName = (id: string) => skills.data.find((s) => s.id === id)?.name ?? '';
  const available = skills.data.filter((s) => !form.skills.some((c) => c.skillId === s.id));
  const saveFailed = save.isError && isUnexpected(save.error);
  // Any other refusal (e.g. 429 RATE_LIMITED, 403) gets its shared text, so a failed save never goes unnoticed.
  const saveRefused =
    save.isError && !saveFailed && !(isApiError(save.error) && save.error.status === 422);

  // 7a / 7: the save result. Desktop: at the top of the form; phone: just above the Save bar.
  const saveResult = (
    <>
      {saveFailed && (
        // 7a: nothing was saved; the values stay in the form.
        <div className="ek-profile-notice" data-tone="negative" role="alert">
          <p>{t('student.profile.saveFailed')}</p>
        </div>
      )}
      {saveRefused && (
        <div className="ek-profile-notice" data-tone="negative" role="alert">
          <p>{errorMessage(save.error)}</p>
        </div>
      )}
      {Object.keys(problems).length > 0 && (
        <div className="ek-profile-notice" data-tone="negative" role="alert">
          <p>{t('student.profile.checkSections')}</p>
        </div>
      )}
    </>
  );

  return (
    <div className="ek-profile">
      <BackLink />
      <ProfileHeader profile={profile.data} />
      <SnapshotsBanner />

      {!phone && saveResult}

      <Section
        id="skills"
        title={t('student.profile.skills.title')}
        required
        error={problems.skills}
        linked
      >
        <SelectField
          ref={skillSelect}
          label={t(phone ? 'student.profile.skills.selectShort' : 'student.profile.skills.select')}
          data={available.map((s) => ({ value: s.id, label: s.name }))}
          value={null}
          searchable
          error={problems.skills}
          onChange={(id) => id && edit({ skills: [...form.skills, { skillId: id, level: null }] })}
        />
        {form.skills.length > 0 && (
          <ul className="ek-profile-skills">
            {form.skills.map((row, index) => (
              <li key={row.skillId} className="ek-profile-skill">
                <span className="ek-profile-skill-name">{skillName(row.skillId)}</span>
                <Radio.Group
                  {...groupLabel(
                    t('student.profile.skills.levelOf', { skill: skillName(row.skillId) }),
                  )}
                  value={row.level ?? ''}
                  onChange={(level) =>
                    edit({
                      skills: form.skills.map((s, i) =>
                        i === index ? { ...s, level: level as Schemas['Level'] } : s,
                      ),
                    })
                  }
                >
                  <div className="ek-profile-levels">
                    {LEVELS.map((level) => (
                      <Radio
                        key={level}
                        value={level}
                        label={t(`student.profile.levels.${level}`)}
                      />
                    ))}
                  </div>
                </Radio.Group>
                <Button
                  kind="ghost"
                  aria-label={t('student.profile.skills.removeOf', {
                    skill: skillName(row.skillId),
                  })}
                  onClick={() => {
                    edit({ skills: form.skills.filter((_, i) => i !== index) });
                    skillSelect.current?.focus(); // this button goes away with its row
                  }}
                >
                  {t('student.profile.skills.remove')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="roles"
        title={t('student.profile.roles.title')}
        required
        error={problems.roleIds}
        linked
      >
        <Checkbox.Group
          {...groupLabel(t('student.profile.roles.title'), problems.roleIds)}
          value={form.roleIds}
          onChange={(roleIds) => edit({ roleIds })}
        >
          <div className="ek-profile-options">
            {roles.data.map((role) => (
              <Checkbox key={role.id} value={role.id} label={role.name} />
            ))}
          </div>
        </Checkbox.Group>
      </Section>

      <Section
        id="experience"
        title={t('student.profile.experience.title')}
        required
        hint={t('student.profile.experience.hint')}
        error={problems.hasExperience}
        linked
      >
        <Radio.Group
          {...groupLabel(t('student.profile.experience.title'), problems.hasExperience)}
          value={form.hasExperience === null ? '' : form.hasExperience ? 'yes' : 'no'}
          onChange={(value) => edit({ hasExperience: value === 'yes' })}
        >
          <div className="ek-profile-options">
            <Radio value="yes" label={t('student.profile.experience.yes')} />
            <Radio value="no" label={t('student.profile.experience.no')} />
          </div>
        </Radio.Group>
      </Section>

      <Section
        id="slots"
        title={t('student.profile.slots.title')}
        required
        hint={t('student.profile.slots.hint')}
        error={problems.slots}
      >
        <AvailabilityGrid
          label={t('student.profile.slots.title')}
          describedBy={
            problems.slots
              ? 'ek-profile-slots-error ek-profile-slots-hint'
              : 'ek-profile-slots-hint'
          }
          value={form.slots}
          onChange={(slots) => edit({ slots })}
          totalLabel={(count) => t('student.profile.slots.total', { count })}
        />
      </Section>

      <Section
        id="preferences"
        title={t('student.profile.preferences.title')}
        optional
        error={problems.workingPreferences}
        linked
      >
        <Textarea
          aria-labelledby="ek-profile-preferences"
          error={problems.workingPreferences}
          classNames={{ input: 'ek-field-input', error: 'ek-profile-error' }}
          placeholder={t('student.profile.preferences.placeholder')}
          value={form.workingPreferences}
          onChange={(event) => edit({ workingPreferences: event.currentTarget.value })}
          rows={3}
        />
      </Section>

      {/* USE-4: Save is always visible; the bar says when something is not saved yet. */}
      <div className="ek-profile-dock">
        {phone && saveResult}
        {phone && save.isSuccess && !dirty && (
          <div className="ek-profile-notice" data-tone="positive" role="status">
            <p>
              <span aria-hidden>✓ </span>
              {t('student.profile.saved')}
            </p>
          </div>
        )}
        <div className="ek-profile-bar">
          <span className="ek-profile-bar-text" aria-live="polite">
            {dirty && t(phone ? 'student.profile.bar.unsavedShort' : 'student.profile.bar.unsaved')}
          </span>
          <div className="ek-profile-bar-actions">
            {dirty && (
              <Button
                kind="secondary"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(null);
                  setProblems({});
                  save.reset();
                }}
              >
                {t('student.profile.bar.discard')}
              </Button>
            )}
            <Button onClick={onSave} loading={save.isPending}>
              {t(phone ? 'student.profile.bar.saveShort' : 'student.profile.bar.save')}
            </Button>
          </div>
        </div>
      </div>

      <Modal
        opened={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title={t('student.profile.leave.title')}
        classNames={{ title: 'ek-profile-modal-title', close: 'ek-profile-modal-close' }}
        closeButtonProps={{ 'aria-label': t('student.profile.leave.close') }}
      >
        <p className="ek-profile-modal-text">{t('student.profile.leave.body')}</p>
        <div className="ek-profile-bar-actions">
          <Button kind="secondary" onClick={() => blocker.reset?.()}>
            {t('student.profile.leave.stay')}
          </Button>
          <Button kind="danger" onClick={() => blocker.proceed?.()}>
            {t('student.profile.leave.leave')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/**
 * error.fields from a 422 -> the sentence under each section (6a). Starts from the shared texts
 * (errors.fields.<CODE>, with a fallback for unknown codes); REQUIRED gets the section's own sentence.
 */
function sectionMessages(
  error: unknown,
  t: (key: string) => string,
): Partial<Record<ProfileSection, string>> {
  const required: Partial<Record<string, string>> = {
    skills: 'student.profile.errors.skills',
    roleIds: 'student.profile.errors.roles',
    hasExperience: 'student.profile.errors.experience',
    slots: 'student.profile.errors.slots',
  };
  const messages: Partial<Record<ProfileSection, string>> = fieldErrorMessages(error);
  if (isApiError(error)) {
    for (const [field, code] of Object.entries(error.fields)) {
      const own = required[field];
      if (code === 'REQUIRED' && own) messages[field as ProfileSection] = t(own);
    }
  }
  return messages;
}

/**
 * The name of a checkbox or radio group, and its error. The section's h2 shows the name; Mantine
 * names the group only from a label of its own, so the same text is there for screen readers.
 */
const groupLabel = (label: string, error?: string) => ({
  label,
  labelProps: { className: 'ek-sr-only' },
  error,
  errorProps: { className: 'ek-profile-error' },
});

/** The page's h1 while there is no profile to take the student's name from. */
function PageName() {
  const { t } = useTranslation();
  return <VisuallyHidden component="h1">{t('common.nav.profile')}</VisuallyHidden>;
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Anchor component={Link} to="/student" size="sm" className="ek-profile-back">
      {t('student.profile.back')}
    </Anchor>
  );
}

function ProfileHeader({ profile }: { profile: Schemas['Profile'] }) {
  const { t, i18n } = useTranslation();
  const me = useMe().data;
  const initials = initialsOf(me?.fullName ?? '', i18n.language);
  const savedText = profile.savedAt
    ? t('student.profile.header.lastSaved', { date: formatDateTime(profile.savedAt) })
    : t('student.profile.header.notSaved');
  return (
    <header className="ek-profile-header">
      <Avatar radius="xl" size="lg" aria-hidden="true">
        {initials}
      </Avatar>
      <div>
        <h1>{me?.fullName}</h1>
        <p className="ek-profile-muted">
          {[me?.email, t('student.profile.header.student'), savedText].join(' · ')}
        </p>
      </div>
    </header>
  );
}

/** 2c: one profile for all projects; each project uses it as saved at its lock date (REQ-13). */
function SnapshotsBanner() {
  const { t } = useTranslation();
  const snapshots = useQuery({
    queryKey: snapshotsKey,
    queryFn: () => unwrap(client.GET('/profile/project-snapshots')),
    meta: { silent: true },
  });
  return (
    <div className="ek-profile-notice" data-tone="info">
      <p>{t('student.profile.info.onePerProject')}</p>
      <p>{t('student.profile.info.whoSees')}</p>
      {snapshots.isError && <p>{t('student.profile.info.datesFailed')}</p>}
      {snapshots.data && snapshots.data.length > 0 && (
        <ul className="ek-profile-snapshots">
          {snapshots.data.map((row) => (
            <li key={row.projectId}>
              {!row.locked
                ? t('student.profile.info.locks', {
                    project: row.projectTitle,
                    date: formatDateTime(row.lockAt),
                  })
                : row.snapshotSavedAt
                  ? t('student.profile.info.lockedWith', {
                      project: row.projectTitle,
                      date: formatDateTime(row.lockAt),
                      saved: formatDateTime(row.snapshotSavedAt),
                    })
                  : t('student.profile.info.lockedWithout', {
                      project: row.projectTitle,
                      date: formatDateTime(row.lockAt),
                    })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Section({
  id,
  title,
  required,
  optional,
  hint,
  error,
  linked,
  children,
}: {
  id: string;
  title: string;
  required?: boolean;
  /** Shows "Optional" in the heading, as text screen readers read out. */
  optional?: boolean;
  hint?: string;
  error?: string;
  /** The control shows the error itself, tied to it (aria-describedby). */
  linked?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section
      className="ek-profile-section"
      aria-labelledby={`ek-profile-${id}`}
      data-invalid={error ? true : undefined}
    >
      <h2 id={`ek-profile-${id}`}>
        {title}
        {required && <span aria-hidden="true"> *</span>}
        {optional && (
          <>
            {' '}
            <span className="ek-profile-optional">{t('student.profile.optional')}</span>
          </>
        )}
      </h2>
      {hint && (
        <p id={`ek-profile-${id}-hint`} className="ek-profile-muted">
          {hint}
        </p>
      )}
      {children}
      {error && !linked && (
        <p id={`ek-profile-${id}-error`} className="ek-profile-error">
          {error}
        </p>
      )}
    </section>
  );
}
