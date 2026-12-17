import { expect, it } from 'vitest'
import { password, registrationSchema } from './validation'

it('accepts long passphrases and rejects short or oversized passwords', () => {
  expect(password.safeParse('quiet books on sunny mornings').success).toBe(true)
  expect(password.safeParse('long passphrase ' + '🧑'.repeat(24)).success).toBe(true)
  expect(password.safeParse('abcdefghijk').success).toBe(false)
  expect(password.safeParse('a'.repeat(257)).success).toBe(false)
})

it('rejects invalid phone numbers and mismatched confirmation', () => {
  const input = { name: 'Test Student', phone: '+919876543210', email: 'test@example.net', username: 'test_student', password: 'Academic1234', confirmPassword: 'Academic1234' }
  expect(registrationSchema.safeParse(input).success).toBe(true)
  expect(registrationSchema.safeParse({ ...input, phone: '123', confirmPassword: 'different' }).success).toBe(false)
})
