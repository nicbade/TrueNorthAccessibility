// Project manager role: allowed actions and denied escalation attempts, against a local Supabase stack.
// Covers RLS on project_viewers, set_viewer_role(), the manage-viewer Edge Function, and that a project manager
// cannot write any content (issues, pages, components, projects, images, storage, common issues).
// Usage: SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... \
//        node supabase/tests/project-managers.test.mjs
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
  owner: `pm-owner-${run}@example.com`,
  manager: `pm-manager-${run}@example.com`,
  coManager: `pm-comanager-${run}@example.com`,
  managerB: `pm-managerb-${run}@example.com`,
  viewer: `pm-viewer-${run}@example.com`,
  viewerB: `pm-viewerb-${run}@example.com`,
  stranger: `pm-stranger-${run}@example.com`,
  unconfirmed: `pm-unconfirmed-${run}@example.com`,
}
const password = 'test-password-123!'
let failures = 0
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`)
  if (!ok) failures++
}
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(url, serviceKey, opts)
for (const [key, email] of Object.entries(emails)) {
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: key !== 'unconfirmed' })
  if (error) throw error
}
const psql = (sql) =>
  execFileSync('docker', ['exec', dbContainer, 'psql', '-U', 'postgres', '-tAc', sql], { encoding: 'utf8' }).trim()
psql(`select public.make_owner('${emails.owner}')`)
const authUserCount = (email) => Number(psql(`select count(*) from auth.users where lower(email) = lower('${email}')`))

async function signIn(email) {
  const client = createClient(url, anonKey, opts)
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw error
  return client
}
const owner = await signIn(emails.owner)
const manager = await signIn(emails.manager)
const managerB = await signIn(emails.managerB)
const viewer = await signIn(emails.viewer)
const stranger = await signIn(emails.stranger)
const unconfirmed = createClient(url, anonKey, opts)
await unconfirmed.auth.signInWithPassword({ email: emails.unconfirmed, password })
const anon = createClient(url, anonKey, opts)
const ownerUid = (await owner.auth.getUser()).data.user.id

const one = async (q) => {
  const { data, error } = await q
  if (error) throw error
  return data
}
const projA = await one(owner.from('projects').insert({ name: 'Managed project' }).select().single())
const projB = await one(owner.from('projects').insert({ name: 'Other project' }).select().single())
const pageA = await one(owner.from('pages').insert({ project_id: projA.id, name: 'Home' }).select().single())
const pageB = await one(owner.from('pages').insert({ project_id: projB.id, name: 'Secret' }).select().single())
const hiddenA = await one(owner.from('pages').insert({ project_id: projA.id, name: 'Draft', hidden: true }).select().single())
const issueA = await one(
  owner.from('issues').insert({ project_id: projA.id, page_id: pageA.id, number: 1, description: 'Missing alt' }).select().single(),
)
const issueB = await one(
  owner.from('issues').insert({ project_id: projB.id, page_id: pageB.id, number: 1, description: 'Other' }).select().single(),
)
const hiddenIssue = await one(
  owner.from('issues').insert({ project_id: projA.id, page_id: hiddenA.id, number: 2, description: 'Hidden' }).select().single(),
)
const compA = await one(owner.from('components').insert({ project_id: projA.id, name: 'Header' }).select().single())
const png = new Blob(
  [Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0))],
  { type: 'image/png' },
)
const pathA = `${projA.id}/issues/${issueA.id}/${crypto.randomUUID()}.png`
await one(owner.storage.from(BUCKET).upload(pathA, png))

// Access lists, seeded by the owner
const addRow = (projectId, email) => one(owner.from('project_viewers').insert({ project_id: projectId, email }))
await addRow(projA.id, emails.manager)
await addRow(projA.id, emails.coManager)
await addRow(projA.id, emails.viewer)
await addRow(projA.id, emails.owner)
await addRow(projA.id, emails.unconfirmed)
await addRow(projB.id, emails.managerB)
await addRow(projB.id, emails.viewerB)
const roleOf = (projectId, email) =>
  psql(`select role from public.project_viewers where project_id = '${projectId}' and email = '${email}'`)
const rowCount = (projectId, email) =>
  Number(psql(`select count(*) from public.project_viewers where project_id = '${projectId}' and email = '${email}'`))

// ─── Granting the role: owners only ───
const setRole = (client, projectId, email, role) =>
  client.rpc('set_viewer_role', { target_project: projectId, viewer_email: email, new_role: role }).single()
check(roleOf(projA.id, emails.manager) === 'viewer', 'new access rows default to the viewer role')
{
  const { data, error } = await setRole(owner, projA.id, emails.manager, 'manager')
  check(!error && data?.role === 'manager', 'owner can make a viewer a project manager')
}
check(!(await setRole(owner, projA.id, emails.coManager.toUpperCase(), 'manager')).error, 'owner can promote by email, any case')
check(!(await setRole(owner, projB.id, emails.managerB, 'manager')).error, 'owner can promote on another project')
check(!(await setRole(owner, projA.id, emails.unconfirmed, 'manager')).error, 'owner can promote an unconfirmed invitee')
check((await setRole(owner, projA.id, emails.manager, 'admin')).error?.code === '22023', 'set_viewer_role rejects unknown roles')
check((await setRole(owner, projA.id, `nobody-${run}@example.com`, 'manager')).error?.code === 'P0002', 'set_viewer_role needs an existing row')

for (const [name, client] of [['project manager', manager], ['viewer', viewer], ['stranger', stranger]]) {
  const { error } = await setRole(client, projA.id, emails.viewer, 'manager')
  check(error?.code === '42501', `${name} cannot promote someone with set_viewer_role`)
}
check((await setRole(manager, projA.id, emails.coManager, 'viewer')).error?.code === '42501', 'manager cannot demote another manager')
check((await setRole(viewer, projA.id, emails.viewer, 'manager')).error?.code === '42501', 'viewer cannot promote themselves')
check((await setRole(anon, projA.id, emails.viewer, 'manager')).error, 'anonymous caller cannot call set_viewer_role')
check(roleOf(projA.id, emails.viewer) === 'viewer', 'the viewer is still a viewer after the attempts')
check(roleOf(projA.id, emails.coManager) === 'manager', 'the co-manager is still a manager after the attempts')

// Direct writes to the role column are refused for every browser role.
for (const [name, client] of [['owner', owner], ['project manager', manager], ['viewer', viewer]]) {
  const { data, error } = await client
    .from('project_viewers')
    .update({ role: 'manager' })
    .eq('project_id', projA.id)
    .eq('email', emails.viewer)
    .select()
  check(error || (data ?? []).length === 0, `${name} cannot UPDATE project_viewers directly`)
}
check(roleOf(projA.id, emails.viewer) === 'viewer', 'direct updates changed nothing')
{
  const { error } = await manager
    .from('project_viewers')
    .upsert({ project_id: projA.id, email: emails.viewer, role: 'manager' }, { onConflict: 'project_id,email' })
  check(error && roleOf(projA.id, emails.viewer) === 'viewer', 'manager cannot promote through an upsert')
}

// ─── is_project_manager ───
const isPm = async (client, projectId) => (await client.rpc('is_project_manager', { target: projectId })).data
check((await isPm(manager, projA.id)) === true, 'is_project_manager is true for the manager on their project')
check((await isPm(manager, projB.id)) === false, 'is_project_manager is false on another project')
check((await isPm(viewer, projA.id)) === false, 'is_project_manager is false for a viewer')
check((await isPm(owner, projA.id)) === false, 'is_project_manager is false for an owner without a row')
check((await isPm(unconfirmed, projA.id)) !== true, 'an unconfirmed address is never a manager')
check((await anon.rpc('is_project_manager', { target: projA.id })).error, 'anonymous caller cannot call is_project_manager')

// ─── A manager keeps exactly a viewer's read abilities ───
check((await manager.from('projects').select('id')).data?.map((p) => p.id).join() === projA.id, 'manager reads only their project')
check(((await manager.from('pages').select('id')).data ?? []).every((p) => p.id === pageA.id), 'manager reads visible pages only')
check(((await manager.from('issues').select('id')).data ?? []).map((i) => i.id).join() === issueA.id, 'manager reads visible issues only')
check(!(await manager.storage.from(BUCKET).download(pathA)).error, 'manager can download screenshots of their project')
check(((await manager.from('common_issues').select('id')).data ?? []).length === 0, 'manager cannot read common issues')
{
  const { data, error } = await manager.rpc('set_issue_status', { issue_id: issueA.id, new_status: 'In progress' }).single()
  check(!error && data?.status === 'In progress', 'manager can set issue status like a viewer')
  check((await manager.rpc('set_issue_status', { issue_id: issueB.id, new_status: 'Fixed' })).error, 'manager cannot set status in another project')
  check((await manager.rpc('set_issue_status', { issue_id: hiddenIssue.id, new_status: 'Fixed' })).error, 'manager cannot set status on a hidden page')
}
{
  const { error } = await manager
    .from('comments')
    .insert({ project_id: projA.id, page_id: pageA.id, issue_id: issueA.id, author_email: emails.manager, body: 'Looks good' })
  check(!error, 'manager can comment like a viewer')
}

// ─── Content writes by a manager are all denied ───
const issueRow = async (id) => one(owner.from('issues').select('*').eq('id', id).single())
const issueBefore = JSON.stringify({ ...(await issueRow(issueA.id)), updated_at: null })
{
  const { error } = await manager
    .from('issues')
    .insert({ project_id: projA.id, page_id: pageA.id, number: 99, description: 'Added by manager' })
  check(!!error, 'manager cannot insert an issue')
  check(Number(psql(`select count(*) from public.issues where project_id = '${projA.id}' and number = 99`)) === 0, 'no issue was created')
}
check(((await manager.from('issues').update({ description: 'Hijacked' }).eq('id', issueA.id).select()).data ?? []).length === 0, 'manager cannot update an issue')
check(((await manager.from('issues').delete().eq('id', issueA.id).select()).data ?? []).length === 0, 'manager cannot delete an issue')
check(JSON.stringify({ ...(await issueRow(issueA.id)), updated_at: null }) === issueBefore, 'the issue is unchanged')
check(!!(await manager.from('pages').insert({ project_id: projA.id, name: 'Manager page' })).error, 'manager cannot add a page')
check(((await manager.from('pages').update({ hidden: false }).eq('id', hiddenA.id).select()).data ?? []).length === 0, 'manager cannot unhide a page')
check(((await manager.from('pages').update({ name: 'Renamed' }).eq('id', pageA.id).select()).data ?? []).length === 0, 'manager cannot rename a page')
check(((await manager.from('pages').delete().eq('id', pageA.id).select()).data ?? []).length === 0, 'manager cannot delete a page')
check(!!(await manager.from('components').insert({ project_id: projA.id, name: 'Footer' })).error, 'manager cannot add a component')
check(((await manager.from('components').update({ name: 'Nav' }).eq('id', compA.id).select()).data ?? []).length === 0, 'manager cannot edit a component')
check(((await manager.from('components').delete().eq('id', compA.id).select()).data ?? []).length === 0, 'manager cannot delete a component')
check(!!(await manager.from('projects').insert({ name: 'Manager project' })).error, 'manager cannot create a project')
check(((await manager.from('projects').update({ name: 'Renamed' }).eq('id', projA.id).select()).data ?? []).length === 0, 'manager cannot edit their project')
check(((await manager.from('projects').delete().eq('id', projA.id).select()).data ?? []).length === 0, 'manager cannot delete their project')
check(
  !!(await manager.from('issue_images').insert({ issue_id: issueA.id, project_id: projA.id, storage_path: `${projA.id}/issues/${issueA.id}/x.png` })).error,
  'manager cannot attach an issue image',
)
check(
  !!(await manager.from('component_images').insert({ component_id: compA.id, project_id: projA.id, storage_path: `${projA.id}/components/${compA.id}/x.png`, alt: 'x' })).error,
  'manager cannot attach a component image',
)
check(!!(await manager.storage.from(BUCKET).upload(`${projA.id}/issues/${issueA.id}/pm.png`, png)).error, 'manager cannot upload a screenshot')
check(((await manager.storage.from(BUCKET).remove([pathA])).data ?? []).length === 0, 'manager cannot delete a screenshot')
check(!!(await manager.from('common_issues').insert({ id: `pm-${run}`, platform: 'Desktop', number: 999, description: 'x' })).error, 'manager cannot add a common issue')
check(!!(await manager.from('app_owners').insert({ user_id: (await manager.auth.getUser()).data.user.id })).error, 'manager cannot make themselves an owner')
check(!!(await manager.rpc('make_owner', { owner_email: emails.manager })).error, 'manager cannot call make_owner')
check(Number(psql(`select count(*) from public.projects where id in ('${projA.id}', '${projB.id}')`)) === 2, 'both projects still exist')
check(Number(psql(`select count(*) from public.pages where project_id = '${projA.id}'`)) === 2, 'no page was added or removed')
check(Number(psql(`select count(*) from public.components where project_id = '${projA.id}'`)) === 1, 'no component was added or removed')

// ─── What a manager sees of the access list ───
const listA = (await manager.from('project_viewers').select('email, role').eq('project_id', projA.id)).data ?? []
check(listA.length === 5, 'manager sees every access row of their project')
check(((await manager.from('project_viewers').select('email').eq('project_id', projB.id)).data ?? []).length === 0, "manager sees nothing of another project's list")
check(((await viewer.from('project_viewers').select('email')).data ?? []).every((r) => r.email === emails.viewer), 'a viewer still sees only their own row')

// ─── Adding viewers directly (RLS) ───
const direct = `pm-direct-${run}@example.com`
{
  const { data, error } = await manager.from('project_viewers').insert({ project_id: projA.id, email: direct }).select().single()
  check(!error && data?.role === 'viewer', 'manager can add a viewer to their project')
  check(psql(`select invited_by from public.project_viewers where email = '${direct}'`) === (await manager.auth.getUser()).data.user.id, 'the row records the manager as inviter')
}
check(!!(await manager.from('project_viewers').insert({ project_id: projA.id, email: `pm-m2-${run}@example.com`, role: 'manager' })).error, 'manager cannot add a project manager')
check(!!(await manager.from('project_viewers').insert({ project_id: projB.id, email: `pm-b-${run}@example.com` })).error, 'manager cannot add viewers to another project')
check(!!(await manager.from('project_viewers').insert({ project_id: projA.id, email: `pm-spoof-${run}@example.com`, invited_by: ownerUid })).error, 'manager cannot record someone else as inviter')
const ownerSecondary = `pm-owner2-${run}@example.com`
await admin.auth.admin.createUser({ email: ownerSecondary, password, email_confirm: true })
psql(`select public.make_owner('${ownerSecondary}')`)
check(!!(await manager.from('project_viewers').insert({ project_id: projA.id, email: ownerSecondary })).error, "manager cannot add an owner's address")
check(!!(await manager.from('project_viewers').insert({ project_id: projA.id, email: ownerSecondary.toUpperCase() })).error, "manager cannot add an owner's address in another case")
check(rowCount(projA.id, ownerSecondary) === 0, "no row was created for the owner's address")
for (const [name, client] of [['viewer', viewer], ['stranger', stranger], ['unconfirmed manager', unconfirmed]]) {
  check(!!(await client.from('project_viewers').insert({ project_id: projA.id, email: `pm-${name.replace(' ', '')}-${run}@example.com` })).error, `${name} cannot add viewers`)
}
check(!!(await anon.from('project_viewers').insert({ project_id: projA.id, email: `pm-anon-${run}@example.com` })).error, 'anonymous caller cannot add viewers')

// ─── Removing viewers directly (RLS) ───
const del = async (client, projectId, email) =>
  ((await client.from('project_viewers').delete().eq('project_id', projectId).eq('email', email).select()).data ?? []).length
check((await del(manager, projA.id, direct)) === 1 && rowCount(projA.id, direct) === 0, 'manager can remove a viewer from their project')
check((await del(manager, projA.id, emails.coManager)) === 0 && rowCount(projA.id, emails.coManager) === 1, 'manager cannot remove another manager')
check((await del(manager, projA.id, emails.manager)) === 0 && rowCount(projA.id, emails.manager) === 1, 'manager cannot remove their own manager row')
check((await del(manager, projA.id, emails.owner)) === 0 && rowCount(projA.id, emails.owner) === 1, "manager cannot remove an owner's row")
check((await del(manager, projB.id, emails.viewerB)) === 0 && rowCount(projB.id, emails.viewerB) === 1, 'manager cannot remove viewers of another project')
check((await del(managerB, projA.id, emails.viewer)) === 0 && rowCount(projA.id, emails.viewer) === 1, "another project's manager cannot remove this project's viewers")
check((await del(viewer, projA.id, emails.viewer)) === 0, 'a viewer cannot remove access rows')
check((await del(unconfirmed, projA.id, emails.viewer)) === 0, 'an unconfirmed manager cannot remove access rows')

// ─── Inviting through manage-viewer ───
const invoke = (client, body) => client.functions.invoke('manage-viewer', { body })
const statusOf = ({ error }) => error?.context?.status ?? 200
const invite = (email, projectId, extra = {}) => ({ action: 'invite', projectId, email, sendLink: false, ...extra })
const invited = `pm-invited-${run}@example.com`
{
  const res = await invoke(manager, invite(invited, projA.id))
  check(statusOf(res) === 200 && res.data?.created === true, 'manager can invite a new viewer, which creates their account')
  check(res.data?.viewer?.role === 'viewer' && roleOf(projA.id, invited) === 'viewer', 'the invited person is a viewer')
  check(psql(`select email_confirmed_at is not null from auth.users where email = '${invited}'`) === 't', 'the invited account is confirmed')
}
check(statusOf(await invoke(manager, invite(invited, projA.id))) === 409, 'inviting someone who already has access is refused')
check(statusOf(await invoke(manager, invite(emails.viewerB, projA.id))) === 200 && rowCount(projA.id, emails.viewerB) === 1, 'manager can add an existing account')
const denied = [
  ['a project manager', invite(`pm-fn-m-${run}@example.com`, projA.id, { role: 'manager' }), 403],
  ['to another project', invite(`pm-fn-b-${run}@example.com`, projB.id), 403],
  ['to an unknown project', invite(`pm-fn-u-${run}@example.com`, '00000000-0000-0000-0000-000000000000'), 403],
  ["an owner's address", invite(ownerSecondary, projA.id), 403],
]
for (const [what, body, status] of denied) {
  const res = await invoke(manager, body)
  check(statusOf(res) === status, `manager cannot invite ${what} (${statusOf(res)})`)
  check(authUserCount(body.email) === (body.email === ownerSecondary ? 1 : 0), `no account was created for ${what}`)
}
check(rowCount(projA.id, ownerSecondary) === 0 && rowCount(projB.id, `pm-fn-b-${run}@example.com`) === 0, 'refused invites added no rows')
check(statusOf(await invoke(manager, invite(`pm-x-${run}@example.com`, projA.id, { role: 'owner' }))) === 400, 'an unknown role is rejected')
check(statusOf(await invoke(manager, { action: 'revoke', email: invited })) === 403, 'manager cannot delete a sign-in')
check(authUserCount(invited) === 1, 'the account still exists')
check(statusOf(await invoke(viewer, invite(`pm-v-${run}@example.com`, projA.id))) === 403, 'a viewer still gets 403')
check(statusOf(await invoke(unconfirmed, invite(`pm-uc-${run}@example.com`, projA.id))) >= 401, 'an unconfirmed manager cannot invite')
check(authUserCount(`pm-v-${run}@example.com`) + authUserCount(`pm-uc-${run}@example.com`) === 0, 'refused invites created no account')
{
  const ownerInvite = `pm-owner-invite-${run}@example.com`
  const res = await invoke(owner, invite(ownerInvite, projA.id, { role: 'manager' }))
  check(statusOf(res) === 200 && res.data?.viewer?.role === 'manager', 'owner can invite someone straight in as project manager')
  const again = await invoke(owner, invite(ownerInvite, projA.id))
  check(statusOf(again) === 200 && roleOf(projA.id, ownerInvite) === 'manager', 'a plain re-invite by the owner keeps the role')
}

// ─── Revoking the role takes the extra abilities away ───
check(!(await setRole(owner, projA.id, emails.manager, 'viewer')).error, 'owner can revoke the project manager role')
check(!!(await manager.from('project_viewers').insert({ project_id: projA.id, email: `pm-after-${run}@example.com` })).error, 'after demotion they cannot add viewers')
check(statusOf(await invoke(manager, invite(`pm-after2-${run}@example.com`, projA.id))) === 403, 'after demotion manage-viewer refuses them')
check((await del(manager, projA.id, emails.viewer)) === 0, 'after demotion they cannot remove viewers')
check(!(await manager.rpc('set_issue_status', { issue_id: issueA.id, new_status: 'Fixed' })).error, 'after demotion they keep viewer abilities')

// Cleanup
await owner.storage.from(BUCKET).remove([pathA])
await owner.from('projects').delete().in('id', [projA.id, projB.id])

console.log(failures ? `\n${failures} check(s) failed` : '\nAll project manager checks passed')
process.exit(failures ? 1 : 0)
