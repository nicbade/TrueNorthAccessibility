import { useId, useState, type FormEvent } from 'react'
import { addViewer, removeViewer, revokeAccount, setViewerRole, useAuditData } from './store'
import type { Project, ProjectRole, ProjectViewer } from './types'
import Badge from './ui/Badge'
import { button, card, hint, input, label } from './ui/styles'
import { useConfirm } from './ui/ConfirmDialog'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function ViewerAccess({ project }: { project: Project }) {
  const [confirm, confirmDialog] = useConfirm()
  const id = useId()
  const { viewers, isOwner } = useAuditData()
  const list = viewers.filter((v) => v.projectId === project.id)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<ProjectRole>('viewer')
  const [sendLink, setSendLink] = useState(true)
  const [busy, setBusy] = useState(false)
  const [fieldError, setFieldError] = useState('')
  const [message, setMessage] = useState('')
  const [noAccess, setNoAccess] = useState('')

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    const value = email.trim()
    setMessage('')
    setNoAccess('')
    if (!EMAIL_RE.test(value)) {
      setFieldError('Enter an email address, like name@example.com.')
      requestAnimationFrame(() => document.getElementById(`${id}-email`)?.focus())
      return
    }
    if (list.some((v) => v.email.toLowerCase() === value.toLowerCase())) {
      setFieldError(`${value} already has access to this project.`)
      requestAnimationFrame(() => document.getElementById(`${id}-email`)?.focus())
      return
    }
    setFieldError('')
    setBusy(true)
    try {
      const result = await addViewer(project.id, value, sendLink, isOwner ? role : undefined)
      const note = !sendLink
        ? ' They can sign in at this page with that address.'
        : result.emailed
          ? ' A sign-in link was emailed to them.'
          : ' The sign-in email could not be sent; ask them to sign in at this page with that address.'
      const granted = result.viewer.role === 'manager' ? 'is now a project manager of' : 'can now view'
      setMessage(`${value} ${granted} this project.${note}`)
      setEmail('')
      setRole('viewer')
    } catch (err) {
      setFieldError(err instanceof Error ? err.message : 'Could not add the viewer.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async ({ email: viewerEmail, role: viewerRole }: ProjectViewer) => {
    const who = viewerRole === 'manager' ? 'project manager' : 'viewer'
    const ok = await confirm({
      title: `Remove ${who}?`,
      message: `${viewerEmail} will no longer be able to see ${project.name}. You can invite them again later.`,
      confirmLabel: `Remove ${who}`,
    })
    if (!ok) return
    try {
      await removeViewer(project.id, viewerEmail)
      const elsewhere = viewers.some(
        (v) => v.email.toLowerCase() === viewerEmail.toLowerCase() && v.projectId !== project.id,
      )
      setMessage(
        `${viewerEmail} no longer has access to this project.${
          elsewhere ? '' : ' They cannot see any project now.'
        }`,
      )
      setNoAccess(elsewhere || !isOwner ? '' : viewerEmail)
      document.getElementById(`${id}-email`)?.focus()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not remove the viewer.')
    }
  }

  const changeRole = async ({ email: viewerEmail, role: current }: ProjectViewer) => {
    const next: ProjectRole = current === 'manager' ? 'viewer' : 'manager'
    setNoAccess('')
    try {
      await setViewerRole(project.id, viewerEmail, next)
      setMessage(
        next === 'manager'
          ? `${viewerEmail} is now a project manager and can add and remove viewers of this project.`
          : `${viewerEmail} is now a viewer and can no longer add or remove viewers.`,
      )
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not change their role.')
    }
  }

  const revoke = async () => {
    const target = noAccess
    const ok = await confirm({
      title: 'Delete their sign-in?',
      message: `${target} will no longer be able to sign in to Audit Hub. Their comments stay. You can invite them again later.`,
      confirmLabel: 'Delete sign-in',
    })
    if (!ok) return
    try {
      const { deleted } = await revokeAccount(target)
      setNoAccess('')
      setMessage(deleted ? `${target} can no longer sign in.` : `${target} had no sign-in to delete.`)
      document.getElementById(`${id}-email`)?.focus()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not delete their sign-in.')
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-8">
      <h2 id={`${id}-heading`} className="m-0 mb-3 font-serif text-2xl">
        Viewer access
      </h2>
      <div className={`${card} p-5`}>
        <p className="m-0 text-[0.9375rem] text-slate">
          Viewers can see this project's dashboard, pages, issues and screenshots, export to Excel, comment and
          change an issue's status. They cannot make other changes. Project managers can do the same, and can also
          add and remove viewers of this project.
          {isOwner ? ' Only owners can make someone a project manager.' : ' Only owners can add project managers.'}
        </p>
        <form onSubmit={(e) => void invite(e)} noValidate className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <label htmlFor={`${id}-email`} className={label}>
              Viewer email
            </label>
            <input
              id={`${id}-email`}
              type="email"
              autoComplete="off"
              className={input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? `${id}-error` : `${id}-hint`}
            />
            {fieldError ? (
              <p id={`${id}-error`} role="alert" className="m-0 mt-1 text-sm font-semibold text-danger-text">
                {fieldError}
              </p>
            ) : (
              <p id={`${id}-hint`} className={hint}>
                They sign in with this address to get read-only access.
              </p>
            )}
          </div>
          {isOwner && (
            <div>
              <label htmlFor={`${id}-role`} className={label}>
                Access
              </label>
              <select
                id={`${id}-role`}
                className={`${input} mb-7`}
                value={role}
                onChange={(e) => setRole(e.target.value === 'manager' ? 'manager' : 'viewer')}
              >
                <option value="viewer">Viewer</option>
                <option value="manager">Project manager</option>
              </select>
            </div>
          )}
          <div className="flex items-center gap-2 pb-7">
            <input
              id={`${id}-send`}
              type="checkbox"
              className="h-4 w-4 accent-forest"
              checked={sendLink}
              onChange={(e) => setSendLink(e.target.checked)}
            />
            <label htmlFor={`${id}-send`} className="text-[0.9375rem] text-ink">
              Email them a sign-in link
            </label>
          </div>
          <button type="submit" className={button('primary', 'mb-7')} disabled={busy}>
            {busy ? 'Inviting…' : role === 'manager' ? 'Invite project manager' : 'Invite viewer'}
          </button>
        </form>
        <div role="status" aria-live="polite" className="text-[0.9375rem]">
          {message && <p className="m-0 mt-1">{message}</p>}
        </div>
        {noAccess && (
          <button type="button" className={button('secondary', 'mt-2')} onClick={() => void revoke()}>
            Also delete their sign-in
            <span className="sr-only"> for {noAccess}</span>
          </button>
        )}
        {list.length === 0 ? (
          <p className="m-0 mt-3 text-[0.9375rem] text-slate">
            No viewers yet. Only owners can see this project.
          </p>
        ) : (
          <ul aria-label="Viewers" className="m-0 mt-3 grid list-none gap-2 p-0">
            {list.map((v) => (
              <li
                key={v.email}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-divider bg-cream px-3 py-2"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="break-all text-base">{v.email}</span>
                  {v.role === 'manager' && <Badge kind="neutral" value="Project manager" />}
                </span>
                {(isOwner || v.role === 'viewer') && (
                  <span className="flex flex-wrap gap-2">
                    {isOwner && (
                      <button type="button" className={button('ghost')} onClick={() => void changeRole(v)}>
                        {v.role === 'manager' ? 'Make viewer' : 'Make project manager'}
                        <span className="sr-only"> {v.email}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={button('ghost', 'text-danger-text')}
                      onClick={() => void remove(v)}
                    >
                      Remove<span className="sr-only"> {v.email}</span>
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {confirmDialog}
    </section>
  )
}
