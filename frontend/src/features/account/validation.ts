import { z } from 'zod'

export const name = z.string().trim().min(1, 'Enter your full name').max(120)
export const phone = z.string().trim().regex(/^\+?[1-9][0-9]{7,14}$/, 'Enter 8 to 15 digits, with an optional country code prefix (+)')
export const email = z.string().trim().email('Enter a valid email address').max(254)
export const username = z.string().trim().regex(/^[a-zA-Z0-9_]{3,32}$/, 'Use 3–32 letters, numbers or underscores')
export const password = z.string().max(256, 'This password is too long')
  .refine(value => value.trim().length > 0 && [...value].length >= 12, 'Use at least 12 characters')
export const personalSchema = z.object({ name, phone, email, username })
export const registrationSchema = personalSchema.extend({ password, confirmPassword: z.string() }).refine(data => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Passwords must match' })
export const loginSchema = z.object({ identifier: z.string().trim().min(1, 'Enter your username or email').max(254), password: z.string().min(1, 'Enter your password').max(256) })
export const resetPasswordSchema = z.object({ password, confirmPassword: z.string() }).refine(data => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Passwords must match' })
export const passwordChangeSchema = z.object({ currentPassword: loginSchema.shape.password, password, confirmPassword: z.string() }).refine(data => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Passwords must match' })

export function strength(value: string) {
  const characters = [...value]
  return [characters.length >= 12, characters.length >= 16, new Set(characters).size >= 8, /\S+\s+\S+\s+\S+/u.test(value) || /[^\p{L}\p{N}\s]/u.test(value)].filter(Boolean).length
}
