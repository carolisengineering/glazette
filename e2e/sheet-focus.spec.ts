import type { Page } from '@playwright/test'
import { addPieceWithPhoto, expect, test } from './helpers'

const pageOverflow = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).overflowY)

test('Tab and scrolling stay inside an open sheet', async ({ page }) => {
  await addPieceWithPhoto(page, 'Focus test')
  await page
    .getByRole('link', { name: /Focus test/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Edit piece' })
  await expect(sheet).toBeVisible()
  await expect.poll(() => pageOverflow(page)).toBe('hidden')

  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    await expect(sheet.locator(':focus')).toHaveCount(1)
  }
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Shift+Tab')
    await expect(sheet.locator(':focus')).toHaveCount(1)
  }
  await expect(sheet).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect.poll(() => pageOverflow(page)).toBe('visible')
})
