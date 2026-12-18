export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type JsonObject = { readonly [key: string]: JsonValue };

export interface WorkflowComponentDefinitionSeed {
  readonly key: string;
  readonly version: number;
  readonly displayName: string;
  readonly description: string;
  readonly isActive: boolean;
  readonly settingsSchema: JsonObject;
}

const SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema';

/**
 * Version 1 of the predefined workflow component catalog.
 *
 * Every property is required so a project snapshot stores explicit values;
 * `default` is only used to pre-fill configuration forms. Enabling a component
 * for a university is a separate, per-term configuration (Milestone 4):
 * `isActive` only makes a definition selectable. Published definitions are
 * immutable: change them by adding a new version, never by editing this data.
 */
export const WORKFLOW_COMPONENT_DEFINITION_SEEDS: readonly WorkflowComponentDefinitionSeed[] =
  [
    {
      key: 'TOPIC_REGISTRATION',
      version: 1,
      displayName: 'Topic Registration',
      description:
        'Students submit topic registration requests for review before a project is created.',
      isActive: true,
      settingsSchema: {
        $schema: SCHEMA_DIALECT,
        type: 'object',
        additionalProperties: false,
        required: ['lecturerApprovalRequired', 'requireLecturerPreference'],
        properties: {
          lecturerApprovalRequired: {
            type: 'boolean',
            default: true,
            description:
              'Whether lecturer approval is required for a registration request.',
          },
          requireLecturerPreference: {
            type: 'boolean',
            default: true,
            description:
              'Whether the student must name a preferred supervising lecturer.',
          },
        },
      },
    },
    {
      key: 'PROGRESS_REPORTING',
      version: 1,
      displayName: 'Progress Reporting',
      description:
        'Students submit periodic progress reports that supervising lecturers review.',
      isActive: true,
      settingsSchema: {
        $schema: SCHEMA_DIALECT,
        type: 'object',
        additionalProperties: false,
        required: ['frequency', 'dueDayOfWeek', 'allowLateSubmission'],
        properties: {
          frequency: {
            type: 'string',
            enum: ['WEEKLY', 'BIWEEKLY'],
            default: 'WEEKLY',
            description: 'Reporting period length.',
          },
          dueDayOfWeek: {
            type: 'integer',
            minimum: 1,
            maximum: 7,
            description:
              'ISO weekday (1 = Monday ... 7 = Sunday) on which each report is due. No default: each university chooses.',
          },
          allowLateSubmission: {
            type: 'boolean',
            default: false,
            description:
              'Whether a report may still be submitted after its due date (marked late).',
          },
        },
      },
    },
    {
      key: 'FINAL_DOCUMENT_SUBMISSION',
      version: 1,
      displayName: 'Final Document Submission',
      description:
        'Students upload final project documents that supervising lecturers review. Versions are preserved.',
      isActive: true,
      settingsSchema: {
        $schema: SCHEMA_DIALECT,
        type: 'object',
        additionalProperties: false,
        required: ['allowedFileTypes', 'maxFileSizeMiB'],
        properties: {
          allowedFileTypes: {
            type: 'array',
            minItems: 1,
            uniqueItems: true,
            items: { type: 'string', enum: ['PDF', 'DOC', 'DOCX'] },
            default: ['PDF', 'DOCX'],
            description: 'File formats accepted for upload.',
          },
          maxFileSizeMiB: {
            type: 'integer',
            minimum: 1,
            maximum: 50,
            default: 20,
            description: 'Maximum size of a single uploaded file, in MiB.',
          },
        },
      },
    },
    {
      key: 'PROJECT_COMPLETION',
      version: 1,
      displayName: 'Project Completion',
      description:
        'Defines the conditions that must be met before a project can be marked as completed.',
      isActive: true,
      settingsSchema: {
        $schema: SCHEMA_DIALECT,
        type: 'object',
        additionalProperties: false,
        required: [
          'requireStudentConfirmation',
          'requireSupervisorConfirmation',
          'requireEvaluationRecorded',
        ],
        properties: {
          requireStudentConfirmation: {
            type: 'boolean',
            default: true,
            description:
              "Completion requires confirmation from the project's student(s).",
          },
          requireSupervisorConfirmation: {
            type: 'boolean',
            default: true,
            description:
              'Completion requires confirmation from the supervising lecturer(s).',
          },
          requireEvaluationRecorded: {
            type: 'boolean',
            default: false,
            description:
              'Completion requires an official evaluation record in the platform.',
          },
        },
      },
    },
  ];
