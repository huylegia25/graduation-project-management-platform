import { authSession } from '../auth/sessionManager'
import type { ApiResult } from '../auth/authTypes'
import { getOne, mutate } from '../admin/adminApi'

/** Contracts mirrored from apps/api/src/projects (progress reports and final documents). */
export type SubmissionStatus = 'SUBMITTED' | 'REVISION_REQUESTED' | 'APPROVED'
export type PeriodState = 'OPEN' | 'OVERDUE' | 'MISSED' | SubmissionStatus

export interface ReviewInfo {
  decision: 'APPROVED' | 'REVISION_REQUESTED'
  feedback: string | null
  createdAt: string
  reviewer: { id: string; fullName: string }
}

export interface ReportVersion {
  versionNumber: number
  content: string
  isLate: boolean
  submittedAt: string
  submittedBy: { id: string; fullName: string }
  review: ReviewInfo | null
}

export interface ReportRecord {
  id: string
  periodNumber: number
  status: SubmissionStatus
  currentVersion: number
  versions: ReportVersion[]
}

export interface PeriodRecord {
  number: number
  start: string
  end: string
  dueAt: string
  state: PeriodState
  canSubmit: boolean
  canReview: boolean
  report: ReportRecord | null
}

export interface ProgressRecord {
  rules: { frequency: 'WEEKLY' | 'BIWEEKLY'; dueDayOfWeek: number; allowLateSubmission: boolean }
  readOnly: boolean
  periods: PeriodRecord[]
}

export interface DocumentRecord {
  id: string
  versionNumber: number
  originalFilename: string
  fileType: string
  sizeBytes: number
  sha256: string
  status: SubmissionStatus
  uploadedBy: { id: string; fullName: string }
  createdAt: string
  review: ReviewInfo | null
  canReview: boolean
}

export interface DocumentsRecord {
  rules: {
    allowedFileTypes: string[]
    maxFileSizeMiB: number
    snapshotMaxFileSizeMiB: number
    environmentMaxFileSizeMiB: number | null
  }
  readOnly: boolean
  canUpload: boolean
  documents: DocumentRecord[]
}

export interface EvaluationRecord {
  versionNumber: number
  defenseDate: string
  result: string
  comments: string | null
  recordedBy: { id: string; fullName: string }
  createdAt: string
}

export interface CompletionRecord {
  projectStatus: string
  readOnly: boolean
  completedAt: string | null
  completedBy: { id: string; fullName: string } | null
  requirements: { key: string; met: boolean; detail: string }[]
  eligible: boolean
  evaluation: EvaluationRecord | null
  evaluationHistory: EvaluationRecord[]
  confirmations: { userId: string; fullName: string; role: 'STUDENT' | 'LECTURER'; confirmedAt: string | null }[]
  canEvaluate: boolean
  evaluationBlockedReason?: string | null
  canConfirm: boolean
  confirmationBlockedReason?: string | null
  canComplete: boolean
  graduated: boolean
}

const base = (projectId: string) => `/projects/${projectId}`

export const activitiesApi = {
  progress: (projectId: string) => getOne<ProgressRecord>(`${base(projectId)}/progress-reports`),
  submitReport: (projectId: string, periodNumber: number, content: string) =>
    mutate('POST', `${base(projectId)}/progress-reports`, { periodNumber, content }),
  reviewReport: (projectId: string, reportId: string, body: unknown) =>
    mutate('POST', `${base(projectId)}/progress-reports/${reportId}/review`, body),
  completion: (projectId: string) => getOne<CompletionRecord>(`${base(projectId)}/completion`),
  recordEvaluation: (projectId: string, body: { defenseDate: string; result: string; comments?: string }) =>
    mutate('POST', `${base(projectId)}/evaluations`, body),
  confirmCompletion: (projectId: string) => mutate('POST', `${base(projectId)}/completion/confirm`),
  completeProject: (projectId: string) => mutate('POST', `${base(projectId)}/complete`),
  documents: (projectId: string) => getOne<DocumentsRecord>(`${base(projectId)}/documents`),
  upload: (projectId: string, file: File): Promise<ApiResult<unknown>> =>
    authSession.request(
      `/api/v1${base(projectId)}/documents?filename=${encodeURIComponent(file.name)}`,
      { method: 'POST', rawBody: file },
    ),
  reviewDocument: (projectId: string, documentId: string, body: unknown) =>
    mutate('POST', `${base(projectId)}/documents/${documentId}/review`, body),
  async download(projectId: string, documentId: string): Promise<ApiResult<Blob>> {
    const result = await authSession.request(
      `/api/v1${base(projectId)}/documents/${documentId}/download`,
      { method: 'GET', responseType: 'blob' },
    )
    if (!result.ok) return result
    return result.data instanceof Blob
      ? { ok: true, status: result.status, data: result.data }
      : { ok: false, kind: 'invalid-response' }
  },
}
