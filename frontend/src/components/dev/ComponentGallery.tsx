import { useTranslation } from 'react-i18next';
import { AvailabilityGrid } from '../AvailabilityGrid';
import { Button, ButtonLink } from '../Button';
import { CriterionRow } from '../CriterionRow';
import { StatusBadge } from '../StatusBadge';
import { StudentCard } from '../StudentCard';
import { TeamCard } from '../TeamCard';
import type { components } from '../../api/schema';
import './gallery.css';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Sample classmates as the contract sends them (StudentCard). Names are made up. */
const CLASSMATES: components['schemas']['StudentCard'][] = [
  {
    studentId: id(1),
    fullName: 'Malek Demo',
    skills: [
      { skillId: id(11), name: 'Python', level: 'advanced' },
      { skillId: id(12), name: 'SQL', level: 'intermediate' },
    ],
    roles: [{ id: id(21), name: 'Back-End Developer' }],
    sharedHours: 3,
    sharedSlots: [9, 10, 61],
  },
  {
    studentId: id(2),
    fullName: 'Samar Demo',
    skills: [{ skillId: id(13), name: 'Figma', level: 'beginner' }],
    roles: [
      { id: id(22), name: 'UI Designer' },
      { id: id(23), name: 'Tester' },
    ],
    sharedHours: 0,
    sharedSlots: [],
  },
];

/**
 * /dev/components (development only): the shared components with sample data, so Safa and
 * Lina can check them at 360 and 1280, in EN and TR. Names and emails are made up.
 */
export function ComponentGallery() {
  const { t } = useTranslation();
  const g = (key: string) => t(`components.gallery.${key}`);
  const level = {
    advanced: g('levelAdvanced'),
    intermediate: g('levelIntermediate'),
    beginner: g('levelBeginner'),
  };

  return (
    <div className="ek-gallery">
      <header>
        <h1>{g('title')}</h1>
        <p>{g('intro')}</p>
      </header>

      <section aria-labelledby="g-buttons">
        <h2 id="g-buttons">{g('buttons')}</h2>
        <div className="ek-gallery-row">
          <Button>{g('buttonSample')}</Button>
          <Button kind="secondary">{g('buttonSecondary')}</Button>
          <ButtonLink to="/student/profile">{g('buttonLinkSample')}</ButtonLink>
        </div>
      </section>

      <section aria-labelledby="g-team-student">
        <h2 id="g-team-student">{g('teamStudent')}</h2>
        <TeamCard
          number={3}
          subtitle={g('subtitle')}
          action={<Button kind="secondary">{g('copyEmails')}</Button>}
          members={[
            {
              id: '1',
              name: 'Lina Demo',
              isYou: true,
              role: g('roleDesigner'),
              skills: [
                { name: 'Figma', level: level.advanced },
                { name: 'React', level: level.intermediate },
              ],
              email: 'lina.demo@std.medipol.edu.tr',
            },
            {
              id: '2',
              name: 'Malek Demo',
              role: g('roleBackEnd'),
              skills: [{ name: 'Python', level: level.intermediate }],
              email: 'malek.demo@std.medipol.edu.tr',
            },
            {
              id: '3',
              name: 'Samar Demo',
              role: g('roleTester'),
              skills: [{ name: 'Python', level: level.beginner }],
              email: 'samar.demo@std.medipol.edu.tr',
            },
            { id: '4', name: 'Deniz Demo', incomplete: true },
          ]}
          sharedSlots={[9, 10, 11, 61, 62]}
          note={g('note')}
        />
      </section>

      <section aria-labelledby="g-team-instructor">
        <h2 id="g-team-instructor">{g('teamInstructor')}</h2>
        <TeamCard
          number={3}
          subtitle={g('subtitleInstructor')}
          members={[
            { id: '1', name: 'Lina Demo', details: `${g('roleDesigner')} · Figma, React` },
            {
              id: '2',
              name: 'Malek Demo',
              details: `${g('roleBackEnd')} · Python · ${t('components.team.experienced')}`,
            },
            { id: '3', name: 'Samar Demo', details: `${g('roleTester')} · Python` },
            { id: '4', name: 'Deniz Demo', incomplete: true },
          ]}
          sharedSlots={[9, 61]}
        />
      </section>

      <section aria-labelledby="g-student-actions">
        <h2 id="g-student-actions">{g('studentWithActions')}</h2>
        <StudentCard
          student={CLASSMATES[0]}
          status={<StatusBadge kind="info" label={g('statusPending')} />}
          actions={
            <>
              <Button kind="secondary">{g('decline')}</Button>
              <Button>{g('accept')}</Button>
            </>
          }
        />
      </section>

      <section aria-labelledby="g-student-plain">
        <h2 id="g-student-plain">{g('studentPlain')}</h2>
        <StudentCard student={CLASSMATES[1]} />
      </section>

      <section aria-labelledby="g-grid">
        <h2 id="g-grid">{g('gridReadOnly')}</h2>
        <AvailabilityGrid
          label={g('gridLabel')}
          value={[9, 10, 11, 61, 62]}
          readOnly
          totalLabel={(count) => t('components.team.hoursWeek', { count })}
        />
      </section>

      <section aria-labelledby="g-grid-shared">
        <h2 id="g-grid-shared">{g('gridHighlight')}</h2>
        <AvailabilityGrid
          label={g('gridLabelHighlight')}
          value={[9, 10, 11, 61, 62, 63]}
          highlight={[10, 11, 62]}
          readOnly
          totalLabel={(count) => t('components.team.hoursWeek', { count })}
        />
      </section>

      <section aria-labelledby="g-criteria">
        <h2 id="g-criteria">{g('criteria')}</h2>
        <CriterionRow label={g('skillsLabel')} status="covered" reason={g('reasonCovered')} />
        <CriterionRow label={g('skillsLabel')} status="weak" reason={g('reasonWeak')} />
        <CriterionRow label={g('skillsLabel')} status="missing" reason={g('reasonMissing')} />
        <CriterionRow label={g('experienceLabel')} status="met" reason={g('reasonMet')} />
        <CriterionRow label={g('rolesLabel')} status="notMet" reason={g('reasonNotMet')} />
        <CriterionRow
          label={g('hoursLabel')}
          status="notMet"
          hours={{ have: 2, need: 3 }}
          reason={g('reasonHours')}
        />
      </section>
    </div>
  );
}
