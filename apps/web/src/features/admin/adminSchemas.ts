import { z } from 'zod'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, MAX_RAW_PASSWORD_LENGTH, passwordLength } from '../auth/authSchemas'
import type { ApiResult } from '../auth/authTypes'

const email = z
  .string()
  .trim()
  .min(1, 'Enter an email address.')
  .max(254, 'Email is too long.')
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter a valid email address.')
const fullName = z.string().trim().min(1, 'Enter a full name.').max(255, 'Name is too long.')
const name = z.string().trim().min(1, 'Enter a name.').max(255, 'Name is too long.')
const password = z
  .string()
  .max(MAX_RAW_PASSWORD_LENGTH, 'Password is too long.')
  .refine((v) => passwordLength(v) >= MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .refine((v) => passwordLength(v) <= MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters.`)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.')

export const accountSchema = z.object({ email, fullName, initialPassword: password })

export const lecturerStudentSchema = accountSchema.extend({
  role: z.enum(['LECTURER', 'STUDENT']),
})
export type LecturerStudentValues = z.infer<typeof lecturerStudentSchema>

export const editAccountSchema = z.object({ email, fullName })
export type EditAccountValues = z.infer<typeof editAccountSchema>

export const resetPasswordSchema = z.object({ newPassword: password })
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>

export const universitySchema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/, 'Use lower-case letters, digits and hyphens.'),
  name,
  admin: accountSchema,
})
export type UniversityValues = z.infer<typeof universitySchema>

export const renameSchema = z.object({ name })
export type RenameValues = z.infer<typeof renameSchema>

export const adminAccountSchema = accountSchema
export type AdminAccountValues = z.infer<typeof accountSchema>

export const termSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/, 'Use lower-case letters, digits, . _ and -.'),
    name,
    startDate: date,
    endDate: date,
    status: z.enum(['PLANNED', 'ACTIVE', 'CLOSED']),
  })
  .refine((v) => v.endDate > v.startDate, {
    path: ['endDate'],
    message: 'The end date must be after the start date.',
  })
export type TermValues = z.infer<typeof termSchema>

/** Safe, user-facing text for a failed administration request. */
export function describeFailure(result: Extract<ApiResult<unknown>, { ok: false }>): string {
  if (result.kind === 'network') return 'The server could not be reached. Try again.'
  if (result.kind === 'unauthenticated') return 'Your session has ended. Sign in again.'
  if (result.kind === 'invalid-response') return 'The server returned an unexpected response.'
  if (result.code === 'TERM_DATE_OVERLAP') return 'These dates overlap another academic term at your university.'
  if (result.code === 'TERM_EXPIRED') return 'The academic term has already ended.'
  if (result.code === 'TERM_ACTIVATION_NOT_ALLOWED') return 'Save new terms as Planned. A planned term can be activated only from its start date through its end date.'
  switch (result.status) {
    case 400: {
      const rules = result.details?.flatMap((d) => d.rules) ?? []
      if (rules.includes('minLength') || rules.includes('maxLength')) {
        return 'The password must have 15 to 128 characters.'
      }
      if (rules.length > 0 && rules.some((r) => /password|common|account/i.test(r))) {
        return 'The password is too common or contains account details.'
      }
      return 'Some values are invalid. Check the form and try again.'
    }
    case 403:
      return 'You are not allowed to do this.'
    case 404:
      return 'The record was not found.'
    case 409:
      return 'A record with the same unique value (code or email) already exists.'
    default:
      return 'The request failed. Try again later.'
  }
}
