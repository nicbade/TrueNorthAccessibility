// Owner-only common issues library (#/common-issues): list, add, edit, remove, autofill, and a viewer
// who must not see the page or the library. Needs a local stack, the app built against it, and Playwright.
// Run: SUPABASE_SECRET_KEY=<secret> SUPABASE_ANON_KEY=<publishable> node supabase/tests/common-issues.e2e.mjs
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4173'
const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET =
  process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY
const PUBLISHABLE = process.env.SUPABASE_ANON_KEY
const DB =
  process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_truenorth-audit-hub'
if (!SECRET || !PUBLISHABLE)
  throw new Error('Set SUPABASE_SECRET_KEY and SUPABASE_ANON_KEY')

const run = Date.now()
const OWNER = `owner-${run}@truenorth.test`
const VIEWER = `client-${run}@truenorth.test`
const PASSWORD = 'test-password-123!'
const MARKER = `Zebra keyboard trap ${run}`
const RENAMED = `Zebra keyboard trap renamed ${run}`
let failures = 0
const expect = (cond, msg) => {
  console.log(cond ? 'PASS' : 'FAIL', msg)
  if (!cond) failures++
}

const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(API, SECRET, opts)
for (const email of [OWNER, VIEWER]) {
  const { error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  })
  if (error) throw error
}
execFileSync('docker', [
  'exec',
  DB,
  'psql',
  '-U',
  'postgres',
  '-qc',
  `select public.make_owner('${OWNER}')`,
])
const api = createClient(API, PUBLISHABLE, opts)
const { error: ownerSignInError } = await api.auth.signInWithPassword({
  email: OWNER,
  password: PASSWORD,
})
if (ownerSignInError) throw ownerSignInError
const project = await api
  .from('projects')
  .insert({ name: `Library check ${run}`, platform: 'Desktop' })
  .select()
  .single()
if (project.error) throw project.error
const pageRow = await api
  .from('pages')
  .insert({ project_id: project.data.id, name: 'Home' })
  .select()
  .single()
if (pageRow.error) throw pageRow.error
await api
  .from('project_viewers')
  .insert({ project_id: project.data.id, email: VIEWER })
const pageUrl = `${BASE}/audit-hub#/projects/${project.data.id}/pages/${pageRow.data.id}`

const browser = await chromium.launch()
async function session(email) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  })
  await ctx.addInitScript(() => localStorage.setItem('tn-theme', 'light'))
  const page = await ctx.newPage()
  page.on('pageerror', (err) => {
    console.log('PAGE ERROR', err.message)
    failures++
  })
  await page.goto(`${BASE}/audit-hub#/common-issues`)
  await page
    .getByRole('button', { name: 'Sign in with a password instead' })
    .click()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  // Let the controlled inputs commit before submit. A click in the same turn can submit empty values.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out' }).waitFor()
  return { ctx, page }
}

const { ctx: ownerCtx, page: owner } = await session(OWNER)
await owner.getByRole('heading', { level: 1, name: 'Common issues' }).waitFor()
expect(
  new URL(owner.url()).hash === '#/common-issues',
  'owner lands on the common issues route',
)
expect(
  (await owner.title()).startsWith('Common issues'),
  'document title names the library',
)
expect(
  (await owner.getByRole('link', { name: 'Common issues', exact: true }).count()) >= 1,
  'owner header links to common issues',
)
const seeded = owner.getByRole('heading', {
  level: 2,
  name: 'The alert messages are not announced to screen reader users.',
})
await seeded.waitFor()
expect((await seeded.count()) === 1, 'owner sees a seeded common issue')
if (process.env.SCREENSHOT_DIR) {
  fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true })
  await owner.screenshot({ path: `${process.env.SCREENSHOT_DIR}/common-issues-owner.png` })
}
const axe = await new AxeBuilder({ page: owner })
  .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
  .analyze()
console.log(`axe [common issues]: ${axe.violations.length} violations`)
for (const violation of axe.violations)
  console.log(
    '  -',
    violation.id,
    violation.nodes.map((node) => node.target.join(' ')).join(' | '),
  )
expect(axe.violations.length === 0, 'common issues page has no axe violations')

const dialog = () => owner.getByRole('dialog')
await owner
  .getByRole('main')
  .getByRole('button', { name: 'Add common issue' })
  .click()
await dialog().getByLabel('Description').fill(MARKER)
await dialog().getByLabel('Fix').fill('Move focus into the dialog.')
await dialog().getByLabel('WCAG success criteria').fill('2.1.2')
await dialog().getByRole('button', { name: 'Add reference' }).click()
await dialog()
  .getByLabel('URL for reference 1')
  .fill('https://www.target.com/help')
await dialog().getByLabel('Label for reference 1').fill('Store help')
await dialog()
  .getByRole('button', { name: 'Add common issue', exact: true })
  .click()
await dialog().getByRole('alert').filter({ hasText: 'target.com' }).waitFor()
expect(
  (await owner.getByRole('heading', { level: 2, name: MARKER }).count()) === 0,
  'target.com reference is not saved',
)
await dialog()
  .getByLabel('URL for reference 1')
  .fill('https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/')
await dialog()
  .getByRole('button', { name: 'Add common issue', exact: true })
  .click()
await owner.getByRole('heading', { level: 2, name: MARKER }).waitFor()
expect(
  (await owner.getByRole('heading', { level: 2, name: MARKER }).count()) === 1,
  'owner can add a common issue',
)

await owner.reload()
await owner.getByRole('heading', { level: 1, name: 'Common issues' }).waitFor()
expect(
  (await owner.getByRole('heading', { level: 2, name: MARKER }).count()) === 1,
  'added common issue survives a refresh',
)

await owner
  .getByRole('button', { name: new RegExp(`Edit .*${MARKER}`) })
  .click()
await owner.getByRole('dialog').getByLabel('Description').fill(RENAMED)
await owner
  .getByRole('dialog')
  .getByRole('button', { name: 'Save common issue' })
  .click()
await owner.getByRole('heading', { level: 2, name: RENAMED }).waitFor()
expect(
  (await owner.getByRole('heading', { level: 2, name: MARKER }).count()) === 0,
  'owner can edit a common issue',
)

await owner.goto(pageUrl)
await owner.getByRole('heading', { level: 1, name: 'Home' }).waitFor()
await owner.getByRole('button', { name: 'Add issue' }).click()
const combo = owner.getByRole('combobox', { name: 'Search common issues' })
await combo.fill('Zebra')
await owner.getByRole('option', { name: new RegExp(RENAMED) }).click()
await owner.getByLabel('Description').waitFor()
expect(
  (await owner.getByLabel('Description').inputValue()) === RENAMED,
  'selecting a common issue fills the new issue form',
)
expect(
  (await owner.getByLabel('Fix').inputValue()) ===
    'Move focus into the dialog.',
  'autofill copies the fix from the library',
)
await owner.getByRole('button', { name: 'Cancel' }).click()

await owner.goto(`${BASE}/audit-hub#/common-issues`)
await owner.getByRole('heading', { level: 2, name: RENAMED }).waitFor()
await owner
  .getByRole('button', { name: new RegExp(`Remove .*${RENAMED}`) })
  .click()
await owner
  .getByRole('dialog')
  .getByRole('button', { name: 'Remove common issue' })
  .click()
await owner
  .getByRole('heading', { level: 2, name: RENAMED })
  .waitFor({ state: 'detached' })
expect(
  (await owner.getByRole('heading', { level: 2, name: RENAMED }).count()) === 0,
  'owner can remove a common issue',
)
await ownerCtx.close()

const { ctx: viewerCtx, page: viewer } = await session(VIEWER)
await viewer.getByRole('heading', { level: 1, name: 'Not found' }).waitFor()
if (process.env.SCREENSHOT_DIR) {
  await viewer.screenshot({ path: `${process.env.SCREENSHOT_DIR}/common-issues-viewer-denied.png` })
}
expect(
  (await viewer.getByRole('link', { name: 'Common issues', exact: true }).count()) === 0,
  'viewer has no common issues link',
)
expect(
  (await viewer.getByRole('button', { name: 'Add common issue' }).count()) ===
    0,
  'viewer cannot add a common issue',
)
const viewerText = await viewer.locator('main').innerText()
expect(
  !viewerText.includes(RENAMED) &&
    !viewerText.includes('The alert messages are not announced'),
  'viewer cannot see the common issues list',
)
await viewer.goto(`${BASE}/audit-hub#/`)
await viewer
  .getByRole('heading', { level: 1, name: 'Audit projects' })
  .waitFor()
expect(
  (await viewer.getByRole('link', { name: 'Common issues', exact: true }).count()) === 0,
  'viewer projects page has no common issues link',
)
await viewerCtx.close()
await browser.close()

console.log(
  failures
    ? `\n${failures} check(s) failed`
    : "\nAll common issue checks passed",
)
process.exit(failures ? 1 : 0)
