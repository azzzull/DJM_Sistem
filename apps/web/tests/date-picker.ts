import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/** Memilih tanggal `yyyy-MM-dd` lewat DatePicker/DateTimePicker bersama (kalender popover). */
export async function pickDate(page: Page, trigger: Locator, value: string, dialogName = 'Pilih tanggal') {
  const [year = 0, month = 1, day = 1] = value.split('-').map(Number)
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: dialogName, exact: true })
  await expect(dialog.getByRole('grid')).toBeVisible()
  const label = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    .format(new Date(year, month - 1, day))
  const target = dialog.getByRole('button', { name: new RegExp('^' + label) })
  const now = await page.evaluate(() => { const today = new Date(); return today.getFullYear() * 12 + today.getMonth() })
  const forward = year * 12 + month - 1 >= now
  for (let step = 0; step < 36 && !(await target.count()); step++) {
    await dialog.getByRole('button', { name: forward ? 'Bulan berikutnya' : 'Bulan sebelumnya' }).click()
  }
  await target.click()
  return dialog
}
