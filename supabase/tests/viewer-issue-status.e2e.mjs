// End-to-end check that a view-only client can change an issue's status from the page's issue list and the
// issue view, that the change is saved, and that edit/move/delete stay owner-only and hidden pages stay hidden.
// Needs a local stack (`supabase start`), the app built against it and served on HUB_URL (see
// sign-in-link-scanner.e2e.mjs) and Playwright + @supabase/supabase-js.
// Run: SUPABASE_SECRET_KEY=<secret key> SUPABASE_ANON_KEY=<publishable key> node supabase/tests/viewer-issue-status.e2e.mjs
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
const VIEWER = `client-${run}@truenorth.test`
const PASSWORD = 'test-password-123!'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
let violations = 0
const expect = (cond, msg) => {
  console.log(cond ? 'PASS' : 'FAIL', msg)
  if (!cond) failures++
}

// ─── Seed ───
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(API, SECRET, opts)
for (const email of [OWNER, VIEWER]) {
  const { error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
  if (error) throw error
}
execFileSync('docker', ['exec', DB, 'psql', '-U', 'postgres', '-qc', `select public.make_owner('${OWNER}')`])
const api = createClient(API, PUBLISHABLE, opts)
await api.auth.signInWithPassword({ email: OWNER, password: PASSWORD })
const one = async (q) => {
  const { data, error } = await q
  if (error) throw error
  return data
}
const project = await one(api.from('projects').insert({ name: `Acme Storefront ${run}` }).select().single())
const home = await one(api.from('pages').insert({ project_id: project.id, name: 'Home' }).select().single())
const hidden = await one(
  api.from('pages').insert({ project_id: project.id, name: 'Admin', hidden: true }).select().single(),
)
const issue = (page, number, fields) =>
  one(
    api
      .from('issues')
      .insert({ project_id: project.id, page_id: page.id, number, status: 'Open', ...fields })
      .select()
      .single(),
  )
const first = await issue(home, 1, {
  description: 'Hero carousel cannot be paused',
  priority: 'Critical',
  wcag: ['2.2.2'],
  location: 'Homepage hero carousel',
  fix: 'Add a Pause button before the slides.',
})
const second = await issue(home, 2, { description: 'Search field has no label', priority: 'Major', wcag: ['1.3.1'] })
const hiddenIssue = await issue(hidden, 3, { description: 'Internal admin table issue' })
await one(api.from('project_viewers').insert({ project_id: project.id, email: VIEWER }))
const statusOf = async (i) => (await one(api.from('issues').select('status').eq('id', i.id).single())).status
const pageUrl = `${BASE}/audit-hub#/projects/${project.id}/pages/${home.id}`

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
async function click(loc, options) {
  await loc.scrollIntoViewIfNeeded()
  await loc.hover(options)
  await sleep(150)
  await loc.click(options)
}
async function select(loc, value) {
  await loc.scrollIntoViewIfNeeded()
  await loc.hover()
  await sleep(150)
  await loc.selectOption(value)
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
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}
const h1 = (page) => page.getByRole('heading', { level: 1 })
const liveText = (page) =>
  page.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((n) => n.textContent).join(' '))

// ─── Viewer (client) ───
const { ctx: vc, page: v } = await session(VIEWER)
await v.goto(pageUrl)
await h1(v).filter({ hasText: 'Home' }).waitFor()
for (const name of [/^Edit issue/, /^Move issue/, /^Delete issue/]) {
  expect((await v.getByRole('button', { name }).count()) === 0, `viewer has no ${name.source.slice(1)} buttons`)
}
const cardStatus = v.getByLabel('Status for issue #2')
expect((await v.getByRole('combobox', { name: /^Status for issue/ }).count()) === 2, 'each issue card has a status control')
await both(v, 'viewer page with status controls')

// Issue card: keyboard
await cardStatus.focus()
await v.keyboard.press('ArrowDown')
await v.getByText('Status: In progress').first().waitFor()
expect((await statusOf(second)) === 'In progress', 'viewer changes status from the issue card with the keyboard')
await v.waitForFunction(() => document.body.textContent.includes('Issue #2 marked In progress.'))
expect((await liveText(v)).includes('Issue #2 marked In progress.'), 'the change is announced')
await select(cardStatus, 'Needs retest')
await v.getByText('Status: Needs retest').first().waitFor()
expect((await statusOf(second)) === 'Needs retest', 'viewer changes status from the issue card')
await cardStatus.scrollIntoViewIfNeeded()
await shot(v, 'viewer-issue-card-status')

// Issue view
await click(v.getByRole('link', { name: 'Open full view of issue #1' }))
await h1(v).filter({ hasText: 'Hero carousel cannot be paused' }).waitFor()
const actions = v.getByRole('group', { name: 'Issue actions' })
for (const name of ['Edit issue', 'Copy to a page', 'Move to page…', 'Delete issue']) {
  expect((await v.getByRole('button', { name }).count()) === 0, `viewer has no ${name} button in the issue view`)
}
await select(actions.getByLabel('Status'), 'Fixed')
await v.getByText('Status: Fixed').first().waitFor()
expect((await statusOf(first)) === 'Fixed', 'viewer changes status from the issue view')
const details = await v.locator('dl').first().innerText()
expect(details.includes('Fixed'), 'the details list shows the new status')
expect((await v.getByRole('region', { name: 'Location' }).innerText()).includes('Homepage hero carousel'), 'viewer sees the location in its own box')
expect(!details.includes('Location'), 'location is not in the details grid')
await both(v, 'viewer issue view after status change')
await actions.getByLabel('Status').hover()
await shot(v, 'viewer-issue-view-status')
await v.reload()
await h1(v).filter({ hasText: 'Hero carousel cannot be paused' }).waitFor()
expect((await actions.getByLabel('Status').inputValue()) === 'Fixed', 'the new status survives a reload')
await click(v.getByRole('link', { name: 'Next issue #2' }))
await h1(v).filter({ hasText: 'Search field has no label' }).waitFor()
expect((await v.getByRole('region', { name: 'Location' }).innerText()).includes('Not set'), 'an empty location shows "Not set"')
await both(v, 'viewer issue view with no location')

// Direct API calls from the viewer's browser session: other columns and hidden pages stay locked
const tampered = await v.evaluate(
  async ({ api, key, id, hiddenId }) => {
    const raw = Object.entries(localStorage).find(([k]) => k.startsWith('sb-') && k.endsWith('-auth-token'))?.[1]
    const token = raw ? JSON.parse(raw).access_token : ''
    const headers = { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }
    const patch = await fetch(`${api}/rest/v1/issues?id=eq.${id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ description: 'Hijacked', status: 'Open' }),
    })
    const hiddenRpc = await fetch(`${api}/rest/v1/rpc/set_issue_status`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ issue_id: hiddenId, new_status: 'Fixed' }),
    })
    return { hasToken: !!token, patched: await patch.json(), hiddenStatus: hiddenRpc.status }
  },
  { api: API, key: PUBLISHABLE, id: first.id, hiddenId: hiddenIssue.id },
)
expect(tampered.hasToken, 'viewer session token is available to the page')
expect(Array.isArray(tampered.patched) && tampered.patched.length === 0, 'a direct PATCH from the viewer updates no rows')
expect(tampered.hiddenStatus >= 400, 'set_issue_status refuses an issue on a hidden page')
const firstNow = await one(api.from('issues').select('description, status').eq('id', first.id).single())
expect(firstNow.description === 'Hero carousel cannot be paused' && firstNow.status === 'Fixed', 'the issue is unchanged by direct calls')
expect((await statusOf(hiddenIssue)) === 'Open', 'the hidden issue keeps its status')

await v.goto(`${BASE}/audit-hub#/projects/${project.id}/pages/${hidden.id}/issues/${hiddenIssue.id}`)
await h1(v).filter({ hasText: 'Not found' }).waitFor()
expect(true, 'viewer cannot open an issue on a hidden page')
await vc.close()

// ─── Owner sees the viewer's change and keeps full edit controls ───
const { ctx: oc, page: o } = await session(OWNER)
await o.goto(pageUrl)
await h1(o).filter({ hasText: 'Home' }).waitFor()
expect((await o.getByLabel('Status for issue #1').inputValue()) === 'Fixed', "owner sees the viewer's status change")
expect((await o.getByRole('button', { name: 'Edit issue #1' }).count()) === 1, 'owner still has Edit')
await select(o.getByLabel('Status for issue #1'), 'Open')
await o.getByText('Status: Open').first().waitFor()
expect((await statusOf(first)) === 'Open', 'owner can still change the status')
await both(o, 'owner page')
await oc.close()

await browser.close()
await api.from('projects').delete().eq('id', project.id)
console.log(`\naxe total violations: ${violations}; failures: ${failures}`)
process.exit(failures || violations ? 1 : 0)
