import { describe, expect, it } from 'vitest';
import {
  evaluateCompletion,
  type CompletionInput,
} from '../src/projects/completion-rules.js';

const completion = (
  enabled: boolean,
  student: boolean,
  evaluation: boolean,
) => ({
  key: 'PROJECT_COMPLETION',
  enabled,
  settings: {
    requireStudentConfirmation: student,
    requireSupervisorConfirmation: student,
    requireEvaluationRecorded: evaluation,
  },
});
const input = (over: Partial<CompletionInput>): CompletionInput => ({
  components: [],
  reportStatuses: [],
  latestDocumentStatus: null,
  hasEvaluation: false,
  studentIds: ['s1'],
  supervisorIds: ['l1'],
  confirmedUserIds: new Set<string>(),
  ...over,
});

describe('evaluateCompletion', () => {
  it('has nothing to satisfy when no component is enabled', () => {
    expect(evaluateCompletion(input({})).eligible).toBe(true);
  });

  it('ignores completion flags while PROJECT_COMPLETION is disabled', () => {
    const result = evaluateCompletion(
      input({ components: [completion(false, true, true)] }),
    );
    expect(result.requirements).toHaveLength(0);
    expect(result.eligible).toBe(true);
  });

  it('requires approved reports, an approved document, evaluation and all confirmations', () => {
    const components = [
      { key: 'PROGRESS_REPORTING', enabled: true, settings: {} },
      { key: 'FINAL_DOCUMENT_SUBMISSION', enabled: true, settings: {} },
      completion(true, true, true),
    ];
    expect(evaluateCompletion(input({ components })).eligible).toBe(false);
    const ok = input({
      components,
      reportStatuses: ['APPROVED'],
      latestDocumentStatus: 'APPROVED',
      hasEvaluation: true,
      confirmedUserIds: new Set(['s1', 'l1']),
    });
    expect(evaluateCompletion(ok).eligible).toBe(true);
    expect(
      evaluateCompletion({ ...ok, reportStatuses: ['APPROVED', 'SUBMITTED'] })
        .eligible,
    ).toBe(false);
    expect(
      evaluateCompletion({ ...ok, confirmedUserIds: new Set(['s1']) }).eligible,
    ).toBe(false);
  });
});
