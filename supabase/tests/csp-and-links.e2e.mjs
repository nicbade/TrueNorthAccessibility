// End-to-end check of the build-time Content-Security-Policy and of user-entered links.
// Signs in as the owner, opens a project, page and issue with screenshots, exports to Excel, and fails on any CSP
// violation or page error. Also checks that javascript:/data: links render inert, a bare host gets https://, and a
// malformed hash link doesn't blank the hub.
// Needs a local stack (`supabase start`), the app built against it and served on HUB_URL (see
// sign-in-link-scanner.e2e.mjs) and Playwright + @supabase/supabase-js.
// Run: SUPABASE_SECRET_KEY=<secret key> SUPABASE_ANON_KEY=<publishable key> node supabase/tests/csp-and-links.e2e.mjs
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4173'
const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const PUBLISHABLE = process.env.SUPABASE_ANON_KEY
const DB = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_truenorth-audit-hub'
const VIDEO = process.env.VIDEO_DIR
if (!SECRET || !PUBLISHABLE) throw new Error('Set SUPABASE_SECRET_KEY and SUPABASE_ANON_KEY')

const run = Date.now()
const OWNER = `csp-owner-${run}@truenorth.test`
const PASSWORD = 'test-password-123!'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const expect = (cond, msg) => {
  console.log(cond ? 'PASS' : 'FAIL', msg)
  if (!cond) failures++
}

// ─── Seed ───
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(API, SECRET, opts)
const { error: userError } = await admin.auth.admin.createUser({ email: OWNER, password: PASSWORD, email_confirm: true })
if (userError) throw userError
execFileSync('docker', ['exec', DB, 'psql', '-U', 'postgres', '-qc', `select public.make_owner('${OWNER}')`])
const api = createClient(API, PUBLISHABLE, opts)
await api.auth.signInWithPassword({ email: OWNER, password: PASSWORD })
const one = async (q) => {
  const { data, error } = await q
  if (error) throw error
  return data
}
const png = new Blob(
  [Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0))],
  { type: 'image/png' },
)
const project = await one(
  api.from('projects').insert({ name: `CSP check ${run}`, url: 'javascript:alert(document.domain)' }).select().single(),
)
const home = await one(api.from('pages').insert({ project_id: project.id, name: 'Home', url: 'example.com/home' }).select().single())
const shotPath = `${project.id}/pages/${home.id}/${crypto.randomUUID()}.png`
await one(api.storage.from('audit-screenshots').upload(shotPath, png, { contentType: 'image/png' }))
await one(
  api.from('pages').update({ screenshot: { path: shotPath, name: 'home.png', type: 'image/png', size: png.size, width: 1, height: 1 } }).eq('id', home.id),
)
const issue = await one(
  api
    .from('issues')
    .insert({
      project_id: project.id,
      page_id: home.id,
      number: 1,
      description: 'Logo has no alt text',
      examples: [
        { kind: 'External', label: 'Data link', url: 'data:text/html,<script>alert(1)</script>' },
        { kind: 'External', label: 'Safe link', url: 'https://www.w3.org/WAI/' },
      ],
    })
    .select()
    .single(),
)
const imgPath = `${project.id}/issues/${issue.id}/${crypto.randomUUID()}.png`
await one(api.storage.from('audit-screenshots').upload(imgPath, png, { contentType: 'image/png' }))
await one(api.from('issue_images').insert({ issue_id: issue.id, project_id: project.id, storage_path: imgPath, alt: 'Logo', type: 'image/png' }))

// ─── Browser ───
const browser = await chromium.launch()
const size = { width: 1280, height: 900 }
const ctx = await browser.newContext({ viewport: size, acceptDownloads: true, ...(VIDEO ? { recordVideo: { dir: VIDEO, size } } : {}) })
await ctx.addInitScript(() => {
  window.__csp = []
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`))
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
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))
const click = async (loc) => {
  await loc.scrollIntoViewIfNeeded()
  await loc.hover()
  await sleep(200)
  await loc.click()
}
const cspViolations = async () => page.evaluate(() => window.__csp.splice(0))
const allViolations = []

await page.goto(BASE + '/audit-hub')
expect(
  (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'))?.includes("script-src 'self'"),
  'built page carries the CSP meta tag',
)
await click(page.getByRole('button', { name: 'Sign in with a password instead' }))
await page.getByLabel('Email').fill(OWNER)
await page.getByLabel('Password').fill(PASSWORD)
await click(page.getByRole('button', { name: 'Sign in', exact: true }))
await page.getByRole('button', { name: 'Sign out' }).waitFor()
allViolations.push(...(await cspViolations()))

// Project: javascript: URL is inert
await page.goto(`${BASE}/audit-hub#/projects/${project.id}`)
await page.getByRole('heading', { level: 1, name: project.name }).waitFor()
const projectLink = page.getByText('javascript:alert(document.domain)')
expect((await projectLink.count()) === 1, 'the project URL text is still shown')
expect((await projectLink.evaluate((el) => el.closest('a')?.getAttribute('href'))) === null, 'a javascript: project URL has no href')

// Excel export works under the CSP
await page.getByRole('button', { name: 'Export to Excel' }).hover()
const [download] = await Promise.all([page.waitForEvent('download'), click(page.getByRole('button', { name: 'Export to Excel' }))])
const file = await download.path()
expect(!!file, 'Excel export downloads a workbook under the CSP')
await page.getByText('Excel workbook downloaded.').waitFor()
allViolations.push(...(await cspViolations()))

// Page: bare host gets https://, screenshot loads from Supabase Storage
await page.goto(`${BASE}/audit-hub#/projects/${project.id}/pages/${home.id}`)
await page.getByRole('heading', { level: 1, name: 'Home' }).waitFor()
expect((await page.getByRole('link', { name: /example\.com\/home/ }).getAttribute('href')) === 'https://example.com/home', 'a bare host link gets https://')
const shot = page.locator('main img').first()
await shot.waitFor()
await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await shot.elementHandle())
expect(true, 'page screenshot loads from a signed Storage URL')
allViolations.push(...(await cspViolations()))

// Issue: data: example is inert, https example is a link, issue image loads
await page.goto(`${BASE}/audit-hub#/projects/${project.id}/pages/${home.id}/issues/${issue.id}`)
await page.getByText('Data link').waitFor()
expect((await page.getByText('Data link').evaluate((el) => el.closest('a')?.getAttribute('href'))) === null, 'a data: example link has no href')
expect((await page.getByRole('link', { name: /Safe link/ }).getAttribute('href')) === 'https://www.w3.org/WAI/', 'an https example link keeps its href')
const issueImg = page.locator('main img').first()
await issueImg.waitFor()
await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await issueImg.elementHandle())
expect(true, 'issue screenshot loads')
await sleep(800)
allViolations.push(...(await cspViolations()))

// Malformed escape in a shared hash link
await page.goto(`${BASE}/audit-hub#/projects/%E0%A4%A`)
await sleep(1000)
expect((await page.getByRole('button', { name: 'Sign out' }).count()) === 1, 'a malformed hash link still renders the hub')
allViolations.push(...(await cspViolations()))

expect(allViolations.length === 0, `no CSP violations${allViolations.length ? `: ${allViolations.join(', ')}` : ''}`)
expect(pageErrors.length === 0, `no page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`)

await ctx.close()
await browser.close()
await api.from('projects').delete().eq('id', project.id)
await admin.storage.from('audit-screenshots').remove([shotPath, imgPath])
console.log(failures ? `\n${failures} check(s) failed` : '\nAll CSP and link checks passed')
process.exit(failures ? 1 : 0)
