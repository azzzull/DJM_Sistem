import { TZDate } from '@daypicker/react'
import { format } from 'date-fns'
import { id as locale } from 'date-fns/locale/id'

export const workshopTimeZone = 'Asia/Jakarta'

export function dateTimeInZone(timeZone: string, now = new Date()) {
  return TZDate.tz(timeZone, now.getTime())
}

export function formatDateTime(date: Date, display = false) {
  return format(date, display ? 'd MMM yyyy, HH:mm' : "yyyy-MM-dd'T'HH:mm", { locale })
}

export function withClockTime(day: Date, hour: string, minute: string, timeZone: string) {
  if (!/^\d{1,2}$/.test(hour) || Number(hour) > 23 ||
      !/^\d{1,2}$/.test(minute) || Number(minute) > 59) return null
  const result = dateTimeInZone(timeZone, day)
  result.setHours(Number(hour), Number(minute), 0, 0)
  return result
}
