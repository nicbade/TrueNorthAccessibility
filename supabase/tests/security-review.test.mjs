// Security review checks against a local Supabase stack (`supabase start`), covering what policies.test.mjs and
// invite-only.test.mjs don't: function and table privileges, storage paths that point into another project,
// comment spoofing, viewer writes to storage, escalation through RPCs and the manage-viewer function.
// Usage: SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... \
//        node supabase/tests/security-review.test.mjs
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

const url = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const anonKey = process.env.SUPABASE_ANON_KEY
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const dbContainer = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_truenorth-audit-hub'
if (!anonKey || !serviceKey) throw new Error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY')

const BUCKET = 'audit-screenshots'
const run = Date.now()
const emails = {
  owner: `sec-owner-${run}@example.com`,
  viewer: `sec-viewer-${run}@example.com`,
  stranger: `sec-stranger-${run}@example.com`,
}
const password = 'test-password-123!'
let failures = 0
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`)
  if (!ok) failures++
}
const opts = { auth: { persistSession: false, autoRefreshToken: false } }

const admin = createClient(url, serviceKey, opts)
for (const email of Object.values(emails)) {
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
}
const psql = (sql) =>
  execFileSync('docker', ['exec', dbContainer, 'psql', '-U', 'postgres', '-tAc', sql], { encoding: 'utf8' }).trim()
psql(`select public.make_owner('${emails.owner}')`)

async function signIn(email) {
  const client = createClient(url, anonKey, opts)
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw error
  return client
}
const owner = await signIn(emails.owner)
const viewer = await signIn(emails.viewer)
const stranger = await signIn(emails.stranger)
const anon = createClient(url, anonKey, opts)
const ownerId = (await owner.auth.getUser()).data.user.id
const viewerId = (await viewer.auth.getUser()).data.user.id

const png = new Blob(
  [Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0))],
  { type: 'image/png' },
)

// ─── Fixtures: project A (viewer invited) with a visible and a hidden page; project B (not invited) ───
const one = async (q) => {
  const { data, error } = await q.select().single()
  if (error) throw error
  return data
}
const projA = await one(owner.from('projects').insert({ name: `Sec A ${run}` }))
const projB = await one(owner.from('projects').insert({ name: `Sec B ${run}` }))
const pageA = await one(owner.from('pages').insert({ project_id: projA.id, name: 'Visible' }))
const pageH = await one(owner.from('pages').insert({ project_id: projA.id, name: 'Hidden', hidden: true }))
const pageB = await one(owner.from('pages').insert({ project_id: projB.id, name: 'Other client' }))
const issueA = await one(owner.from('issues').insert({ project_id: projA.id, page_id: pageA.id, number: 1, description: 'Visible issue' }))
const issueH = await one(owner.from('issues').insert({ project_id: projA.id, page_id: pageH.id, number: 2, description: 'Hidden issue' }))
const issueB = await one(owner.from('issues').insert({ project_id: projB.id, page_id: pageB.id, number: 1, description: 'Other client issue' }))
await one(owner.from('project_viewers').insert({ project_id: projA.id, email: emails.viewer }))
const ownerComment = await one(
  owner.from('comments').insert({ project_id: projA.id, page_id: pageA.id, author_id: ownerId, author_email: emails.owner, body: 'Owner note' }),
)

// ─── Privileges: SECURITY DEFINER functions and tables ───
const fnRows = psql(`select p.proname || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' ||
  has_function_privilege('anon', p.oid, 'execute') || '|' || has_function_privilege('authenticated', p.oid, 'execute')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)
  .split('\n')
  .map((line) => line.split('|'))
for (const [name, definer, config, anonExec, authExec] of fnRows) {
  if (definer !== 'true') continue
  check(config.includes('search_path=""'), `SECURITY DEFINER ${name}() pins an empty search_path`)
  check(anonExec === 'false', `anon cannot execute ${name}()`)
  if (['make_owner', 'auth_user_by_email'].includes(name)) check(authExec === 'false', `signed-in users cannot execute ${name}()`)
}
const tablePrivs = psql(`select c.relname || '|' || has_table_privilege('authenticated', c.oid, 'TRUNCATE') || '|' ||
  has_table_privilege('authenticated', c.oid, 'REFERENCES') || '|' || has_table_privilege('authenticated', c.oid, 'TRIGGER') || '|' ||
  has_table_privilege('anon', c.oid, 'SELECT') || '|' || c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`)
  .split('\n')
  .map((line) => line.split('|'))
for (const [table, truncate, references, trigger, anonSelect, rls] of tablePrivs) {
  check(rls === 'true', `RLS is enabled on ${table}`)
  check(anonSelect === 'false', `anon has no SELECT grant on ${table}`)
  // TRUNCATE ignores RLS; PostgREST can't issue it, but no client role should hold it.
  check([truncate, references, trigger].every((v) => v === 'false'), `authenticated has no TRUNCATE/REFERENCES/TRIGGER on ${table}`)
}

// ─── Escalation through RPCs ───
check(!!(await viewer.rpc('auth_user_by_email', { target_email: emails.owner })).error, 'viewer cannot look up auth users by email')
check(!!(await stranger.rpc('make_owner', { owner_email: emails.stranger })).error, 'stranger cannot call make_owner')
check((await viewer.rpc('is_owner')).data === false, 'is_owner() is false for a viewer')
check((await viewer.rpc('can_view_project', { target: projB.id })).data === false, 'can_view_project() is false for another project')
check((await viewer.rpc('can_view_issue', { target: issueH.id })).data === false, 'can_view_issue() is false on a hidden page')
check(!!(await anon.rpc('is_owner')).error, 'signed-out requests cannot call is_owner()')

// ─── set_issue_status input and access checks ───
const statusErr = async (client, id, status) => (await client.rpc('set_issue_status', { issue_id: id, new_status: status })).error
check((await statusErr(viewer, issueB.id, 'Fixed'))?.code === '42501', "viewer cannot set status on another project's issue")
check((await statusErr(viewer, issueH.id, 'Fixed'))?.code === '42501', 'viewer cannot set status on an issue on a hidden page')
check((await statusErr(viewer, crypto.randomUUID(), 'Fixed'))?.code === '42501', 'unknown issue id gives the same not-found error')
check(!!(await statusErr(viewer, issueA.id, "Fixed'; drop table public.issues; --")), 'status outside the allowed list is rejected')
check(!!(await statusErr(anon, issueA.id, 'Fixed')), 'signed-out requests cannot set status')
const statuses = (await owner.from('issues').select('id, status').in('id', [issueA.id, issueB.id, issueH.id])).data
check(statuses.length === 3 && statuses.every((r) => r.status === 'Open'), 'no rejected call changed any status')

// ─── Viewer: no writes to membership, comments only as themselves ───
await viewer.from('project_viewers').update({ project_id: projB.id }).eq('project_id', projA.id)
check((await viewer.from('projects').select('id')).data.map((p) => p.id).join() === projA.id, 'viewer cannot move their invitation to another project')
check(!!(await viewer.from('project_viewers').upsert({ project_id: projB.id, email: emails.viewer })).error, 'viewer cannot upsert an invitation')
const comment = (fields) =>
  viewer.from('comments').insert({ project_id: projA.id, page_id: pageA.id, author_id: viewerId, author_email: emails.viewer, body: 'Hi', ...fields })
check(!!(await comment({ author_email: emails.owner })).error, "viewer cannot post a comment under the owner's email")
check(!!(await comment({ author_id: ownerId })).error, "viewer cannot post a comment under the owner's user id")
check(!!(await comment({ page_id: pageH.id })).error, 'viewer cannot comment on a hidden page')
check(!!(await comment({ project_id: projB.id, page_id: pageB.id })).error, 'viewer cannot comment on another project')
check(!!(await comment({ issue_id: issueH.id })).error, 'viewer cannot attach a comment to a hidden issue through a visible page')
check(!!(await comment({ body: 'x'.repeat(4001) })).error, 'comments over 4000 characters are rejected')
const mine = await one(comment({ body: 'Mine' }))
await viewer.from('comments').update({ body: 'Edited' }).eq('id', mine.id)
check((await owner.from('comments').select('body').eq('id', mine.id).single()).data.body === 'Mine', 'viewer cannot edit comments (no update policy)')
await viewer.from('comments').delete().eq('id', ownerComment.id)
check((await owner.from('comments').select('id').eq('id', ownerComment.id)).data.length === 1, "viewer cannot delete the owner's comment")

// ─── Storage ───
const pathA = `${projA.id}/pages/${pageA.id}/${crypto.randomUUID()}.png`
check(!(await owner.storage.from(BUCKET).upload(pathA, png)).error, 'owner can upload a page screenshot')
check(!!(await viewer.storage.from(BUCKET).upload(pathA, png, { upsert: true })).error, 'viewer cannot overwrite a screenshot (upsert)')
check(!!(await viewer.storage.from(BUCKET).upload(`${projA.id}/pages/${pageA.id}/v.png`, png)).error, 'viewer cannot upload to their project')
check(!!(await viewer.storage.from(BUCKET).move(pathA, `${projA.id}/pages/${pageA.id}/moved.png`)).error, 'viewer cannot move a screenshot')
check(!!(await viewer.storage.from(BUCKET).copy(pathA, `${projA.id}/pages/${pageA.id}/copied.png`)).error, 'viewer cannot copy a screenshot')
const html = new Blob(['<script>alert(1)</script>'], { type: 'text/html' })
check(!!(await owner.storage.from(BUCKET).upload(`${projA.id}/pages/${pageA.id}/x.html`, html, { contentType: 'text/html' })).error, 'bucket rejects text/html even for the owner')
const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'], { type: 'image/svg+xml' })
check(!!(await owner.storage.from(BUCKET).upload(`${projA.id}/pages/${pageA.id}/x.svg`, svg, { contentType: 'image/svg+xml' })).error, 'bucket rejects SVG (scriptable images)')
const listedB = (await viewer.storage.from(BUCKET).list(`${projB.id}/pages/${pageB.id}`)).data ?? []
check(listedB.length === 0, "viewer cannot list another project's objects")

// An object whose first segment is project A but whose page/issue/component id belongs to project B must follow
// project B's access. The owner writes these paths, so this is defense in depth against a mis-filed upload.
const crossPage = `${projA.id}/pages/${pageB.id}/${crypto.randomUUID()}.png`
const crossIssue = `${projA.id}/issues/${issueB.id}/${crypto.randomUUID()}.png`
await owner.storage.from(BUCKET).upload(crossPage, png)
await owner.storage.from(BUCKET).upload(crossIssue, png)
check(!!(await viewer.storage.from(BUCKET).download(crossPage)).error, "a path under project A naming project B's page is not readable by A's viewer")
check(!!(await viewer.storage.from(BUCKET).download(crossIssue)).error, "a path under project A naming project B's issue is not readable by A's viewer")

// ─── manage-viewer is owner-only ───
const invoke = async (client, body) => {
  const { error } = await client.functions.invoke('manage-viewer', { body })
  return error?.context?.status ?? 200
}
check((await invoke(viewer, { action: 'invite', projectId: projB.id, email: emails.viewer })) === 403, 'viewer cannot invite themselves to another project through manage-viewer')
check((await invoke(viewer, { action: 'revoke', email: emails.stranger })) === 403, "viewer cannot delete someone's sign-in through manage-viewer")
check((await invoke(anon, { action: 'revoke', email: emails.viewer })) === 401, 'signed-out callers get 401 from manage-viewer')
check((await viewer.from('projects').select('id')).data.length === 1, 'viewer still sees only project A')

// ─── GraphQL follows RLS ───
const viewerToken = (await viewer.auth.getSession()).data.session.access_token
const gql = await fetch(`${url}/graphql/v1`, {
  method: 'POST',
  headers: { apikey: anonKey, Authorization: `Bearer ${viewerToken}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: '{ projectsCollection { edges { node { id } } } pagesCollection { edges { node { id } } } }' }),
}).then((r) => r.json())
if (gql.errors?.[0]?.message?.includes('not enabled')) {
  console.log('INFO pg_graphql is not enabled on this stack; GraphQL check skipped')
} else {
  const gqlProjects = gql.data?.projectsCollection?.edges?.map((e) => e.node.id) ?? []
  const gqlPages = gql.data?.pagesCollection?.edges?.map((e) => e.node.id) ?? []
  check(
    gqlProjects.length === 1 && gqlProjects[0] === projA.id && gqlPages.length === 1 && gqlPages[0] === pageA.id,
    'GraphQL shows the viewer only project A and its visible page',
  )
}

// ─── A removed viewer can no longer delete their old comments ───
const kept = await one(comment({ body: 'Before removal' }))
await owner.from('project_viewers').delete().eq('project_id', projA.id).eq('email', emails.viewer)
await viewer.from('comments').delete().eq('id', kept.id)
check((await owner.from('comments').select('id').eq('id', kept.id)).data.length === 1, 'a removed viewer cannot delete comments on a project they no longer see')

// ─── Auth: informational settings this stack runs with (production settings live in the dashboard) ───
const weak = await stranger.auth.updateUser({ password: 'abcdef' })
console.log(`INFO a signed-in user ${weak.error ? 'cannot' : 'can'} set a 6-character password without reauthenticating`)

// ─── Clean up so other suites that count rows still pass ───
for (const project of [projA, projB]) {
  const paths = []
  for (const kind of ['pages', 'issues']) {
    for (const folder of (await admin.storage.from(BUCKET).list(`${project.id}/${kind}`)).data ?? []) {
      for (const file of (await admin.storage.from(BUCKET).list(`${project.id}/${kind}/${folder.name}`)).data ?? []) {
        paths.push(`${project.id}/${kind}/${folder.name}/${file.name}`)
      }
    }
  }
  if (paths.length) await admin.storage.from(BUCKET).remove(paths)
  await admin.from('projects').delete().eq('id', project.id)
}
for (const id of [ownerId, viewerId, (await stranger.auth.getUser()).data.user.id]) await admin.auth.admin.deleteUser(id)

console.log(failures ? `\n${failures} check(s) failed` : '\nAll security review checks passed')
process.exit(failures ? 1 : 0)
