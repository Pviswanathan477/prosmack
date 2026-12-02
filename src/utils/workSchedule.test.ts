import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskItem, TaskStatus, UserAccount, UserRole, WorkScheduleBlock } from '../types';
import {
  formatDurationLabel,
  formatMinutesToTime,
  formatTime12h,
  formatWeekRangeLabel,
  getWeekDays,
  getWeekEndIso,
  getWeekStartIso,
  normalizeWeeklyScheduleBlocks,
  parseTimeToMinutes,
  resolveScheduleProgressPatch,
  summarizeScheduleProgress,
} from './workSchedule';

const SAMPLE_EMPLOYEES: UserAccount[] = [
  {
    id: 'emp-1',
    name: 'Karthik Raj',
    email: 'karthik@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Design',
    designation: 'UI/UX Designer',
    active: true,
    createdAt: '2026-11-01T09:00:00.000Z',
  },
  {
    id: 'emp-2',
    name: 'Priya Nair',
    email: 'priya@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Engineering',
    designation: 'Full-Stack Developer',
    active: true,
    createdAt: '2026-11-01T09:00:00.000Z',
  },
];

const SAMPLE_TASKS: TaskItem[] = [
  {
    id: 'tsk-1',
    title: 'Landing Page UI',
    description: 'Design Figma screens',
    clientOrProject: 'Acme Corp',
    priority: 'high',
    assignedToId: 'emp-1',
    assignedToName: 'Karthik Raj',
    assignedById: 'dev-1',
    assignedByName: 'Master Developer',
    assignedAt: '2026-12-01T09:00:00.000Z',
    dueDate: '2026-12-05',
    progressPercent: 20,
    status: TaskStatus.IN_PROGRESS,
    attachments: [],
    history: [],
  },
];

test('week date helpers compute Monday-to-Saturday workweek cleanly', () => {
  // 2026-12-02 is Wednesday -> Monday is 2026-11-30, Saturday is 2026-12-05
  assert.equal(getWeekStartIso('2026-12-02'), '2026-11-30');
  assert.equal(getWeekEndIso('2026-12-02'), '2026-12-05');
  const days = getWeekDays('2026-12-02');
  assert.equal(days.length, 6);
  assert.equal(days[0].dayName, 'Monday');
  assert.equal(days[0].date, '2026-11-30');
  assert.equal(days[5].dayName, 'Saturday');
  assert.equal(days[5].date, '2026-12-05');
  assert.ok(formatWeekRangeLabel('2026-12-02').includes('2026'));
});

test('time formatters remain intact for legacy helper compatibility', () => {
  assert.equal(parseTimeToMinutes('09:30'), 570);
  assert.equal(parseTimeToMinutes('25:00'), null);
  assert.equal(formatMinutesToTime(570), '09:30');
  assert.equal(formatTime12h('09:30'), '09:30 AM');
  assert.equal(formatTime12h('14:15'), '02:15 PM');
  assert.equal(formatDurationLabel(90), '1h 30m');
});

test('normalizeWeeklyScheduleBlocks builds day-based Mon-Sat milestones without hourly slots and deduplicates preserved items', () => {
  const preserved: WorkScheduleBlock[] = [
    {
      id: 'sch-done',
      userId: 'emp-1',
      userName: 'Karthik Raj',
      userDesignation: 'UI/UX Designer',
      userDepartment: 'Design',
      taskTitle: 'Kickoff Wireframes',
      clientOrProject: 'Acme Corp',
      date: '2026-11-30',
      weekStart: '2026-11-30',
      weekEnd: '2026-12-05',
      dayOfWeek: 'Monday',
      startTime: '',
      endTime: '',
      durationMinutes: 0,
      priority: 'high',
      status: 'completed',
      progressPercent: 100,
      notes: 'Done',
      aiGenerated: true,
      createdAt: '2026-11-30T04:00:00.000Z',
      updatedAt: '2026-11-30T05:00:00.000Z',
      completedAt: '2026-11-30T05:00:00.000Z',
    },
  ];

  const blocks = normalizeWeeklyScheduleBlocks({
    weekStart: '2026-11-30',
    employees: SAMPLE_EMPLOYEES,
    tasks: SAMPLE_TASKS,
    preservedBlocks: preserved,
    rawBlocks: [
      {
        userId: 'emp-1',
        taskTitle: 'Kickoff Wireframes',
        date: '2026-11-30',
        dayOfWeek: 'Monday',
        priority: 'high',
      },
      {
        userId: 'emp-1',
        taskId: 'tsk-1',
        taskTitle: 'Landing Page UI',
        dayOfWeek: 'Wednesday',
        priority: 'high',
        notes: 'Hero & layout components',
      },
      {
        userId: 'emp-1',
        taskTitle: 'Design QA Review',
        date: '2026-12-04',
        priority: 'medium',
        notes: 'Check spacing and typography',
      },
    ],
  });

  // Duplicate Monday item is skipped; Wednesday and Friday items remain
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].date, '2026-12-02');
  assert.equal(blocks[0].dayOfWeek, 'Wednesday');
  assert.equal(blocks[0].weekStart, '2026-11-30');
  assert.equal(blocks[0].weekEnd, '2026-12-05');
  assert.equal(blocks[0].startTime, '');
  assert.equal(blocks[0].endTime, '');
  assert.equal(blocks[0].durationMinutes, 0);
  assert.equal(blocks[0].taskId, 'tsk-1');
  assert.equal(blocks[1].date, '2026-12-04');
  assert.equal(blocks[1].dayOfWeek, 'Friday');
});

test('resolveScheduleProgressPatch keeps status and progressPercent consistent', () => {
  const base: WorkScheduleBlock = {
    id: 'sch-1',
    userId: 'emp-1',
    userName: 'Karthik Raj',
    userDesignation: 'UI/UX Designer',
    userDepartment: 'Design',
    taskTitle: 'Wireframes',
    clientOrProject: 'Acme Corp',
    date: '2026-12-02',
    weekStart: '2026-11-30',
    weekEnd: '2026-12-05',
    dayOfWeek: 'Wednesday',
    startTime: '',
    endTime: '',
    durationMinutes: 0,
    priority: 'high',
    status: 'scheduled',
    progressPercent: 0,
    notes: '',
    aiGenerated: true,
    createdAt: '2026-12-02T04:00:00.000Z',
    updatedAt: '2026-12-02T04:00:00.000Z',
  };

  const started = resolveScheduleProgressPatch(base, { status: 'in_progress' });
  assert.equal(started.status, 'in_progress');
  assert.equal(started.progressPercent, 50);

  const completed = resolveScheduleProgressPatch(started, { status: 'completed', notes: 'Uploaded to Figma' });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.progressPercent, 100);
  assert.ok(completed.completedAt);
  assert.equal(completed.notes, 'Uploaded to Figma');
});

test('summarizeScheduleProgress computes weekly scheduled days and milestone progress percentages', () => {
  const blocks: WorkScheduleBlock[] = [
    {
      id: 'b1',
      userId: 'emp-1',
      userName: 'Karthik Raj',
      userDesignation: 'UI/UX Designer',
      userDepartment: 'Design',
      taskTitle: 'Milestone 1',
      clientOrProject: 'Acme',
      date: '2026-11-30',
      weekStart: '2026-11-30',
      weekEnd: '2026-12-05',
      dayOfWeek: 'Monday',
      startTime: '',
      endTime: '',
      durationMinutes: 0,
      priority: 'high',
      status: 'completed',
      progressPercent: 100,
      notes: '',
      aiGenerated: true,
      createdAt: '2026-11-30T04:00:00.000Z',
      updatedAt: '2026-11-30T04:00:00.000Z',
    },
    {
      id: 'b2',
      userId: 'emp-1',
      userName: 'Karthik Raj',
      userDesignation: 'UI/UX Designer',
      userDepartment: 'Design',
      taskTitle: 'Milestone 2',
      clientOrProject: 'Acme',
      date: '2026-12-02',
      weekStart: '2026-11-30',
      weekEnd: '2026-12-05',
      dayOfWeek: 'Wednesday',
      startTime: '',
      endTime: '',
      durationMinutes: 0,
      priority: 'medium',
      status: 'in_progress',
      progressPercent: 50,
      notes: '',
      aiGenerated: true,
      createdAt: '2026-11-30T04:00:00.000Z',
      updatedAt: '2026-11-30T04:00:00.000Z',
    },
    {
      id: 'b3',
      userId: 'emp-2',
      userName: 'Priya Nair',
      userDesignation: 'Full-Stack Developer',
      userDepartment: 'Engineering',
      taskTitle: 'Milestone 3',
      clientOrProject: 'Acme',
      date: '2026-12-03',
      weekStart: '2026-11-30',
      weekEnd: '2026-12-05',
      dayOfWeek: 'Thursday',
      startTime: '',
      endTime: '',
      durationMinutes: 0,
      priority: 'high',
      status: 'scheduled',
      progressPercent: 0,
      notes: '',
      aiGenerated: true,
      createdAt: '2026-11-30T04:00:00.000Z',
      updatedAt: '2026-11-30T04:00:00.000Z',
    },
  ];

  const summary = summarizeScheduleProgress(blocks, SAMPLE_EMPLOYEES);
  assert.equal(summary.totalBlocks, 3);
  assert.equal(summary.completedBlocks, 1);
  assert.equal(summary.inProgressBlocks, 1);
  assert.equal(summary.scheduledBlocks, 1);
  assert.equal(summary.scheduledDaysCount, 3);
  assert.equal(summary.overallProgressPercent, 50);
  assert.equal(summary.employees[0].progressPercent, 75);
  assert.equal(summary.employees[0].scheduledDaysCount, 2);
  assert.equal(summary.employees[1].progressPercent, 0);
  assert.equal(summary.employees[1].scheduledDaysCount, 1);
});
