// End-to-end check of the project manager role: an owner makes a viewer a project manager from Viewer access;
// the manager sees Viewer access on that project only, can invite and remove viewers there, never sees content
// edit controls, and is refused when they try to escalate with direct API calls from their browser session.
// Needs a local stack (`supabase start`), the app built against it and served on HUB_URL (see
// sign-in-link-scanner.e2e.mjs) and Playwright + @supabase/supabase-js.
// Run: SUPABASE_SECRET_KEY=<secret key> SUPABASE_ANON_KEY=<publishable key> node supabase/tests/project-manager.e2e.mjs
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4173'
const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const PUBLISHABLE = process.env.SUPABASE_ANON_KEY
const DB = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_truenorth-audit-hub'
const SHOTS = process.env.SCREENSHOT_DIR
const VIDEO = process.env.VIDEO_DIR
if (!SECRET || !PUBLISHABLE) throw new Error('Set SUPABASE_SECRET_KEY and SUPABASE_ANON_KEY')
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

const run = Date.now()
const OWNER = `owner-${run}@truenorth.test`
const PM = `pm-${run}@truenorth.test`
const CO_PM = `second-manager-${run}@truenorth.test`
const NEW_VIEWER = `new-viewer-${run}@truenorth.test`
const PASSWORD = 'test-password-123!'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
let violations = 0
const expect = (cond, msg) => {
  console.log(cond ? 'PASS' : 'FAIL', msg)
  if (!cond) failures++
}
const psql = (sql) => execFileSync('docker', ['exec', DB, 'psql', '-U', 'postgres', '-tAc', sql], { encoding: 'utf8' }).trim()
const roleOf = (projectId, email) =>
  psql(`select coalesce((select role from public.project_viewers where project_id = '${projectId}' and email = '${email}'), 'none')`)

// ─── Seed ───
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(API, SECRET, opts)
for (const email of [OWNER, PM]) {
  const { error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
  if (error) throw error
}
psql(`select public.make_owner('${OWNER}')`)
const api = createClient(API, PUBLISHABLE, opts)
await api.auth.signInWithPassword({ email: OWNER, password: PASSWORD })
const one = async (q) => {
  const { data, error } = await q
  if (error) throw error
  return data
}
const managed = await one(api.from('projects').insert({ name: `Acme Storefront ${run}` }).select().single())
const other = await one(api.from('projects').insert({ name: `Globex Portal ${run}` }).select().single())
const home = await one(api.from('pages').insert({ project_id: managed.id, name: 'Home' }).select().single())
await one(
  api.from('issues').insert({ project_id: managed.id, page_id: home.id, number: 1, description: 'Carousel cannot be paused' }),
)
await one(api.from('project_viewers').insert({ project_id: managed.id, email: PM }))
await one(api.from('project_viewers').insert({ project_id: other.id, email: PM }))
const projectUrl = (p) => `${BASE}/audit-hub#/projects/${p.id}`

// ─── Browser helpers ───
const browser = await chromium.launch()
const size = { width: 1280, height: 900 }
async function session(email) {
  const ctx = await browser.newContext({ viewport: size, ...(VIDEO ? { recordVideo: { dir: VIDEO, size } } : {}) })
  await ctx.addInitScript(() => {
    localStorage.setItem('tn-theme', 'light')
    window.addEventListener('DOMContentLoaded', () => {
      const c = document.createElement('div')
      c.style.cssText =
        'position:fixed;z-index:2147483647;pointer-events:none;width:18px;height:18px;border-radius:50%;background:rgba(220,38,38,.55);border:2px solid #fff;box-shadow:0 0 0 1px #000;transform:translate(-50%,-50%);left:-50px;top:-50px'
      document.documentElement.appendChild(c)
      addEventListener('mousemove', (e) => {
        c.style.left = e.clientX + 'px'
        c.style.top = e.clientY + 'px'
      })
    })
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => {
    console.log('PAGE ERROR', e.message)
    failures++
  })
  await page.goto(BASE + '/audit-hub')
  await click(page.getByRole('button', { name: 'Sign in with a password instead' }))
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await click(page.getByRole('button', { name: 'Sign in', exact: true }))
  await page.getByRole('button', { name: 'Sign out' }).waitFor()
  return { ctx, page }
}
async function click(loc) {
  await loc.scrollIntoViewIfNeeded()
  await loc.hover()
  await sleep(150)
  await loc.click()
}
async function axe(page, label) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  console.log(`axe [${label}]: ${r.violations.length} violations`)
  for (const v of r.violations) console.log('  -', v.id, v.nodes.map((n) => n.target.join(' ')).join(' | '))
  violations += r.violations.length
}
async function both(page, label) {
  await axe(page, label)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await sleep(600)
  await axe(page, `${label} dark`)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  await sleep(300)
}
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true })
}
const h1 = (page) => page.getByRole('heading', { level: 1 })
const access = (page) => page.getByRole('region', { name: 'Viewer access' })
const statusText = (page) => access(page).getByRole('status').innerText()
const row = (page, email) => access(page).getByRole('listitem').filter({ hasText: email })

// ─── Owner grants the role ───
const { ctx: oc, page: o } = await session(OWNER)
await o.goto(projectUrl(managed))
await h1(o).filter({ hasText: 'Acme Storefront' }).waitFor()
await access(o).scrollIntoViewIfNeeded()
expect((await access(o).getByLabel('Access').count()) === 1, 'owner can choose Viewer or Project manager when inviting')
await click(row(o, PM).getByRole('button', { name: `Make project manager ${PM}` }))
await row(o, PM).getByText('Project manager', { exact: true }).waitFor()
expect(roleOf(managed.id, PM) === 'manager', 'owner makes the viewer a project manager')
expect((await statusText(o)).includes('is now a project manager'), 'the change is announced')
await access(o).getByLabel('Viewer email').fill(CO_PM)
await access(o).getByLabel('Access').selectOption('manager')
await access(o).getByLabel('Email them a sign-in link').uncheck()
await click(access(o).getByRole('button', { name: 'Invite project manager' }))
await row(o, CO_PM).getByText('Project manager', { exact: true }).waitFor()
expect(roleOf(managed.id, CO_PM) === 'manager', 'owner can invite someone straight in as project manager')
expect(roleOf(other.id, PM) === 'viewer', 'the role is per project: still a viewer on the other project')
await both(o, 'owner viewer access with managers')
await shot(o, 'owner-viewer-access')
await oc.close()

// ─── Project manager ───
const { ctx: pc, page: p } = await session(PM)
await p.goto(projectUrl(managed))
await h1(p).filter({ hasText: 'Acme Storefront' }).waitFor()
await access(p).waitFor()
expect(true, 'project manager sees Viewer access on the project they manage')
for (const name of ['Edit project', 'Delete project', 'Add page', 'Add component']) {
  expect((await p.getByRole('button', { name }).count()) === 0, `project manager has no ${name} button`)
}
expect((await access(p).getByLabel('Access').count()) === 0, 'project manager cannot choose the manager role')
expect((await access(p).getByRole('button', { name: /^Make / }).count()) === 0, 'project manager has no role buttons')
expect((await row(p, CO_PM).getByRole('button', { name: /Remove/ }).count()) === 0, 'no Remove button for another project manager')
expect((await row(p, PM).getByRole('button', { name: /Remove/ }).count()) === 0, 'no Remove button for their own manager row')

await access(p).getByLabel('Viewer email').fill(NEW_VIEWER)
await access(p).getByLabel('Email them a sign-in link').uncheck()
await click(access(p).getByRole('button', { name: 'Invite viewer' }))
await row(p, NEW_VIEWER).waitFor()
expect(roleOf(managed.id, NEW_VIEWER) === 'viewer', 'project manager invites a viewer')
expect((await statusText(p)).includes(`${NEW_VIEWER} can now view this project.`), 'the invite is announced')
expect(psql(`select count(*) from auth.users where email = '${NEW_VIEWER}'`) === '1', 'the invite created their account')
await both(p, 'project manager viewer access')
await shot(p, 'project-manager-viewer-access')

await click(row(p, NEW_VIEWER).getByRole('button', { name: `Remove ${NEW_VIEWER}` }))
await click(p.getByRole('button', { name: 'Remove viewer' }))
await row(p, NEW_VIEWER).waitFor({ state: 'detached' })
expect(roleOf(managed.id, NEW_VIEWER) === 'none', 'project manager removes the viewer')
expect((await p.getByRole('button', { name: /Also delete their sign-in/ }).count()) === 0, 'deleting a sign-in stays owner-only')

await p.goto(`${projectUrl(managed)}/pages/${home.id}`)
await h1(p).filter({ hasText: 'Home' }).waitFor()
for (const name of [/Add issue/, /^Edit issue/, /^Delete issue/, /Hide from clients/]) {
  expect((await p.getByRole('button', { name }).count()) === 0, `project manager has no ${name.source.replace(/[\^/]/g, '')} button on a page`)
}
expect((await p.getByLabel('Status for issue #1').count()) === 1, 'project manager keeps the status control')

await p.goto(projectUrl(other))
await h1(p).filter({ hasText: 'Globex Portal' }).waitFor()
await sleep(300)
expect((await access(p).count()) === 0, 'no Viewer access on a project they only view')

// Escalation attempts from the manager's browser session
const attempts = await p.evaluate(
  async ({ api, key, managedId, otherId, pageId }) => {
    const raw = Object.entries(localStorage).find(([k]) => k.startsWith('sb-') && k.endsWith('-auth-token'))?.[1]
    const token = raw ? JSON.parse(raw).access_token : ''
    const headers = { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }
    const post = (path, body) => fetch(`${api}${path}`, { method: 'POST', headers, body: JSON.stringify(body) }).then((r) => r.status)
    return {
      issue: await post('/rest/v1/issues', { project_id: managedId, page_id: pageId, number: 50, description: 'Added by PM' }),
      page: await post('/rest/v1/pages', { project_id: managedId, name: 'PM page' }),
      component: await post('/rest/v1/components', { project_id: managedId, name: 'PM component' }),
      manager: await post('/rest/v1/project_viewers', { project_id: managedId, email: 'sneaky-pm@truenorth.test', role: 'manager' }),
      otherProject: await post('/rest/v1/project_viewers', { project_id: otherId, email: 'sneaky@truenorth.test' }),
      promote: await post('/rest/v1/rpc/set_viewer_role', { target_project: otherId, viewer_email: 'x', new_role: 'manager' }),
      inviteManager: await post('/functions/v1/manage-viewer', { action: 'invite', projectId: managedId, email: 'sneaky-fn@truenorth.test', role: 'manager' }),
      inviteOther: await post('/functions/v1/manage-viewer', { action: 'invite', projectId: otherId, email: 'sneaky-fn2@truenorth.test' }),
    }
  },
  { api: API, key: PUBLISHABLE, managedId: managed.id, otherId: other.id, pageId: home.id },
)
for (const [name, status] of Object.entries(attempts)) {
  expect(status >= 400, `direct ${name} attempt is refused (${status})`)
}
expect(psql(`select count(*) from public.issues where project_id = '${managed.id}'`) === '1', 'no issue was added')
expect(psql(`select count(*) from public.pages where project_id = '${managed.id}'`) === '1', 'no page was added')
expect(psql(`select count(*) from public.components where project_id = '${managed.id}'`) === '0', 'no component was added')
expect(psql(`select count(*) from public.project_viewers where email like 'sneaky%'`) === '0', 'no access rows were added')
expect(psql(`select count(*) from auth.users where email like 'sneaky%'`) === '0', 'no accounts were created')
expect(roleOf(other.id, PM) === 'viewer', 'they are still only a viewer on the other project')

// ─── Owner revokes the role ───
const { ctx: oc2, page: o2 } = await session(OWNER)
await o2.goto(projectUrl(managed))
await click(row(o2, PM).getByRole('button', { name: `Make viewer ${PM}` }))
await row(o2, PM).getByText('Project manager', { exact: true }).waitFor({ state: 'detached' })
expect(roleOf(managed.id, PM) === 'viewer', 'owner revokes the project manager role')
await oc2.close()
await p.goto(projectUrl(managed))
await p.reload()
await h1(p).filter({ hasText: 'Acme Storefront' }).waitFor()
await sleep(500)
expect((await access(p).count()) === 0, 'after the role is revoked, Viewer access is hidden')
await pc.close()

await browser.close()
await api.from('projects').delete().in('id', [managed.id, other.id])
console.log(`\naxe total violations: ${violations}; failures: ${failures}`)
process.exit(failures || violations ? 1 : 0)
