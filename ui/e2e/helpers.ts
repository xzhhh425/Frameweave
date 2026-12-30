import { expect, Page } from '@playwright/test'

const headers = { 'X-Frameweave': '1' }

export async function start(page: Page, demo = true) {
  const result = await page.request.post('/api/projects', { headers, data: { name: '验收工程', demo } })
  expect(result.ok()).toBeTruthy()
  const { id } = await result.json()
  await page.addInitScript(id => localStorage.setItem('lastProject', id), id)
  await page.goto('/')
  await expect(page.getByText('验收工程', { exact: true })).toBeVisible()
  return id
}

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
