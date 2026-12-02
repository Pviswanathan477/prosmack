import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyAttendanceCalendar,
  generateAttendanceCalendarCsv,
  parseMonthKey,
  shiftMonthKey,
} from './attendanceCalendar';
import { AttendanceLog, UserAccount, UserRole } from '../types';

const mockUsers: UserAccount[] = [
  {
    id: 'emp-1',
    name: 'Arun Prakash',
    email: 'arun@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Creative',
    designation: 'Senior Designer',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'emp-2',
    name: 'Kavya Natarajan',
    email: 'kavya@prosmack',
    role: UserRole.EMPLOYEE,
    department: 'Strategy',
    designation: 'Brand Strategist',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const mockLogs: AttendanceLog[] = [
  {
    id: 'att-1',
    userId: 'emp-1',
    userName: 'Arun Prakash',
    date: '2026-11-02',
    loginTime: '2026-11-02T09:00:00Z',
    logoffTime: '2026-11-02T18:00:00Z',
    durationMinutes: 540,
    status: 'completed',
    workMode: 'office',
  },
  {
    id: 'att-2',
    userId: 'emp-2',
    userName: 'Kavya Natarajan',
    date: '2026-11-02',
    loginTime: '2026-11-02T09:30:00Z',
    logoffTime: '2026-11-02T17:30:00Z',
    durationMinutes: 480,
    status: 'completed',
    workMode: 'remote',
  },
  {
    id: 'att-3',
    userId: 'emp-1',
    userName: 'Arun Prakash',
    date: '2026-11-03',
    loginTime: '2026-11-03T09:00:00Z',
    logoffTime: '2026-11-03T13:00:00Z',
    durationMinutes: 240,
    status: 'completed',
    workMode: 'office',
  },
  {
    id: 'att-4',
    userId: 'emp-1',
    userName: 'Arun Prakash',
    date: '2026-11-04',
    loginTime: '2026-11-04T09:00:00Z',
    durationMinutes: 180,
    status: 'active',
    workMode: 'field',
  },
];

test('parseMonthKey and shiftMonthKey handle year boundaries', () => {
  assert.deepEqual(parseMonthKey('2026-11'), { year: 2026, month: 11 });
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01');
  assert.equal(shiftMonthKey('2026-01', -1), '2025-12');
});

test('buildMonthlyAttendanceCalendar builds 7-column grid and computes team attendance statuses', () => {
  const report = buildMonthlyAttendanceCalendar({
    year: 2026,
    month: 11,
    attendanceLogs: mockLogs,
    users: mockUsers,
    selectedEmployeeId: 'all',
    referenceDate: new Date(2026, 10, 4, 15, 0, 0), // Nov 4, 2026
  });

  assert.equal(report.cells.length % 7, 0);
  const nov2 = report.cells.find((c) => c.date === '2026-11-02');
  const nov3 = report.cells.find((c) => c.date === '2026-11-03');
  const nov4 = report.cells.find((c) => c.date === '2026-11-04');
  const nov5 = report.cells.find((c) => c.date === '2026-11-05');

  assert.equal(nov2?.status, 'present');
  assert.equal(nov2?.presentEmployeeCount, 2);
  assert.equal(nov3?.status, 'half_day'); // 1 of 2 attended (partial)
  assert.equal(nov4?.status, 'active'); // active shift today
  assert.equal(nov5?.status, 'future');
  assert.equal(report.workingDaysElapsed, 3); // Nov 2, 3, 4 (Nov 1 is Sunday)
  assert.equal(report.employeeSummary.length, 2);
  assert.equal(report.employeeSummary[0].presentDays, 1);
  assert.equal(report.employeeSummary[0].halfDays, 1);
  assert.equal(report.employeeSummary[0].activeDays, 1);
  assert.equal(report.employeeSummary[1].absentDays, 2);
});

test('buildMonthlyAttendanceCalendar filters correctly to a single employee', () => {
  const report = buildMonthlyAttendanceCalendar({
    year: 2026,
    month: 11,
    attendanceLogs: mockLogs,
    users: mockUsers,
    selectedEmployeeId: 'emp-2',
    referenceDate: new Date(2026, 10, 4, 15, 0, 0),
  });

  assert.equal(report.employeeSummary.length, 1);
  assert.equal(report.employeeSummary[0].userId, 'emp-2');
  assert.equal(report.cells.find((c) => c.date === '2026-11-02')?.status, 'present');
  assert.equal(report.cells.find((c) => c.date === '2026-11-03')?.status, 'absent');
  assert.equal(report.cells.find((c) => c.date === '2026-11-04')?.status, 'absent');
  assert.equal(report.totalHours, 8);
});

test('generateAttendanceCalendarCsv includes summary and neutralizes formula injection', () => {
  const riskyUsers: UserAccount[] = [
    { ...mockUsers[0], name: '=SUM(A1:A5)' },
  ];
  const report = buildMonthlyAttendanceCalendar({
    year: 2026,
    month: 11,
    attendanceLogs: mockLogs.filter((l) => l.userId === 'emp-1'),
    users: riskyUsers,
    selectedEmployeeId: 'all',
    referenceDate: new Date(2026, 10, 4, 15, 0, 0),
  });
  const csv = generateAttendanceCalendarCsv(report);
  assert.ok(csv.includes('MONTHLY_SUMMARY'));
  assert.ok(csv.includes('CALENDAR_DAY'));
  assert.ok(csv.includes("\"'=SUM(A1:A5)\""));
});
