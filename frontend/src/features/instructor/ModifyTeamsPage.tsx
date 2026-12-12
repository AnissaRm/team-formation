import { Center, Checkbox, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { errorMessage, hasErrorCode, useIdempotencyKey, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { currentLanguage } from '../../i18n';
import { Button, StatusBadge, initialsOf, type StatusKind } from '../../components';
import { projectKey, useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import {
  criterionRows,
  operationFor,
  previewChange,
  saveChange,
  type ChangePreview,
  type Operation,
  type Selection,
} from './modify';
import { nameOf } from './publish';
import { teamsKey, useTeams, type Configuration, type Team, type TeamMember } from './teams';
import { TeamsHeader } from './TeamsPage';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];

/**
 * Modify Teams (SRS 3.2, REQ-58 – 62; design Figure 4.8 "Edit teams"). Select a student, then a
 * team (move or place) or a student of another team (swap); drag and drop does the same. The
 * server previews the change, nothing is saved until "Save change".
 */
export function ModifyTeamsPage() {
  const { id = '' } = useParams();
  const project = useInstructorProject(id);
  return <QueryBoundary query={project}>{(data) => <ModifyView project={data} />}</QueryBoundary>;
}

function ModifyView({ project }: { project: Project }) {
  const { t } = useTranslation();
  const teams = useTeams(project.id);
  const published = project.state === 'published';
  // After a save there is nothing left to lose: "Back to teams" (review on #90).
  const [saved, setSaved] = useState(false);
  const teamsPath = `/instructor/projects/${project.id}/teams`;

  let body;
  if (teams.isPending) {
    body = (
      <Center p="md" role="status" aria-live="polite">
        <Loader size="sm" aria-label={t('common.status.loading')} />
      </Center>
    );
  } else if (teams.isError) {
    // 2a: no teams, or loading failed; nothing changes.
    const noDraft = hasErrorCode(teams.error, 'NO_DRAFT');
    body = (
      <Notice tone="negative">
        <p>{noDraft ? t('modifyPage.noDraft') : errorMessage(teams.error)}</p>
        <Group>
          {noDraft ? (
            <ButtonLink to={`/instructor/projects/${project.id}`} kind="secondary" size="sm">
              {t('teamsPage.noDraft.action')}
            </ButtonLink>
          ) : (
            <Button size="compact-sm" kind="secondary" onClick={() => void teams.refetch()}>
              {t('common.status.retry')}
            </Button>
          )}
        </Group>
      </Notice>
    );
  } else {
    body = <Editor project={project} configuration={teams.data} onSavedChange={setSaved} />;
  }

  return (
    <Stack gap="lg" maw={1100}>
      <TeamsHeader project={project} configuration={teams.data} />
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <div>
          <Title order={2} size="h3">
            {t(published ? 'teamsPage.actions.modify' : 'teamsPage.actions.edit')}
          </Title>
          <Text size="sm" c="dimmed">
            {t(published ? 'modifyPage.subtitlePublished' : 'modifyPage.subtitle')}
          </Text>
        </div>
        <ButtonLink to={teamsPath} kind="secondary">
          {t(saved ? 'modifyPage.back' : 'modifyPage.exit')}
        </ButtonLink>
      </Group>
      {body}
    </Stack>
  );
}

interface Pending {
  operation: Operation;
  preview: ChangePreview;
}

function Editor({
  project,
  configuration,
  onSavedChange,
}: {
  project: Project;
  configuration: Configuration;
  /** true after a save, false again as soon as a new change is previewed. */
  onSavedChange: (saved: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Selection | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  // After a save: 'notified', or D32 'notNotified' (saved, but the notifications failed).
  const [saved, setSaved] = useState<'notified' | 'notNotified' | null>(null);
  const [idempotencyKey, renewKey] = useIdempotencyKey();
  const published = configuration.kind === 'published';

  const reloadTeams = () => {
    void queryClient.invalidateQueries({ queryKey: teamsKey(project.id), exact: true });
  };
  const discard = () => {
    setPending(null);
    setSelected(null);
    setAcknowledged(false);
  };

  const preview = useMutation({
    meta: { silent: true },
    mutationFn: (operation: Operation) =>
      previewChange(project.id, operation, configuration.revision),
    onMutate: () => {
      setSaved(null);
      onSavedChange(false);
    },
    onSuccess: (result, operation) => {
      renewKey(); // a new change: a new key (made when the preview opens)
      setAcknowledged(false);
      setPending({ operation, preview: result });
    },
    onError: (error) => {
      setSelected(null);
      if (hasErrorCode(error, 'STALE_REVISION')) reloadTeams();
    },
  });

  const save = useMutation({
    meta: { silent: true },
    mutationFn: (p: Pending) =>
      saveChange(project.id, p.operation, p.preview.baseRevision, acknowledged, idempotencyKey),
    onSuccess: ({ notificationFailed, ...result }) => {
      queryClient.setQueryData(teamsKey(project.id), result);
      void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
      void queryClient.invalidateQueries({
        queryKey: ['projects', project.id, 'publication-check'],
      });
      discard();
      setSaved(notificationFailed ? 'notNotified' : 'notified');
      onSavedChange(true);
    },
    onError: (error) => {
      // 8a: the teams changed meanwhile (409 STALE_REVISION, or 409 WARNINGS_NOT_ACKNOWLEDGED
      // when the box was ticked: the warnings changed), or the change is no longer possible
      // (422 INVALID_CHANGE). The preview and the tick are out of date: clear both, reload the
      // teams and start again from step 2 (part 3 review, frame 27 8a).
      if (
        hasErrorCode(error, 'STALE_REVISION') ||
        hasErrorCode(error, 'WARNINGS_NOT_ACKNOWLEDGED') ||
        hasErrorCode(error, 'INVALID_CHANGE')
      ) {
        discard();
        reloadTeams();
      }
      // 8b: anything else keeps the preview; Save again uses the same key, so it is saved once.
    },
  });

  const busy = preview.isPending || save.isPending;

  const choose = (target: { teamId: string; member?: TeamMember }) => {
    if (!selected || busy) return;
    const operation = operationFor(selected, target);
    if (operation) preview.mutate(operation);
  };

  const select = (member: TeamMember, teamId: string | null) => {
    if (busy) return;
    if (pending) return; // one change at a time: save or undo first
    if (selected?.member.entryId === member.entryId) setSelected(null);
    else if (selected && teamId !== null && selected.teamId !== null && selected.teamId !== teamId)
      choose({ teamId, member }); // a student of another team: swap
    else setSelected({ member, teamId });
  };

  // Drag and drop: the same operations as the clicks above.
  const onDragStart = (member: TeamMember, teamId: string | null) => () => {
    if (!pending && !busy) setSelected({ member, teamId });
  };
  const allowDrop = (event: DragEvent) => {
    if (selected && !pending) event.preventDefault();
  };
  const dropOn = (target: { teamId: string; member?: TeamMember }) => (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    choose(target);
  };

  const unplaced = configuration.unplacedEntries;
  const error = preview.error ?? save.error;

  return (
    <Stack gap="md">
      {saved === 'notNotified' && (
        <Notice tone="caution" title={t('modifyPage.savedNotNotified.title')}>
          <p>{t('modifyPage.savedNotNotified.body')}</p>
        </Notice>
      )}
      {saved === 'notified' && (
        <Notice tone="positive">
          <p>{t(published ? 'modifyPage.savedPublished' : 'modifyPage.saved')}</p>
        </Notice>
      )}
      {error && (preview.isError || save.isError) && (
        <Notice
          tone="negative"
          title={t(save.isError ? 'modifyPage.notSaved' : 'modifyPage.noPreview')}
        >
          <p>{errorMessage(error)}</p>
        </Notice>
      )}

      {unplaced.length > 0 && (
        <div className="ek-notice ek-unplaced" data-tone="negative" role="alert">
          <p>
            <strong>
              {t('modifyPage.unplaced.title', {
                count: unplaced.length,
                names: unplaced.map(nameOf).join(', '),
              })}
            </strong>{' '}
            {t('modifyPage.unplaced.body', { count: unplaced.length })}
          </p>
          <ul className="ek-member-list ek-member-list-inline">
            {unplaced.map((m) => (
              <li key={m.entryId}>
                <MemberButton
                  member={m}
                  selected={selected?.member.entryId === m.entryId}
                  disabled={!!pending || busy}
                  onClick={() => select(m, null)}
                  onDragStart={onDragStart(m, null)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {selected && !pending && (
        <p className="ek-modify-hint" role="status">
          {t(selected.teamId === null ? 'modifyPage.hintPlace' : 'modifyPage.hint', {
            name: nameOf(selected.member),
          })}
        </p>
      )}

      <ul className="ek-modify-grid" aria-label={t('modifyPage.teams')}>
        {configuration.teams.map((team) => {
          const target = selected !== null && !pending && selected.teamId !== team.id;
          return (
            <li
              key={team.id}
              className="ek-modify-team"
              data-target={target || undefined}
              onDragOver={allowDrop}
              onDrop={dropOn({ teamId: team.id })}
            >
              <section aria-label={t('teamsPage.teamTitle', { number: team.number })}>
                <Group justify="space-between" className="ek-modify-team-head">
                  <span className="ek-check-title">
                    {t('teamsPage.teamTitle', { number: team.number })}
                  </span>
                  <Text size="sm" c="dimmed">
                    {t('modifyPage.members', { count: team.members.length })}
                  </Text>
                </Group>
                <ul className="ek-member-list">
                  {team.members.map((m) => (
                    <li
                      key={m.entryId}
                      onDragOver={allowDrop}
                      onDrop={dropOn({ teamId: team.id, member: m })}
                    >
                      <MemberButton
                        member={m}
                        selected={selected?.member.entryId === m.entryId}
                        disabled={!!pending || busy}
                        onClick={() => select(m, team.id)}
                        onDragStart={onDragStart(m, team.id)}
                      />
                    </li>
                  ))}
                </ul>
                {target && (
                  <Button
                    kind="secondary"
                    size="compact-sm"
                    className="ek-drop-here"
                    disabled={busy}
                    onClick={() => choose({ teamId: team.id })}
                  >
                    {t(selected.teamId === null ? 'modifyPage.placeHere' : 'modifyPage.moveHere', {
                      name: nameOf(selected.member),
                      number: team.number,
                    })}
                  </Button>
                )}
              </section>
            </li>
          );
        })}
      </ul>

      {preview.isPending && (
        <Center p="md" role="status" aria-live="polite">
          <Loader size="sm" aria-label={t('modifyPage.previewing')} />
        </Center>
      )}

      {pending && (
        <PreviewPanel
          configuration={configuration}
          pending={pending}
          acknowledged={acknowledged}
          onAcknowledge={setAcknowledged}
          saving={save.isPending}
          onUndo={discard}
          onSave={() => save.mutate(pending)}
        />
      )}
    </Stack>
  );
}

function MemberButton({
  member,
  selected,
  disabled,
  onClick,
  onDragStart,
}: {
  member: TeamMember;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  onDragStart: () => void;
}) {
  const { t } = useTranslation();
  const name = nameOf(member);
  return (
    <button
      type="button"
      className="ek-member-button"
      aria-pressed={selected}
      disabled={disabled}
      draggable={!disabled}
      onClick={onClick}
      onDragStart={onDragStart}
    >
      <span className="ek-avatar" aria-hidden="true">
        {initialsOf(member.fullName ?? member.email, currentLanguage())}
      </span>
      <span className="ek-member-name">{name}</span>
      {member.profileIncomplete && (
        // The fixed label as a pill (icon + label), as on the Teams draft (review on #61).
        <StatusBadge kind="caution" label={t('teamsPage.profileIncomplete')} />
      )}
    </button>
  );
}

const ROW_KIND: Record<string, StatusKind> = {
  met: 'positive',
  covered: 'positive',
  weak: 'caution',
  missing: 'negative',
  notMet: 'negative',
  tooSmall: 'negative',
  tooBig: 'negative',
};

function PreviewPanel({
  configuration,
  pending,
  acknowledged,
  onAcknowledge,
  saving,
  onUndo,
  onSave,
}: {
  configuration: Configuration;
  pending: Pending;
  acknowledged: boolean;
  onAcknowledge: (value: boolean) => void;
  saving: boolean;
  onUndo: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const { operation, preview } = pending;
  const hasWarnings = preview.warnings.length > 0;
  const panel = useRef<HTMLElement>(null);
  // The preview opens below the teams: bring it into view (and focus) for the next step.
  useEffect(() => {
    panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    panel.current?.focus({ preventScroll: true });
  }, [preview]);
  const before = (team: Team) =>
    configuration.teams.find((x) => x.id === team.id)?.members.length ?? team.members.length;
  const title = changeTitle(operation, configuration, t);

  return (
    <section className="ek-panel" aria-label={title} ref={panel} tabIndex={-1}>
      <Group justify="space-between" className="ek-panel-title-row">
        <h3 className="ek-panel-title">{title}</h3>
        <Text size="sm" c="dimmed">
          {t('modifyPage.preview.notSaved')}
        </Text>
      </Group>
      <div className="ek-preview-grid">
        {preview.changedTeams.map((team) => (
          <section
            key={team.id}
            className="ek-preview-team"
            aria-label={t('modifyPage.preview.team', { number: team.number })}
          >
            <Group justify="space-between" className="ek-modify-team-head">
              <span className="ek-check-title">
                {t('teamsPage.teamTitle', { number: team.number })}
              </span>
              <Text size="sm" c="dimmed">
                {t('modifyPage.preview.size', { before: before(team), count: team.members.length })}
              </Text>
            </Group>
            <ul className="ek-check-list">
              {criterionRows(team).map((row) => (
                <li key={row.key} className="ek-check-row">
                  <span>{t(`modifyPage.criteria.${row.key}`)}</span>
                  <StatusBadge
                    kind={ROW_KIND[row.status]}
                    label={
                      row.status === 'tooSmall' || row.status === 'tooBig'
                        ? t(`modifyPage.preview.${row.status}`)
                        : t(`components.criterion.${row.status}`)
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {preview.unplacedEntries.length > 0 && (
        <Text size="sm" className="ek-preview-unplaced">
          {t('modifyPage.preview.stillUnplaced', {
            count: preview.unplacedEntries.length,
            names: preview.unplacedEntries.map(nameOf).join(', '),
          })}
        </Text>
      )}
      <div className="ek-publish-confirm ek-preview-footer">
        {hasWarnings ? (
          <Checkbox
            checked={acknowledged}
            onChange={(event) => onAcknowledge(event.currentTarget.checked)}
            label={t('modifyPage.preview.acknowledge')}
          />
        ) : (
          <span />
        )}
        <Group gap="sm">
          <Button kind="ghost" onClick={onUndo} disabled={saving}>
            {t('modifyPage.preview.undo')}
          </Button>
          <Button onClick={onSave} loading={saving} disabled={hasWarnings && !acknowledged}>
            {t('modifyPage.preview.save')}
          </Button>
        </Group>
      </div>
    </section>
  );
}

function changeTitle(operation: Operation, configuration: Configuration, t: TFunction): string {
  const everyone = [
    ...configuration.teams.flatMap((team) => team.members),
    ...configuration.unplacedEntries,
  ];
  const name = (entryId: string) => {
    const m = everyone.find((x) => x.entryId === entryId);
    return m ? nameOf(m) : '';
  };
  const teamNumber = (teamId: string) => configuration.teams.find((x) => x.id === teamId)?.number;
  switch (operation.type) {
    case 'move':
      return t('modifyPage.preview.move', {
        name: name(operation.entryId),
        number: teamNumber(operation.toTeamId),
      });
    case 'place':
      return t('modifyPage.preview.place', {
        name: name(operation.entryId),
        number: teamNumber(operation.toTeamId),
      });
    case 'swap':
      return t('modifyPage.preview.swap', {
        a: name(operation.entryIdA),
        b: name(operation.entryIdB),
      });
  }
}
