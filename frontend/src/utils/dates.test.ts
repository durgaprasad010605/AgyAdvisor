import { describe, expect, it, vi } from 'vitest'
import { calendarDates, dateInZone } from './dates'

describe('student calendar', () => {
  it('uses the local day in the student timezone around midnight', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-03T20:00:00Z'))
      expect(dateInZone('Asia/Kolkata').toISOString()).toBe('2026-12-04T00:00:00.000Z')
      expect(dateInZone('America/New_York').toISOString()).toBe('2026-12-03T00:00:00.000Z')
    } finally { vi.useRealTimers() }
  })
  it('keeps Monday-first weeks and includes leap day', () => {
    const date = new Date('2024-02-29T00:00:00Z')
    const week = calendarDates(date, true)
    const month = calendarDates(date, false)
    expect(week).toHaveLength(7)
    expect(week[0].getUTCDate()).toBe(26)
    expect(month[0].toISOString()).toBe('2024-01-29T00:00:00.000Z')
    expect(month.some(day => day.valueOf() === date.valueOf())).toBe(true)
  })
})
