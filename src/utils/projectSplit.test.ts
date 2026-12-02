import test from 'node:test';
import assert from 'node:assert/strict';
import { UserAccount, UserRole } from '../types';
import {
  buildEveryoneTaskPayloads,
  getActiveEmployees,
  matchEmployeeByRole,
  normalizeAiSplitPlan,
} from './projectSplit';

const MOCK_USERS: UserAccount[] = [
  {
    id: 'usr-admin',
    name: 'Admin Lead',
    email: 'admin@prosmack',
    role: UserRole.ADMIN,
    department: 'Management',
    designation: 'Operations Manager',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'emp-design',
    name: 'Karthik Raj',
    email: 'karthik@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Design',
    designation: 'Senior Graphic & UI Designer',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'emp-dev',
    name: 'Priya Nair',
    email: 'priya@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Engineering',
    designation: 'Full-Stack Web Developer',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'emp-video',
    name: 'Arun Kumar',
    email: 'arun@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Video Production',
    designation: 'Video Editor & Motion Designer',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'emp-inactive',
    name: 'Former Member',
    email: 'old@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Content',
    designation: 'Copywriter',
    active: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

test('getActiveEmployees excludes admins and suspended employees', () => {
  const active = getActiveEmployees(MOCK_USERS);
  assert.deepEqual(
    active.map((u) => u.id),
    ['emp-design', 'emp-dev', 'emp-video']
  );
});

test('matchEmployeeByRole resolves exact IDs, names, and designation/department overlap', () => {
  const active = getActiveEmployees(MOCK_USERS);
  assert.equal(matchEmployeeByRole('emp-dev', 'Developer', active)?.id, 'emp-dev');
  assert.equal(matchEmployeeByRole('Karthik Raj', 'UI Designer', active)?.id, 'emp-design');
  assert.equal(matchEmployeeByRole('', 'Motion Video Editor', active)?.id, 'emp-video');
  assert.equal(matchEmployeeByRole('', 'Legal Compliance Attorney', active), null);
});

test('normalizeAiSplitPlan maps valid subtasks to matched employees and moves unmatched roles to unfilledRoles', () => {
  const active = getActiveEmployees(MOCK_USERS);
  const plan = normalizeAiSplitPlan(
    {
      projectSummary: 'Website redesign and promo reel launch.',
      requiredRoles: ['UI Designer', 'Web Developer', 'SEO Copywriter'],
      subtasks: [
        {
          title: 'Design homepage wireframes & brand UI kit',
          description: 'Create desktop and mobile Figma screens.',
          requiredRole: 'UI Designer',
          assignedToId: 'emp-design',
          priority: 'high',
          dueDate: '2026-12-05',
          rationale: 'Matches Senior Graphic & UI Designer role.',
        },
        {
          title: 'Implement responsive frontend and API integration',
          description: 'Build production landing pages.',
          requiredRole: 'Web Developer',
          assignedToId: 'Priya Nair',
          priority: 'high',
          dueDate: 'bad-date',
          rationale: 'Matches Full-Stack Web Developer.',
        },
        {
          title: 'Write legal privacy policy & compliance docs',
          description: 'Draft GDPR and IT Act terms.',
          requiredRole: 'Legal Counsel',
          assignedToId: '',
          priority: 'low',
          dueDate: '2026-12-06',
          rationale: 'Specialized legal review.',
        },
      ],
      unfilledRoles: [],
    },
    active,
    '2026-12-07',
    'medium',
    'gemini-3.1-flash-lite'
  );

  assert.equal(plan.subtasks.length, 2);
  assert.equal(plan.subtasks[0].assignedToId, 'emp-design');
  assert.equal(plan.subtasks[1].assignedToId, 'emp-dev');
  assert.equal(plan.subtasks[1].dueDate, '2026-12-07'); // fell back on invalid date
  assert.equal(plan.unfilledRoles.length, 1);
  assert.equal(plan.unfilledRoles[0].role, 'Legal Counsel');
});

test('buildEveryoneTaskPayloads generates one task payload per active employee', () => {
  const active = getActiveEmployees(MOCK_USERS);
  const payloads = buildEveryoneTaskPayloads(
    {
      title: 'Monthly Brand Standup Prep',
      description: 'Prepare portfolio slides before 4 PM.',
      clientOrProject: 'Internal',
      priority: 'medium',
      dueDate: '2026-12-04',
    },
    active
  );
  assert.equal(payloads.length, 3);
  assert.deepEqual(
    payloads.map((p) => p.assignedToId),
    ['emp-design', 'emp-dev', 'emp-video']
  );
});
