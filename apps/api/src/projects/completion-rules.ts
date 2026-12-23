/**
 * Completion eligibility of a project, derived only from the project's immutable workflow
 * snapshot and its recorded activity (Milestone 7).
 *
 * - PROGRESS_REPORTING enabled: at least one report exists and every report is APPROVED
 *   (no submitted or revision-requested report may stay unresolved).
 * - FINAL_DOCUMENT_SUBMISSION enabled: the latest document version is APPROVED.
 * - PROJECT_COMPLETION enabled: its settings add the student confirmation, supervisor
 *   confirmation and recorded evaluation requirements.
 * - PROJECT_COMPLETION disabled: those three requirements do not apply (a project is never
 *   left permanently unfinishable); the report and document rules of enabled components still do.
 */
export const PROJECT_COMPLETION = 'PROJECT_COMPLETION';

export type RequirementKey =
  | 'PROGRESS_REPORTS_APPROVED'
  | 'FINAL_DOCUMENT_APPROVED'
  | 'EVALUATION_RECORDED'
  | 'STUDENT_CONFIRMATIONS'
  | 'SUPERVISOR_CONFIRMATIONS';

export interface CompletionRules {
  /** Whether PROJECT_COMPLETION is enabled in the snapshot. */
  enabled: boolean;
  requireStudentConfirmation: boolean;
  requireSupervisorConfirmation: boolean;
  requireEvaluationRecorded: boolean;
}

export interface Requirement {
  key: RequirementKey;
  met: boolean;
  /** Short English explanation shown next to the requirement (counts only, no personal data). */
  detail: string;
}

export interface CompletionInput {
  components: readonly { key: string; enabled: boolean; settings: unknown }[];
  reportStatuses: readonly string[];
  latestDocumentStatus: string | null;
  hasEvaluation: boolean;
  studentIds: readonly string[];
  supervisorIds: readonly string[];
  confirmedUserIds: ReadonlySet<string>;
}

export function completionRules(
  components: CompletionInput['components'],
): CompletionRules {
  const component = components.find((c) => c.key === PROJECT_COMPLETION);
  const s = (component?.settings ?? {}) as Record<string, unknown>;
  const enabled = component?.enabled === true;
  return {
    enabled,
    requireStudentConfirmation:
      enabled && s.requireStudentConfirmation === true,
    requireSupervisorConfirmation:
      enabled && s.requireSupervisorConfirmation === true,
    requireEvaluationRecorded: enabled && s.requireEvaluationRecorded === true,
  };
}

const enabledKey = (
  components: CompletionInput['components'],
  key: string,
): boolean => components.some((c) => c.key === key && c.enabled);

const countConfirmed = (
  ids: readonly string[],
  confirmed: ReadonlySet<string>,
): string => `${ids.filter((id) => confirmed.has(id)).length} of ${ids.length}`;

/** Work that must be approved before recording an official evaluation. */
export function academicWorkRequirements(
  input: Pick<
    CompletionInput,
    'components' | 'reportStatuses' | 'latestDocumentStatus'
  >,
): Requirement[] {
  const requirements: Requirement[] = [];

  if (enabledKey(input.components, 'PROGRESS_REPORTING')) {
    const approved = input.reportStatuses.filter(
      (s) => s === 'APPROVED',
    ).length;
    requirements.push({
      key: 'PROGRESS_REPORTS_APPROVED',
      met:
        input.reportStatuses.length > 0 &&
        approved === input.reportStatuses.length,
      detail:
        input.reportStatuses.length === 0
          ? 'No progress report has been submitted.'
          : `${approved} of ${input.reportStatuses.length} submitted reports approved.`,
    });
  }
  if (enabledKey(input.components, 'FINAL_DOCUMENT_SUBMISSION')) {
    requirements.push({
      key: 'FINAL_DOCUMENT_APPROVED',
      met: input.latestDocumentStatus === 'APPROVED',
      detail:
        input.latestDocumentStatus === null
          ? 'No final document has been uploaded.'
          : `Latest document version is ${input.latestDocumentStatus}.`,
    });
  }
  return requirements;
}

/** Required work and evaluation before a participant may confirm. */
export function confirmationPrerequisites(
  input: Pick<
    CompletionInput,
    'components' | 'reportStatuses' | 'latestDocumentStatus' | 'hasEvaluation'
  >,
  rules: CompletionRules,
): Requirement[] {
  const requirements = academicWorkRequirements(input);
  if (rules.requireEvaluationRecorded) {
    requirements.push({
      key: 'EVALUATION_RECORDED',
      met: input.hasEvaluation,
      detail: input.hasEvaluation
        ? 'An official evaluation is recorded.'
        : 'No official evaluation is recorded.',
    });
  }
  return requirements;
}

/** Only the requirements that apply to this project's snapshot, each with its current state. */
export function evaluateCompletion(input: CompletionInput): {
  rules: CompletionRules;
  requirements: Requirement[];
  eligible: boolean;
} {
  const rules = completionRules(input.components);
  const requirements = confirmationPrerequisites(input, rules);
  if (rules.requireStudentConfirmation) {
    const met =
      input.studentIds.length > 0 &&
      input.studentIds.every((id) => input.confirmedUserIds.has(id));
    requirements.push({
      key: 'STUDENT_CONFIRMATIONS',
      met,
      detail: `${countConfirmed(input.studentIds, input.confirmedUserIds)} students confirmed.`,
    });
  }
  if (rules.requireSupervisorConfirmation) {
    const met =
      input.supervisorIds.length > 0 &&
      input.supervisorIds.every((id) => input.confirmedUserIds.has(id));
    requirements.push({
      key: 'SUPERVISOR_CONFIRMATIONS',
      met,
      detail: `${countConfirmed(input.supervisorIds, input.confirmedUserIds)} supervisors confirmed.`,
    });
  }
  return {
    rules,
    requirements,
    eligible: requirements.every((r) => r.met),
  };
}
