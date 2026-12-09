import type { components } from '../api/schema';

type Schemas = components['schemas'];

// In-memory state of the mock server. It resets on every page reload (and between tests).
// All fixtures are typed with the generated schema types, so a contract change breaks the build here.

export type MockRole = 'student' | 'instructor' | 'none';

export const MOCK_STUDENT: Schemas['User'] = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'student@std.medipol.edu.tr',
  fullName: 'Demo Student',
  role: 'student',
  language: 'en',
};

export const MOCK_INSTRUCTOR: Schemas['User'] = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'instructor@medipol.edu.tr',
  fullName: 'Demo Instructor',
  role: 'instructor',
  language: 'en',
};

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const SKILLS = ['Python', 'JavaScript', 'React', 'SQL', 'Figma', 'Project management', 'Testing'];
const ROLES = [
  'Team Leader',
  'Database Administrator',
  'UI Designer',
  'Front-End Developer',
  'Back-End Developer',
  'Tester',
];

/** One project with everything either list needs; the handler picks the fields by role. */
export interface MockProject {
  id: string;
  title: string;
  courseName: string;
  lockAt: string;
  state: Schemas['ProjectState'];
  studentCount: number;
  findTeammates: Schemas['FindTeammatesState'];
  teamsPublished: boolean;
  profileComplete: boolean;
  /** After the lock: when the profile version this project uses was saved (REQ-13). */
  snapshotSavedAt: string | null;
}

function seedProjects(): MockProject[] {
  return [
    {
      id: uuid(901),
      title: 'Software Engineering Term Project',
      courseName: 'SE 301',
      lockAt: '2026-12-11T20:59:00Z',
      state: 'open',
      studentCount: 48,
      findTeammates: 'open',
      teamsPublished: false,
      profileComplete: false,
      snapshotSavedAt: null,
    },
    {
      id: uuid(902),
      title: 'Databases Group Assignment',
      courseName: 'CS 240',
      lockAt: '2026-12-04T20:59:00Z',
      state: 'locked',
      studentCount: 60,
      findTeammates: 'read_only',
      teamsPublished: false,
      profileComplete: true,
      snapshotSavedAt: '2026-11-18T10:00:00Z',
    },
  ];
}

/** One generation run (GET /generation-runs/{runId}) and how the mock will end it. */
export interface MockRun {
  run: Schemas['GenerationRun'];
  /** Polls still answered "running" before the run ends. */
  pollsLeft: number;
  outcome: 'succeeded' | 'failed';
  /** Project state to return to when the run fails (the draft is kept, REQ-48). */
  previousState: Schemas['ProjectState'];
  /** errorCode of a failed run; SOLVER_ERROR when not set. */
  failCode?: Schemas['ErrorCode'];
}

export interface MockDb {
  session: Schemas['User'] | null;
  skills: Schemas['Skill'][];
  teamRoles: Schemas['TeamRole'][];
  notifications: Schemas['Notification'][];
  projects: MockProject[];
  /** The signed-in student's live profile (GET/PUT /profile). */
  profile: Schemas['Profile'];
  /** Other students on the seeded class lists (Find Teammates, src/mocks/teammates.ts). */
  classmates: MockClassmate[];
  /** Teammate requests of every project, any two students (src/mocks/teammates.ts). */
  teammateRequests: MockTeammateRequest[];
  /** Instructor view of each project (GET /projects/{id}), by id. */
  projectDetails: Record<string, Schemas['ProjectInstructorView']>;
  /** Class list of each project, by id. */
  classLists: Record<string, Schemas['ClassListEntry'][]>;
  /** Idempotency-Key of POST /projects -> id of the project it created (REL-2). */
  createdByKey: Record<string, string>;
  /** Generation runs by id (src/mocks/generation.ts). */
  runs: Record<string, MockRun>;
  /** How many polls a new run answers "running" before it ends. */
  runPolls: number;
  /** Draft or published teams by project id (src/mocks/teams.ts). */
  configurations: Record<string, Schemas['Configuration']>;
  /** The two alternatives of the current draft by project id (src/mocks/alternatives.ts). */
  alternatives: Record<string, Schemas['Configuration'][]>;
  /** Notification id -> the only address that sees it. Seeded notifications have none: everyone sees them. */
  notificationRecipients: Record<string, string>;
  /** D32: the post-commit notification batch fails; the change stays saved (notificationFailed: true). */
  failNotifications: boolean;
  /** The signed-in student's team per published project, when not the default (src/mocks/myTeam.ts). */
  myTeams: Record<string, MockMyTeam>;
}

/** A student's team: its number and the classmates in it (the student is always in it). */
export interface MockMyTeam {
  number: number;
  memberIds: string[];
}

/** A student who has not saved a profile yet: empty lists and nulls (contract: Profile). */
export function emptyProfile(): Schemas['Profile'] {
  return {
    skills: [],
    roles: [],
    hasExperience: null,
    workingPreferences: null,
    slots: [],
    isComplete: false,
    versionNo: null,
    savedAt: null,
  };
}

/** The instructor view of a seeded project: the list fields plus empty requirements. */
function seedDetail(project: MockProject): Schemas['ProjectInstructorView'] {
  // The locked project has requirements, so its generated teams show every criterion.
  const withRequirements = project.id === uuid(902);
  return {
    id: project.id,
    title: project.title,
    courseName: project.courseName,
    description: '',
    minTeamSize: 4,
    maxTeamSize: 5,
    skillRequirements: withRequirements
      ? [
          { skillId: uuid(103), name: 'SQL', minLevel: 'intermediate', membersNeeded: 2 },
          { skillId: uuid(100), name: 'Python', minLevel: 'beginner', membersNeeded: 1 },
        ]
      : [],
    roleRequirements: withRequirements
      ? [
          { roleId: uuid(204), name: 'Back-End Developer', membersNeeded: 1 },
          { roleId: uuid(205), name: 'Tester', membersNeeded: 1 },
        ]
      : [],
    experienceRequired: false,
    minSharedHours: withRequirements ? 3 : 0,
    requestsEnabled: project.findTeammates !== 'off',
    maxLinks: project.findTeammates !== 'off' ? 2 : null,
    lockAt: project.lockAt,
    lockedAt: project.state === 'open' ? null : project.lockAt,
    publishedAt: project.teamsPublished ? project.lockAt : null,
    state: project.state,
    importance: {
      requiredSkills: 'normal',
      experience: 'normal',
      preferredRoles: 'normal',
      sharedHours: 'normal',
    },
    counts: { students: project.studentCount, registered: 0, completeProfiles: 0 },
    createdAt: '2026-11-15T09:00:00Z',
  };
}

function seedNotifications(): Schemas['Notification'][] {
  return [
    {
      id: uuid(801),
      type: 'added_to_project',
      projectId: uuid(901),
      payload: { projectTitle: 'Software Engineering Term Project' },
      createdAt: '2026-11-19T09:00:00Z',
      readAt: null,
    },
    {
      id: uuid(802),
      type: 'request_received',
      projectId: uuid(901),
      payload: {
        projectTitle: 'Software Engineering Term Project',
        otherStudentName: 'Demo Classmate',
      },
      createdAt: '2026-11-20T12:30:00Z',
      readAt: null,
    },
  ];
}

/** A classmate on the class lists: the StudentCard fields plus what only the server knows. */
export interface MockClassmate {
  studentId: string;
  fullName: string;
  skills: Schemas['SkillLevel'][];
  roles: Schemas['TeamRole'][];
  slots: Schemas['Slot'][];
  complete: boolean;
  projectIds: string[];
}

export interface MockTeammateRequest {
  id: string;
  projectId: string;
  senderId: string;
  receiverId: string;
  status: Schemas['RequestStatus'];
  createdAt: string;
  answeredAt: string | null;
}

/** Fictional classmates (no real people). Mert is at the maximum of 2 links on the open project. */
export const CLASSMATE = {
  ayla: uuid(301),
  kerem: uuid(302),
  elif: uuid(303),
  mert: uuid(304),
  zeynep: uuid(305),
  deniz: uuid(306), // no complete profile
} as const;

function seedClassmates(projects: MockProject[]): MockClassmate[] {
  const skill = (i: number, level: Schemas['Level']) => ({
    skillId: uuid(100 + i),
    name: SKILLS[i],
    level,
  });
  const role = (i: number) => ({ id: uuid(200 + i), name: ROLES[i] });
  const projectIds = projects.map((p) => p.id);
  const person = (
    studentId: string,
    fullName: string,
    skills: Schemas['SkillLevel'][],
    roles: Schemas['TeamRole'][],
    slots: number[],
  ): MockClassmate => ({ studentId, fullName, skills, roles, slots, complete: true, projectIds });
  return [
    person(
      CLASSMATE.ayla,
      'Ayla Demir',
      [skill(2, 'advanced'), skill(4, 'intermediate')],
      [role(3), role(2)],
      [14, 15, 16, 62, 63],
    ),
    person(
      CLASSMATE.kerem,
      'Kerem Aydın',
      [skill(0, 'advanced'), skill(3, 'intermediate')],
      [role(4), role(1)],
      [14, 34, 35, 88],
    ),
    person(
      CLASSMATE.elif,
      'Elif Şahin',
      [skill(6, 'intermediate'), skill(1, 'beginner')],
      [role(5)],
      [62, 63, 105],
    ),
    person(CLASSMATE.mert, 'Mert Kaya', [skill(5, 'advanced')], [role(0)], [15, 16, 132]),
    person(CLASSMATE.zeynep, 'Zeynep Arslan', [skill(3, 'advanced')], [role(1)], [88, 89]),
    { ...person(CLASSMATE.deniz, 'Deniz Çelik', [], [], []), complete: false },
  ];
}

/** Requests with the signed-in student in every status (open project 901, locked project 902). */
type Status = Schemas['RequestStatus'];

function seedTeammateRequests(): MockTeammateRequest[] {
  const me = MOCK_STUDENT.id;
  const open = uuid(901);
  const locked = uuid(902);
  const row = (
    n: number,
    projectId: string,
    senderId: string,
    receiverId: string,
    status: Status,
  ) => ({
    id: uuid(n),
    projectId,
    senderId,
    receiverId,
    status,
    createdAt: `2026-11-2${n % 10}T09:00:00Z`,
    answeredAt: status === 'pending' ? null : `2026-11-2${n % 10}T15:00:00Z`,
  });
  return [
    row(401, open, CLASSMATE.ayla, me, 'pending'),
    row(402, open, me, CLASSMATE.elif, 'declined'),
    row(403, open, me, CLASSMATE.zeynep, 'cancelled'),
    row(404, open, CLASSMATE.kerem, me, 'withdrawn'), // D12: the instructor lowered the maximum
    row(405, open, CLASSMATE.mert, CLASSMATE.zeynep, 'accepted'),
    row(406, open, CLASSMATE.elif, CLASSMATE.mert, 'pending'),
    row(407, locked, me, CLASSMATE.ayla, 'accepted'),
    row(408, locked, CLASSMATE.kerem, me, 'expired'), // pending at the lock date
  ];
}

export function userForRole(role: MockRole): Schemas['User'] | null {
  if (role === 'student') return { ...MOCK_STUDENT };
  if (role === 'instructor') return { ...MOCK_INSTRUCTOR };
  return null;
}

export function createMockDb(role: MockRole): MockDb {
  const projects = seedProjects();
  return {
    session: userForRole(role),
    skills: SKILLS.map((name, i) => ({ id: uuid(100 + i), name })),
    teamRoles: ROLES.map((name, i) => ({ id: uuid(200 + i), name })),
    notifications: seedNotifications(),
    projects,
    classmates: seedClassmates(projects),
    teammateRequests: seedTeammateRequests(),
    projectDetails: Object.fromEntries(projects.map((p) => [p.id, seedDetail(p)])),
    classLists: Object.fromEntries(projects.map((p) => [p.id, []])),
    createdByKey: {},
    runs: {},
    runPolls: 3,
    configurations: {},
    alternatives: {},
    notificationRecipients: {},
    failNotifications: false,
    myTeams: {},
    profile: emptyProfile(),
  };
}

export function parseMockRole(value: string | undefined): MockRole {
  return value === 'instructor' || value === 'none' ? value : 'student';
}

export let db: MockDb = createMockDb('student');

/** Starts a fresh mock world with the given person already logged in (or nobody). */
export function resetMockDb(role: MockRole): void {
  db = createMockDb(role);
}

let counter = 1000;
export const nextId = () => uuid(++counter);
