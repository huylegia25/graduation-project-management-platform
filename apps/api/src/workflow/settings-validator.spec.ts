import { describe, expect, it } from 'vitest';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from '../database/seed/workflow-component-definitions.data.js';
import { validateSettings } from './settings-validator.js';

const schemaOf = (key: string) =>
  WORKFLOW_COMPONENT_DEFINITION_SEEDS.find((d) => d.key === key)!
    .settingsSchema;

describe('validateSettings (catalog schemas)', () => {
  it('accepts valid settings for catalog components', () => {
    expect(
      validateSettings(schemaOf('TOPIC_REGISTRATION'), {
        lecturerApprovalRequired: true,
        requireLecturerPreference: false,
      }),
    ).toEqual([]);
    expect(
      validateSettings(schemaOf('PROGRESS_REPORTING'), {
        frequency: 'BIWEEKLY',
        dueDayOfWeek: 5,
        allowLateSubmission: false,
      }),
    ).toEqual([]);
    expect(
      validateSettings(schemaOf('FINAL_DOCUMENT_SUBMISSION'), {
        allowedFileTypes: ['PDF'],
        maxFileSizeMiB: 50,
      }),
    ).toEqual([]);
  });

  it('rejects wrong enum, range, missing and unknown properties', () => {
    const issues = validateSettings(schemaOf('PROGRESS_REPORTING'), {
      frequency: 'MONTHLY',
      dueDayOfWeek: 8,
      extra: true,
    });
    expect(issues).toEqual(
      expect.arrayContaining([
        { path: 'frequency', rule: 'enum' },
        { path: 'dueDayOfWeek', rule: 'maximum' },
        { path: 'allowLateSubmission', rule: 'required' },
        { path: '', rule: 'additionalProperties', clientNamed: true },
      ]),
    );
  });

  it('rejects empty and duplicate arrays, bad items and non-integers', () => {
    const schema = schemaOf('FINAL_DOCUMENT_SUBMISSION');
    const rules = (value: unknown) =>
      validateSettings(schema, value).map((i) => `${i.path}:${i.rule}`);
    expect(rules({ allowedFileTypes: [], maxFileSizeMiB: 20 })).toContain(
      'allowedFileTypes:minItems',
    );
    expect(
      rules({ allowedFileTypes: ['PDF', 'PDF'], maxFileSizeMiB: 20 }),
    ).toContain('allowedFileTypes:uniqueItems');
    expect(rules({ allowedFileTypes: ['EXE'], maxFileSizeMiB: 1.5 })).toEqual(
      expect.arrayContaining([
        'allowedFileTypes.0:enum',
        'maxFileSizeMiB:type',
      ]),
    );
    expect(rules('text')).toEqual([':type']);
  });
});
