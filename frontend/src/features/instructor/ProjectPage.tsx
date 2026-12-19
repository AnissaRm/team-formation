import { Anchor, Group, List, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import type { Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { StatusBadge, type StatusKind } from '../../components';
import { formatDateTime } from '../../i18n/format';
import { useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import { ClassListPanel } from './ClassListPanel';
import { GeneratePanel } from './GeneratePanel';
import { generationPolling } from './generation';
import { lockLine } from './lockLine';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];

const STATE_KIND: Record<Project['state'], StatusKind> = {
  open: 'info',
  locked: 'caution',
  generating: 'info',
  drafted: 'caution',
  published: 'positive',
};

/** Where Edit Project sends the instructor back after a save. */
export interface ProjectPageState {
  saved?: boolean;
}

/**
 * Project page (instructor, REQ-31, REQ-38 – 50): the project at a glance, Generate Teams with
 * polling, the class list, and the settings with a link to Edit Project.
 */
export function ProjectPage() {
  const { id = '' } = useParams();
  // The run this page started. While there is none, a "generating" project is polled instead.
  const [runId, setRunId] = useState<string | null>(null);
  const project = useInstructorProject(id, runId ? false : generationPolling.intervalMs);

  return (
    <QueryBoundary query={project}>
      {(data) => <ProjectView project={data} runId={runId} onRunChange={setRunId} />}
    </QueryBoundary>
  );
}

function ProjectView({
  project,
  runId,
  onRunChange,
}: {
  project: Project;
  runId: string | null;
  onRunChange: (runId: string | null) => void;
}) {
  const { t } = useTranslation();
  const saved = (useLocation().state as ProjectPageState | null)?.saved === true;

  return (
    <Stack gap="lg" maw={960}>
      <Anchor component={Link} to="/instructor" size="sm" className="ek-back-link">
        ← {t('projectPage.back')}
      </Anchor>

      <ProjectHeader project={project} />

      {saved && (
        <Notice tone="positive">
          <p>{t('projectPage.saved')}</p>
        </Notice>
      )}

      <GeneratePanel project={project} runId={runId} onRunChange={onRunChange} />
      <ClassListPanel project={project} />
      <SettingsPanel project={project} />
    </Stack>
  );
}

/** Figma frame 23's project header: course, title and state, then the key numbers. */
export function ProjectHeader({ project }: { project: Project }) {
  const { t } = useTranslation();
  const { students, completeProfiles } = project.counts;
  return (
    <header className="ek-project-header">
      <div className="ek-project-heading">
        <span className="ek-card-eyebrow">{project.courseName}</span>
        <Group gap="sm" align="center" wrap="wrap">
          <h1 className="ek-project-title">{project.title}</h1>
          <StatusBadge
            kind={STATE_KIND[project.state]}
            label={t(`instructor.state.${project.state}`)}
          />
        </Group>
        {project.description && (
          <Text size="sm" c="dimmed">
            {project.description}
          </Text>
        )}
      </div>
      <dl className="ek-project-stats" aria-label={t('projectPage.stats.label')}>
        <div>
          <dt>{t('projectPage.stats.students')}</dt>
          <dd>{students}</dd>
        </div>
        <div>
          <dt>{t('projectPage.stats.completeProfiles')}</dt>
          <dd>
            {t('projectPage.stats.completeOf', { complete: completeProfiles, total: students })}
          </dd>
        </div>
        <div>
          <dt>{t('projectPage.stats.teamSize')}</dt>
          <dd>
            {t('projectPage.stats.teamSizeValue', {
              min: project.minTeamSize,
              max: project.maxTeamSize,
            })}
          </dd>
        </div>
        <div>
          <dt>{t('projectPage.stats.lock')}</dt>
          <dd>{lockLine(project.lockAt, t)}</dd>
        </div>
      </dl>
    </header>
  );
}

/** The saved settings in words; Edit Project changes them until publication (REQ-38). */
function SettingsPanel({ project }: { project: Project }) {
  const { t } = useTranslation();
  const editable = project.state !== 'published';
  return (
    <section className="ek-form-section" aria-labelledby="settings-title">
      <Stack gap="sm">
        <Group justify="space-between" align="center" gap="xs">
          <Title order={2} size="h4" id="settings-title">
            {t('projectPage.settings.title')}
          </Title>
          {editable && (
            <ButtonLink to={`/instructor/projects/${project.id}/edit`} kind="secondary" size="sm">
              {t('projectPage.settings.edit')}
            </ButtonLink>
          )}
        </Group>
        <dl className="ek-settings-list">
          <dt>{t('projectPage.settings.lockAt')}</dt>
          <dd>{t('projectPage.settings.istanbul', { date: formatDateTime(project.lockAt) })}</dd>

          <dt>{t('projectPage.settings.skills')}</dt>
          <dd>
            {project.skillRequirements.length === 0 ? (
              t('projectPage.settings.none')
            ) : (
              <List size="sm" spacing={2}>
                {project.skillRequirements.map((s) => (
                  <List.Item key={s.skillId}>
                    {t('projectPage.settings.skillLine', {
                      name: s.name,
                      level: t(`instructor.level.${s.minLevel}`),
                      count: s.membersNeeded,
                    })}
                  </List.Item>
                ))}
              </List>
            )}
          </dd>

          <dt>{t('projectPage.settings.roles')}</dt>
          <dd>
            {project.roleRequirements.length === 0 ? (
              t('projectPage.settings.none')
            ) : (
              <List size="sm" spacing={2}>
                {project.roleRequirements.map((r) => (
                  <List.Item key={r.roleId}>
                    {t('projectPage.settings.roleLine', { name: r.name, count: r.membersNeeded })}
                  </List.Item>
                ))}
              </List>
            )}
          </dd>

          <dt>{t('projectPage.settings.experience')}</dt>
          <dd>
            {t(
              project.experienceRequired
                ? 'projectPage.settings.experienceOn'
                : 'projectPage.settings.experienceOff',
            )}
          </dd>

          <dt>{t('projectPage.settings.sharedHours')}</dt>
          <dd>
            {project.minSharedHours > 0
              ? t('projectPage.settings.sharedHoursValue', { count: project.minSharedHours })
              : t('projectPage.settings.noMinimum')}
          </dd>

          <dt>{t('projectPage.settings.requests')}</dt>
          <dd>
            {project.requestsEnabled
              ? t('projectPage.settings.requestsOn', { max: project.maxLinks ?? '—' })
              : t('projectPage.settings.requestsOff')}
          </dd>
        </dl>
      </Stack>
    </section>
  );
}
