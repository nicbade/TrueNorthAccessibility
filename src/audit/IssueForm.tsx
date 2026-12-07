import { useId, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import {
  CATEGORIES,
  EXAMPLE_KINDS,
  PRIORITIES,
  type CommonIssue,
  type ExampleKind,
  type Platform,
  type Priority,
} from '../data/commonIssues'
import { getWcag, parseWcagList } from '../data/wcag'
import CommonIssueSearch from './CommonIssueSearch'
import ComponentForm from './ComponentForm'
import IssueImagesField, { addFiles } from './IssueImagesField'
import { imageFilesFrom } from './issueImages'
import { createComponent, useAuditData } from './store'
import { STATUSES, type Issue, type IssueDraft, type IssueStatus } from './types'
import Dialog from './ui/Dialog'
import RequiredNote from './ui/RequiredNote'
import { button, hint, input, label } from './ui/styles'

type Props = {
  issue?: Issue
  projectId: string
  platform: Platform
  pageName: string
  onSubmit: (draft: IssueDraft, pending: Map<string, Blob>) => Promise<void>
  onClose: () => void
}

const NEW_COMPONENT = '__new_component__'

type FormState = Omit<IssueDraft, 'wcag'> & { wcagText: string }

const EMPTY: FormState = {
  description: '',
  expectedBehavior: '',
  fix: '',
  priority: '',
  examples: [],
  wcagText: '',
  category: '',
  comments: '',
  status: 'Open',
  location: '',
  siteWide: false,
  componentId: null,
  commonIssueId: null,
  images: [],
}

function fromIssue(issue: Issue): FormState {
  const { wcag, ...rest } = issue
  return { ...EMPTY, ...rest, wcagText: wcag.join(', ') }
}

export default function IssueForm({ issue, projectId, platform, pageName, onSubmit, onClose }: Props) {
  const id = useId()
  const { isOwner, components: allComponents, commonIssues } = useAuditData()
  const components = allComponents.filter((c) => c.projectId === projectId)
  const [creatingComponent, setCreatingComponent] = useState(false)
  const componentRef = useRef<HTMLSelectElement>(null)
  const formId = `${id}-form`
  const [values, setValues] = useState<FormState>(() => (issue ? fromIssue(issue) : EMPTY))
  const [error, setError] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const descRef = useRef<HTMLTextAreaElement>(null)
  const pending = useRef(new Map<string, Blob>()).current

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setValues((v) => ({ ...v, [key]: value }))

  const applyCommon = (c: CommonIssue) => {
    setValues((v) => ({
      ...v,
      description: c.description,
      expectedBehavior: c.expectedBehavior,
      fix: c.fix,
      priority: c.priority,
      examples: c.examples.map((e) => ({ ...e })),
      wcagText: c.wcag.join(', '),
      category: c.category,
      comments: c.comments,
      commonIssueId: c.id,
    }))
    setError('')
    setAnnouncement(
      `Filled the form from ${c.platform} common issue ${c.number}. All fields remain editable.`,
    )
  }

  const wcagIds = parseWcagList(values.wcagText)
  const source = values.commonIssueId ? commonIssues.find((c) => c.id === values.commonIssueId) : undefined
  const categories = Array.from(
    new Set([...CATEGORIES, ...commonIssues.map((issue) => issue.category).filter(Boolean)]),
  ).sort((a, b) => a.localeCompare(b))

  const onPaste = async (e: ClipboardEvent) => {
    const files = imageFilesFrom(e.clipboardData.items)
    if (!files.length) return
    e.preventDefault()
    const result = await addFiles(files, values.images, pending)
    set('images', result.images)
    setAnnouncement(
      `${result.added.length} pasted screenshot${result.added.length === 1 ? '' : 's'} added. Add alt text describing ${
        result.added.length === 1 ? 'it' : 'each one'
      }.`,
    )
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!values.description.trim()) {
      setError('Enter a description of the issue.')
      // Focus after the render that marks the field invalid, so it is announced with its error.
      requestAnimationFrame(() => descRef.current?.focus())
      return
    }
    const { wcagText, ...rest } = values
    setSaving(true)
    setSaveError('')
    try {
      await onSubmit(
        {
          ...rest,
          description: values.description.trim(),
          wcag: parseWcagList(wcagText),
          examples: values.examples.filter((x) => x.label.trim() || x.url.trim()),
          images: values.images.map((img) => ({ ...img, alt: img.alt.trim() })),
        },
        pending,
      )
    } catch (err) {
      setSaving(false)
      setAnnouncement('')
      setSaveError(err instanceof Error ? err.message : 'Could not save the issue. Please try again.')
    }
  }

  const updateExample = (index: number, patch: Partial<FormState['examples'][number]>) =>
    set(
      'examples',
      values.examples.map((x, i) => (i === index ? { ...x, ...patch } : x)),
    )

  return (
    <Dialog
      size="lg"
      title={issue ? `Edit issue #${issue.number}` : 'Add issue'}
      description={`Page: ${pageName}`}
      onClose={onClose}
      onPaste={(e) => void onPaste(e)}
      footer={
        <>
          <button type="button" className={button('secondary')} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className={button('primary')} disabled={saving}>
            {saving ? 'Saving…' : issue ? 'Save issue' : 'Add issue'}
          </button>
        </>
      }
    >
      <CommonIssueSearch defaultPlatform={platform} onSelect={applyCommon} />
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <form
        id={formId}
        onSubmit={(e) => void submit(e)}
        noValidate
        className="mt-5 grid gap-4 sm:grid-cols-2"
      >
        <RequiredNote className="sm:col-span-2" />
        {saveError && (
          <p
            role="alert"
            className="m-0 rounded border border-danger-border bg-danger-bg px-3 py-2 text-[0.9375rem] font-semibold text-danger-text sm:col-span-2"
          >
            {saveError}
          </p>
        )}
        {source && (
          <p className="m-0 flex flex-wrap items-center gap-2 rounded-md bg-surface px-3 py-2 text-[0.875rem] text-ink sm:col-span-2">
            <span>
              Based on common issue{' '}
              <strong>
                {source.platform} #{source.number}
              </strong>
              .
            </span>
            <button
              type="button"
              className="cursor-pointer font-semibold text-forest underline underline-offset-2"
              onClick={() => set('commonIssueId', null)}
            >
              Unlink
            </button>
          </p>
        )}

        <div className="sm:col-span-2">
          <label htmlFor={`${id}-description`} className={label}>
            Description{' '}
            <span aria-hidden="true" className="text-danger-text">
              *
            </span>
          </label>
          <textarea
            id={`${id}-description`}
            ref={descRef}
            rows={3}
            className={input}
            value={values.description}
            onChange={(e) => set('description', e.target.value)}
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-description-error` : undefined}
          />
          {error && (
            <p
              id={`${id}-description-error`}
              role="alert"
              className="m-0 mt-1 text-[0.875rem] font-semibold text-danger-text"
            >
              {error}
            </p>
          )}
        </div>

        <div className="sm:col-span-2">
          <label htmlFor={`${id}-expected`} className={label}>
            Expected behavior
          </label>
          <textarea
            id={`${id}-expected`}
            rows={2}
            className={input}
            value={values.expectedBehavior}
            onChange={(e) => set('expectedBehavior', e.target.value)}
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor={`${id}-fix`} className={label}>
            Fix
          </label>
          <textarea
            id={`${id}-fix`}
            rows={4}
            className={input}
            value={values.fix}
            onChange={(e) => set('fix', e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={`${id}-priority`} className={label}>
            Priority (severity)
          </label>
          <select
            id={`${id}-priority`}
            className={input}
            value={values.priority}
            onChange={(e) => set('priority', e.target.value as Priority | '')}
          >
            <option value="">Not set</option>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-status`} className={label}>
            Status
          </label>
          <select
            id={`${id}-status`}
            className={input}
            value={values.status}
            onChange={(e) => set('status', e.target.value as IssueStatus)}
          >
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-wcag`} className={label}>
            WCAG success criteria
          </label>
          <input
            id={`${id}-wcag`}
            className={input}
            placeholder="e.g. 1.4.3, 4.1.2"
            value={values.wcagText}
            onChange={(e) => set('wcagText', e.target.value)}
            aria-describedby={`${id}-wcag-hint`}
          />
          <div id={`${id}-wcag-hint`} className={hint}>
            {wcagIds.length ? (
              <ul className="m-0 list-none p-0">
                {wcagIds.map((w) => {
                  const c = getWcag(w)
                  return (
                    <li key={w}>
                      <strong>{w}</strong> {c ? `${c.name} (Level ${c.level})` : '— not a WCAG 2.2 criterion'}
                    </li>
                  )
                })}
              </ul>
            ) : (
              'Separate multiple criteria with commas.'
            )}
          </div>
        </div>

        <div>
          <label htmlFor={`${id}-category`} className={label}>
            Category
          </label>
          <input
            id={`${id}-category`}
            className={input}
            list={`${id}-categories`}
            value={values.category}
            onChange={(e) => set('category', e.target.value)}
          />
          <datalist id={`${id}-categories`}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        <div>
          <label htmlFor={`${id}-location`} className={label}>
            Location or element
          </label>
          <input
            id={`${id}-location`}
            className={input}
            placeholder="e.g. Header search button, #promo-carousel"
            value={values.location}
            onChange={(e) => set('location', e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={`${id}-component`} className={label}>
            Component
          </label>
          <select
            id={`${id}-component`}
            className={input}
            ref={componentRef}
            value={values.componentId ?? ''}
            onChange={(e) => {
              // The select stays on the current component until the new one is saved, so Cancel restores it.
              if (e.target.value === NEW_COMPONENT) setCreatingComponent(true)
              else set('componentId', e.target.value || null)
            }}
            aria-describedby={`${id}-component-hint`}
          >
            <option value="">None</option>
            {components.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {isOwner && <option value={NEW_COMPONENT}>+ New component…</option>}
          </select>
          <p id={`${id}-component-hint`} className={`m-0 ${hint}`}>
            {components.length
              ? 'The shared part of the site this issue belongs to. Its component page lists every attached issue.'
              : isOwner
                ? 'This project has no components yet. Choose "+ New component…" to add one.'
                : 'This project has no components yet.'}
          </p>
        </div>

        <div className="flex items-start gap-2 sm:col-span-2">
          <input
            id={`${id}-site-wide`}
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-forest"
            checked={values.siteWide}
            onChange={(e) => set('siteWide', e.target.checked)}
            aria-describedby={`${id}-site-wide-hint`}
          />
          <div>
            <label htmlFor={`${id}-site-wide`} className="text-[0.9375rem] font-semibold text-ink">
              Site-wide issue
            </label>
            <p id={`${id}-site-wide-hint`} className="m-0 text-sm leading-5 text-slate">
              Check this when the problem appears across the site (for example in the header, footer or a
              shared component), not just on {pageName}.
            </p>
          </div>
        </div>

        <IssueImagesField
          images={values.images}
          pending={pending}
          onChange={(images) => set('images', images)}
          onAnnounce={setAnnouncement}
        />

        <fieldset className="m-0 min-w-0 rounded-lg border border-divider p-4 sm:col-span-2">
          <legend className="px-1 text-[0.9375rem] font-semibold text-ink">
            Working examples and references
          </legend>
          {values.examples.length === 0 && (
            <p className="m-0 mb-3 text-[0.875rem] text-slate">No references added.</p>
          )}
          <ul className="m-0 grid list-none gap-3 p-0">
            {values.examples.map((ex, i) => (
              <li key={i} className="grid items-end gap-2 sm:grid-cols-[8rem_1fr_1fr_auto]">
                <div>
                  <label htmlFor={`${id}-ex-kind-${i}`} className={label}>
                    Type <span className="sr-only">for reference {i + 1}</span>
                  </label>
                  <select
                    id={`${id}-ex-kind-${i}`}
                    className={input}
                    value={ex.kind}
                    onChange={(e) => updateExample(i, { kind: e.target.value as ExampleKind })}
                  >
                    {EXAMPLE_KINDS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${id}-ex-label-${i}`} className={label}>
                    Label <span className="sr-only">for reference {i + 1}</span>
                  </label>
                  <input
                    id={`${id}-ex-label-${i}`}
                    className={input}
                    value={ex.label}
                    onChange={(e) => updateExample(i, { label: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`${id}-ex-url-${i}`} className={label}>
                    URL <span className="sr-only">for reference {i + 1}</span>
                  </label>
                  <input
                    id={`${id}-ex-url-${i}`}
                    type="url"
                    className={input}
                    value={ex.url}
                    onChange={(e) => updateExample(i, { url: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className={button('ghost', 'text-danger-text')}
                  onClick={() =>
                    set(
                      'examples',
                      values.examples.filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove<span className="sr-only"> reference {i + 1}</span>
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={button('secondary', 'mt-3')}
            onClick={() => set('examples', [...values.examples, { kind: 'External', label: '', url: '' }])}
          >
            Add reference
          </button>
        </fieldset>

        <div className="sm:col-span-2">
          <label htmlFor={`${id}-comments`} className={label}>
            Comments
          </label>
          <textarea
            id={`${id}-comments`}
            rows={2}
            className={input}
            value={values.comments}
            onChange={(e) => set('comments', e.target.value)}
          />
        </div>
      </form>

      {creatingComponent && (
        <ComponentForm
          description="It is added to the project and selected for this issue. The rest of the issue form is kept."
          onClose={() => {
            setCreatingComponent(false)
            setAnnouncement('No component added. The Component selection is unchanged.')
            requestAnimationFrame(() => componentRef.current?.focus())
          }}
          onSubmit={async (input, images, pending) => {
            const created = await createComponent(projectId, input, images, pending)
            set('componentId', created.id)
            setCreatingComponent(false)
            setAnnouncement(`Component "${created.name}" added and selected.`)
            requestAnimationFrame(() => componentRef.current?.focus())
          }}
        />
      )}
    </Dialog>
  )
}
