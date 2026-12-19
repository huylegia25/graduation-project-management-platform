import { z } from 'zod'

/** Mirrors the backend limits (auth.dto.ts and password-policy.ts); the backend stays authoritative. */
export const EMAIL_MAX_LENGTH = 254
export const EMAIL_MIN_LENGTH = 3
export const MAX_RAW_PASSWORD_LENGTH = 1024
export const MIN_PASSWORD_LENGTH = 15
export const MAX_PASSWORD_LENGTH = 128

/** Policy length: NFKC-normalized code points, as the backend counts them. */
export function passwordLength(password: string): number {
  return Array.from(password.normalize('NFKC')).length
}

export const loginSchema = z.object({
  // The backend trims and lowercases the email; the password is never altered.
  email: z
    .string()
    .max(EMAIL_MAX_LENGTH, 'Email is too long.')
    .refine((value) => value.trim().length >= EMAIL_MIN_LENGTH, 'Enter your email address.'),
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(MAX_RAW_PASSWORD_LENGTH, 'Password is too long.'),
})

export type LoginValues = z.infer<typeof loginSchema>

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, 'Enter your current password.')
      .max(MAX_RAW_PASSWORD_LENGTH, 'Password is too long.'),
    newPassword: z
      .string()
      .max(MAX_RAW_PASSWORD_LENGTH, 'Password is too long.')
      .refine(
        (value) => passwordLength(value) >= MIN_PASSWORD_LENGTH,
        `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
      )
      .refine(
        (value) => passwordLength(value) <= MAX_PASSWORD_LENGTH,
        `Use at most ${MAX_PASSWORD_LENGTH} characters.`,
      ),
    confirmPassword: z.string(),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The passwords do not match.',
  })

export type ChangePasswordValues = z.infer<typeof changePasswordSchema>
