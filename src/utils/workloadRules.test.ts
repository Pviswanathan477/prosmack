import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskItem, TaskStatus, UserAccount, UserRole } from '../types';
import {
  canAssignProjectToEmployee,
  evaluateEmployeeNoonAlert,
  getEmployeeProjectLoad,
  getIdleEmployees,
  getLeadershipAlertRecipients,
  isLeadershipAlertRecipient,
  MAX_ACTIVE_PROJECTS_PER_EMPLOYEE,
} from './workloadRules';

const USERS: UserAccount[] = [
  {
    id: 'dev-1',
    name: 'Master Developer',
    email: 'dev@prosmack',
    role: UserRole.DEVELOPER,
    department: 'Platform',
    designation: 'Master Controller',
    active: true,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'adm-1',
    name: 'Priya Admin',
    email: 'admin@prosmack',
    role: UserRole.ADMIN,
    department: 'Operations',
    designation: 'Operations Admin',
    active: true,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'mgr-1',
    name: 'Vikram Rao',
    email: 'vikram@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Delivery',
    designation: 'Team Manager',
    active: true,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'lead-1',
    name: 'Meera Nair',
    email: 'meera@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Design',
    designation: 'Team Lead',
    active: true,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'emp-1',
    name: 'Aarav Patel',
    email: 'aarav@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Design',
    designation: 'UI/UX Designer',
    active: true,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'emp-2',
    name: 'Diya Sen',
    email: 'diya@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Engineering',
    designation: 'Frontend Developer',
    active: true,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
];

function makeTask(partial: Partial<TaskItem> & { id: string; assignedToId: string }): TaskItem {
  return {
    title: 'Sample Deliverable',
    description: 'Details',
    clientOrProject: 'Alpha Project',
    priority: 'high',
    assignedToName: 'Aarav Patel',
    assignedById: 'adm-1',
    assignedByName: 'Priya Admin',
    assignedAt: '2026-12-01T09:00:00.000Z',
    dueDate: '2026-12-05',
    progressPercent: 10,
    status: TaskStatus.IN_PROGRESS,
    attachments: [],
    history: [],
    ...partial,
  };
}

test('enforces maximum of 3 active projects per employee (blocks 4th distinct project)', () => {
  assert.equal(MAX_ACTIVE_PROJECTS_PER_EMPLOYEE, 3);

  const twoProjects: TaskItem[] = [
    makeTask({ id: 't1', assignedToId: 'emp-1', clientOrProject: 'Alpha Brand', status: TaskStatus.ASSIGNED }),
    makeTask({ id: 't2', assignedToId: 'emp-1', clientOrProject: 'Beta Mobile', status: TaskStatus.IN_PROGRESS }),
    // Submitted & Approved tasks should NOT count toward active working load
    makeTask({ id: 't3', assignedToId: 'emp-1', clientOrProject: 'Old Finished', status: TaskStatus.SUBMITTED }),
    makeTask({ id: 't4', assignedToId: 'emp-1', clientOrProject: 'Cleared Site', status: TaskStatus.APPROVED }),
  ];

  // 3rd distinct project MUST now be allowed
  const thirdAllowed = canAssignProjectToEmployee({
    userId: 'emp-1',
    userName: 'Aarav Patel',
    clientOrProject: 'Gamma Portal',
    taskTitle: 'Build Portal',
    tasks: twoProjects,
  });
  assert.equal(thirdAllowed.allowed, true);

  const threeProjects: TaskItem[] = [
    ...twoProjects,
    makeTask({ id: 't5', assignedToId: 'emp-1', clientOrProject: 'Gamma Portal', status: TaskStatus.ASSIGNED }),
  ];

  const load = getEmployeeProjectLoad('emp-1', threeProjects);
  assert.equal(load.activeProjectCount, 3);
  assert.equal(load.isAtLimit, true);
  assert.equal(load.isIdle, false);

  // 4th distinct project MUST be blocked
  const fourthCheck = canAssignProjectToEmployee({
    userId: 'emp-1',
    userName: 'Aarav Patel',
    clientOrProject: 'Delta Campaign',
    taskTitle: 'Launch Assets',
    tasks: threeProjects,
  });
  assert.equal(fourthCheck.allowed, false);
  assert.match(fourthCheck.reason || '', /at most 3 active projects/i);

  // Another subtask on an already-assigned active project is allowed
  const sameProjectCheck = canAssignProjectToEmployee({
    userId: 'emp-1',
    userName: 'Aarav Patel',
    clientOrProject: 'Alpha Brand',
    taskTitle: 'Social Kit',
    tasks: threeProjects,
  });
  assert.equal(sameProjectCheck.allowed, true);

  // Generic client fallback uses task title so distinct untitled projects are still capped at 3
  const genericTasks: TaskItem[] = [
    makeTask({ id: 'g1', assignedToId: 'emp-2', clientOrProject: 'Prosmack Client', title: 'Project One' }),
    makeTask({ id: 'g2', assignedToId: 'emp-2', clientOrProject: 'Prosmack Client', title: 'Project Two' }),
    makeTask({ id: 'g3', assignedToId: 'emp-2', clientOrProject: 'Prosmack Client', title: 'Project Three' }),
  ];
  const genericFourth = canAssignProjectToEmployee({
    userId: 'emp-2',
    userName: 'Diya Sen',
    clientOrProject: 'Prosmack Client',
    taskTitle: 'Project Four',
    tasks: genericTasks,
  });
  assert.equal(genericFourth.allowed, false);
});

test('identifies Team Manager, Team Lead, Admin, and Developer as leadership alert recipients', () => {
  assert.equal(isLeadershipAlertRecipient(USERS[0]), true); // Developer
  assert.equal(isLeadershipAlertRecipient(USERS[1]), true); // Admin
  assert.equal(isLeadershipAlertRecipient(USERS[2]), true); // Team Manager
  assert.equal(isLeadershipAlertRecipient(USERS[3]), true); // Team Lead
  assert.equal(isLeadershipAlertRecipient(USERS[4]), false); // Regular UI/UX Designer

  const recipients = getLeadershipAlertRecipients(USERS, 'emp-1');
  assert.deepEqual(
    recipients.map((u) => u.id),
    ['dev-1', 'adm-1', 'mgr-1', 'lead-1']
  );

  // Excludes the employee themselves if a Team Lead finishes all work
  const recipientsExcludingLead = getLeadershipAlertRecipients(USERS, 'lead-1');
  assert.deepEqual(
    recipientsExcludingLead.map((u) => u.id),
    ['dev-1', 'adm-1', 'mgr-1']
  );
});

test('getIdleEmployees returns active employees with zero active working projects', () => {
  const tasks: TaskItem[] = [
    makeTask({ id: 't1', assignedToId: 'emp-1', clientOrProject: 'Alpha', status: TaskStatus.SUBMITTED }),
    makeTask({ id: 't2', assignedToId: 'emp-2', clientOrProject: 'Beta', status: TaskStatus.IN_PROGRESS }),
  ];

  const idle = getIdleEmployees(USERS, tasks);
  // emp-1 (submitted only), mgr-1, and lead-1 have 0 active working projects; emp-2 is busy
  assert.equal(idle.some((u) => u.id === 'emp-1'), true);
  assert.equal(idle.some((u) => u.id === 'emp-2'), false);
  assert.equal(idle.some((u) => u.id === 'adm-1'), false);
});

test('evaluateEmployeeNoonAlert triggers at/after 12:00 PM local time and deduplicates per day', () => {
  // UTC 06:00 with IST offset (-330) => 11:30 AM local (before noon)
  const beforeNoon = evaluateEmployeeNoonAlert({
    userId: 'emp-1',
    dailyReports: [],
    now: new Date('2026-12-01T06:00:00.000Z'),
    tzOffsetMinutes: -330,
  });
  assert.equal(beforeNoon.isDueNow, false);
  assert.equal(beforeNoon.shouldAlert, false);

  // UTC 06:30 with IST offset (-330) => 12:00 PM local (at noon)
  const atNoon = evaluateEmployeeNoonAlert({
    userId: 'emp-1',
    dailyReports: [],
    now: new Date('2026-12-01T06:30:00.000Z'),
    tzOffsetMinutes: -330,
  });
  assert.equal(atNoon.isDueNow, true);
  assert.equal(atNoon.shouldAlert, true);
  assert.equal(atNoon.todayIso, '2026-12-01');
  assert.equal(atNoon.dedupeKey, 'noon-reminder:emp-1:2026-12-01');

  // Already alerted today -> shouldAlert false, isDueNow still true
  const alreadyAlerted = evaluateEmployeeNoonAlert({
    userId: 'emp-1',
    dailyReports: [],
    existingAlertRelatedIds: [atNoon.dedupeKey],
    now: new Date('2026-12-01T07:00:00.000Z'),
    tzOffsetMinutes: -330,
  });
  assert.equal(alreadyAlerted.isDueNow, true);
  assert.equal(alreadyAlerted.shouldAlert, false);

  // Submitted today's report -> neither due nor alerting
  const submitted = evaluateEmployeeNoonAlert({
    userId: 'emp-1',
    dailyReports: [{ userId: 'emp-1', date: '2026-12-01' }],
    now: new Date('2026-12-01T07:00:00.000Z'),
    tzOffsetMinutes: -330,
  });
  assert.equal(submitted.hasSubmittedToday, true);
  assert.equal(submitted.isDueNow, false);
  assert.equal(submitted.shouldAlert, false);
});
