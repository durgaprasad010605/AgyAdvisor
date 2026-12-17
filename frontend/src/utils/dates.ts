export function dateInZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date())
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value)
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')))
}

export function addDays(date: Date, amount: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + amount))
}

export function monday(date: Date) {
  return addDays(date, -((date.getUTCDay() + 6) % 7))
}

export function calendarDates(date: Date, weekly: boolean) {
  const start = monday(weekly ? date : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)))
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
  const weeks = weekly ? 1 : Math.ceil(((last.valueOf() - start.valueOf()) / 86_400_000 + 1) / 7)
  return Array.from({ length: weeks * 7 }, (_, index) => addDays(start, index))
}
