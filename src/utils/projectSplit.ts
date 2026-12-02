import { TaskItem, UserAccount, UserRole } from '../types.js';
import { canAssignProjectToEmployee, MAX_ACTIVE_PROJECTS_PER_EMPLOYEE } from './workloadRules.js';

export const ASSIGN_EVERYONE_VALUE = '__ALL_EMPLOYEES__';
export const ASSIGN_AI_AUTO_SPLIT_VALUE = '__AI_AUTO_SPLIT__';

export interface ProjectSplitSubtask {
  id: string;
  title: string;
  description: string;
  requiredRole: string;
  assignedToId: string;
  assignedToName: string;
  assignedToDesignation: string;
  assignedToDepartment: string;
  priority: 'high' | 'medium' | 'low';
  dueDate: string;
  rationale: string;
}

export interface UnfilledProjectRole {
  role: string;
  reason: string;
  suggestedDeliverable: string;
}

export interface ProjectSplitPlan {
  projectSummary: string;
  requiredRoles: string[];
  subtasks: ProjectSplitSubtask[];
  unfilledRoles: UnfilledProjectRole[];
  model?: string;
}

export interface RawAiSplitSubtask {
  title?: unknown;
  description?: unknown;
  requiredRole?: unknown;
  assignedToId?: unknown;
  priority?: unknown;
  dueDate?: unknown;
  rationale?: unknown;
}

export interface RawAiSplitResponse {
  projectSummary?: unknown;
  requiredRoles?: unknown;
  subtasks?: unknown;
  unfilledRoles?: unknown;
}

export function getActiveEmployees(users: UserAccount[]): UserAccount[] {
  return users.filter((u) => u.role === UserRole.EMPLOYEE && u.active !== false);
}

function tokenizeRole(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['and', 'the', 'for', 'with', 'senior', 'junior', 'lead', 'team', 'member'].includes(w));
}

export function matchEmployeeByRole(
  candidateIdOrRole: string,
  requiredRole: string,
  employees: UserAccount[]
): UserAccount | null {
  if (employees.length === 0) return null;

  const cleanId = candidateIdOrRole.trim();
  if (cleanId) {
    const exactById = employees.find((e) => e.id === cleanId);
    if (exactById) return exactById;

    const exactByName = employees.find(
      (e) => e.name.trim().toLowerCase() === cleanId.toLowerCase()
    );
    if (exactByName) return exactByName;
  }

  const targetTokens = new Set(tokenizeRole(`${requiredRole} ${cleanId}`));
  if (targetTokens.size === 0) return null;

  let bestEmployee: UserAccount | null = null;
  let bestScore = 0;

  for (const emp of employees) {
    const empTokens = tokenizeRole(`${emp.designation} ${emp.department}`);
    let score = 0;
    for (const token of empTokens) {
      if (targetTokens.has(token)) {
        score += 3;
      } else {
        for (const target of targetTokens) {
          if (target.length >= 4 && token.length >= 4 && (token.includes(target) || target.includes(token))) {
            score += 2;
          }
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestEmployee = emp;
    }
  }

  return bestScore > 0 ? bestEmployee : null;
}

export function normalizeAiSplitPlan(
  raw: RawAiSplitResponse,
  activeEmployees: UserAccount[],
  fallbackDueDate: string,
  fallbackPriority: 'high' | 'medium' | 'low',
  model?: string,
  existingTasks: TaskItem[] = [],
  projectName = ''
): ProjectSplitPlan {
  const projectSummary =
    typeof raw.projectSummary === 'string' && raw.projectSummary.trim()
      ? raw.projectSummary.trim().slice(0, 500)
      : 'Project analyzed and divided into role-specific deliverables.';

  const requiredRoles = Array.isArray(raw.requiredRoles)
    ? Array.from(
        new Set(
          raw.requiredRoles
            .map((r) => String(r ?? '').trim())
            .filter(Boolean)
        )
      ).slice(0, 12)
    : [];

  const unfilledRoles: UnfilledProjectRole[] = Array.isArray(raw.unfilledRoles)
    ? raw.unfilledRoles
        .map((item) => {
          const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            role: String(obj.role ?? '').trim().slice(0, 80),
            reason: String(obj.reason ?? '').trim().slice(0, 260),
            suggestedDeliverable: String(obj.suggestedDeliverable ?? '').trim().slice(0, 260),
          };
        })
        .filter((u) => u.role.length > 0)
    : [];

  // Only employees who have capacity for this project (< 3 active projects, max 2)
  const eligibleEmployees = activeEmployees.filter((emp) =>
    canAssignProjectToEmployee({
      userId: emp.id,
      userName: emp.name,
      clientOrProject: projectName,
      taskTitle: projectName,
      tasks: existingTasks,
    }).allowed
  );

  const rawSubtasks = Array.isArray(raw.subtasks) ? (raw.subtasks as RawAiSplitSubtask[]) : [];
  const subtasks: ProjectSplitSubtask[] = [];

  for (let i = 0; i < rawSubtasks.length; i++) {
    const item = rawSubtasks[i];
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title ?? '').trim().slice(0, 140);
    if (!title) continue;

    const description =
      String(item.description ?? '').trim().slice(0, 1000) ||
      'Execute assigned role deliverable and upload final files.';
    const requiredRole = String(item.requiredRole ?? '').trim().slice(0, 80) || 'Project Specialist';
    const rawAssigned = String(item.assignedToId ?? '').trim();
    const matched = matchEmployeeByRole(rawAssigned, requiredRole, eligibleEmployees);

    const priorityRaw = String(item.priority ?? '').toLowerCase();
    const priority: 'high' | 'medium' | 'low' =
      priorityRaw === 'high' || priorityRaw === 'medium' || priorityRaw === 'low'
        ? priorityRaw
        : fallbackPriority;

    const dueRaw = String(item.dueDate ?? '').trim();
    const todayIso = new Date().toISOString().slice(0, 10);
    const dueDate =
      /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) && dueRaw >= todayIso && dueRaw <= fallbackDueDate
        ? dueRaw
        : fallbackDueDate;
    const rationale = String(item.rationale ?? '').trim().slice(0, 260);

    if (!matched) {
      const cappedMatch = matchEmployeeByRole(rawAssigned, requiredRole, activeEmployees);
      const capReason = cappedMatch
        ? `${cappedMatch.name} already has ${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} active projects (project limit reached).`
        : rationale || 'No active employee matches this required role.';
      if (!unfilledRoles.some((u) => u.role.toLowerCase() === requiredRole.toLowerCase())) {
        unfilledRoles.push({
          role: requiredRole,
          reason: capReason,
          suggestedDeliverable: title,
        });
      }
      continue;
    }

    subtasks.push({
      id: `split-${i + 1}`,
      title,
      description,
      requiredRole,
      assignedToId: matched.id,
      assignedToName: matched.name,
      assignedToDesignation: matched.designation,
      assignedToDepartment: matched.department,
      priority,
      dueDate,
      rationale: rationale || `Matched to ${matched.designation} (${matched.department}).`,
    });
  }

  return {
    projectSummary,
    requiredRoles:
      requiredRoles.length > 0
        ? requiredRoles
        : Array.from(new Set(subtasks.map((s) => s.requiredRole))),
    subtasks,
    unfilledRoles,
    model,
  };
}

export function buildEveryoneTaskPayloads(
  input: {
    title: string;
    description: string;
    clientOrProject: string;
    priority: 'high' | 'medium' | 'low';
    dueDate: string;
  },
  activeEmployees: UserAccount[]
): Array<{
  title: string;
  description: string;
  clientOrProject: string;
  priority: 'high' | 'medium' | 'low';
  dueDate: string;
  assignedToId: string;
  assignedToName: string;
}> {
  return activeEmployees.map((emp) => ({
    title: input.title.trim().slice(0, 140),
    description: input.description.trim().slice(0, 1200) || 'Complete assigned deliverable and upload proof.',
    clientOrProject: input.clientOrProject.trim().slice(0, 100) || 'Prosmack Client',
    priority: input.priority,
    dueDate: input.dueDate,
    assignedToId: emp.id,
    assignedToName: emp.name,
  }));
}
