import { useEffect, useMemo, useRef, useState } from 'react'
import {
  PLATFORMS,
  containsTargetLink,
  searchCommonIssues,
  type CommonIssue,
  type Platform,
} from '../data/commonIssues'
import {
  createCommonIssue,
  deleteCommonIssue,
  updateCommonIssue,
  useAuditData,
} from './store'
import CommonIssueForm from './CommonIssueForm'
import { externalHref } from './links'
import Badge from './ui/Badge'
import { useConfirm } from './ui/ConfirmDialog'
import { button, card, input, label, link } from './ui/styles'

const BATCH_SIZE = 20

export default function CommonIssuesView() {
  const data = useAuditData()
  const [confirm, confirmDialog] = useConfirm()
  const [query, setQuery] = useState('')
  const [platform, setPlatform] = useState<Platform | 'All'>('All')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<CommonIssue | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [actionError, setActionError] = useState('')
  const editable = data.commonIssuesPersisted
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE)
  const [revealId, setRevealId] = useState<string | null>(null)
  const focusIdRef = useRef<string | null>(null)
  const shown = useMemo(
    () =>
      searchCommonIssues(
        data.commonIssues,
        query,
        platform,
        Math.max(data.commonIssues.length, 1),
      ),
    [data.commonIssues, query, platform],
  )
  const visible = shown.slice(0, visibleCount)
  const remaining = shown.length - visible.length
  const nextBatch = Math.min(BATCH_SIZE, remaining)
  const filtered = query.trim() !== '' || platform !== 'All'
  const noun = `${filtered ? 'matching ' : ''}common issue${
    shown.length === 1 ? '' : 's'
  }`
  const shownLabel =
    shown.length === 0
      ? data.commonIssues.length === 0
        ? 'No common issues'
        : 'No matching common issues'
      : remaining === 0
        ? `Showing ${shown.length === 1 ? '' : 'all '}${shown.length} ${noun}`
        : `Showing ${visible.length} of ${shown.length} ${noun}`

  const changeQuery = (value: string) => {
    setQuery(value)
    setVisibleCount(BATCH_SIZE)
  }
  const changePlatform = (value: Platform | 'All') => {
    setPlatform(value)
    setVisibleCount(BATCH_SIZE)
  }
  const showMore = () => {
    focusIdRef.current = shown[visible.length]?.id ?? null
    setVisibleCount(visible.length + BATCH_SIZE)
  }

  useEffect(() => {
    const id = focusIdRef.current
    if (!id) return
    focusIdRef.current = null
    document.getElementById(`common-issue-${id}-title`)?.focus()
  }, [visibleCount])

  useEffect(() => {
    if (!revealId) return
    const index = shown.findIndex((issue) => issue.id === revealId)
    if (index === -1) return
    if (index >= visibleCount) {
      setVisibleCount(Math.ceil((index + 1) / BATCH_SIZE) * BATCH_SIZE)
      return
    }
    setRevealId(null)
    document
      .getElementById(`common-issue-${revealId}`)
      ?.scrollIntoView({ block: 'center' })
  }, [revealId, shown, visibleCount])

  const remove = async (issue: CommonIssue) => {
    const ok = await confirm({
      title: `Remove ${issue.platform} #${issue.number}?`,
      message: issue.description,
      detail:
        'Issues already added to a project keep their text. This cannot be undone.',
      confirmLabel: 'Remove common issue',
    })
    if (!ok) return
    setActionError('')
    try {
      await deleteCommonIssue(issue.id)
      setAnnouncement(`Removed ${issue.platform} number ${issue.number}.`)
    } catch (err) {
      setAnnouncement('')
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not remove the common issue.',
      )
    }
  }

  return (
    <>
      <div className='flex flex-wrap items-end justify-between gap-4'>
        <div>
          <h1 tabIndex={-1} className='m-0 font-serif text-3xl'>
            Common issues
          </h1>
          <p className='m-0 mt-1 max-w-3xl text-base text-slate'>
            The library used to fill in a new issue. Only an owner can see or
            change it.
          </p>
        </div>
        {editable && (
          <button
            type='button'
            className={button('primary')}
            onClick={() => setCreating(true)}
          >
            <span aria-hidden='true'>+</span> Add common issue
          </button>
        )}
      </div>

      {!editable && (
        <p
          role='status'
          className='m-0 mt-4 rounded border border-divider bg-surface px-3 py-2 text-[0.9375rem] text-ink'
        >
          This list is the built-in library and is read-only until the database
          update that stores common issues is applied.
        </p>
      )}

      {actionError && (
        <p
          role='alert'
          className='m-0 mt-4 rounded border border-danger-border bg-danger-bg px-3 py-2 text-[0.9375rem] font-semibold text-danger-text'
        >
          {actionError}
        </p>
      )}

      <div className='mt-6 grid gap-3 sm:grid-cols-[1fr_12rem] sm:items-end'>
        <div>
          <label htmlFor='common-issue-search' className={label}>
            Search common issues
          </label>
          <input
            id='common-issue-search'
            type='search'
            className={input}
            value={query}
            placeholder='Description, WCAG, category, or fix'
            onChange={(event) => changeQuery(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor='common-issue-platform' className={label}>
            Platform
          </label>
          <select
            id='common-issue-platform'
            className={input}
            value={platform}
            onChange={(event) =>
              changePlatform(event.target.value as Platform | 'All')
            }
          >
            <option value='All'>All ({data.commonIssues.length})</option>
            {PLATFORMS.map((item) => (
              <option key={item} value={item}>
                {item} (
                {
                  data.commonIssues.filter((issue) => issue.platform === item)
                    .length
                }
                )
              </option>
            ))}
          </select>
        </div>
      </div>
      <p role='status' className='m-0 mt-3 text-[0.9375rem] text-slate'>
        {shownLabel}
      </p>
      <div className='sr-only' role='status' aria-live='polite'>
        {announcement}
      </div>

      {shown.length === 0 ? (
        <div className={`${card} mt-4 p-8 text-center`}>
          <h2 className='m-0 font-serif text-2xl'>
            {data.commonIssues.length === 0
              ? 'No common issues yet'
              : 'No matching common issues'}
          </h2>
          <p className='mx-auto mt-2 text-base text-slate'>
            {data.commonIssues.length === 0
              ? editable
                ? 'Add a common issue to use it when filling in a new audit issue.'
                : 'The common issues library is not available yet.'
              : 'Try a different search or platform.'}
          </p>
        </div>
      ) : (
        <ul className='m-0 mt-4 grid grid-cols-[minmax(0,1fr)] list-none gap-3 p-0'>
          {visible.map((issue) => (
            <li
              key={issue.id}
              id={`common-issue-${issue.id}`}
              className={`${card} min-w-0 break-words p-4`}
            >
              <div className='flex flex-wrap items-start justify-between gap-3'>
                <div className='min-w-0 flex-1 basis-56'>
                  <h2
                    id={`common-issue-${issue.id}-title`}
                    tabIndex={-1}
                    className='m-0 text-lg font-semibold leading-6 text-ink'
                  >
                    {issue.description}
                  </h2>
                  <p className='m-0 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.875rem] text-slate'>
                    <span className='font-semibold text-ink'>
                      {issue.platform} #{issue.number}
                    </span>
                    {issue.priority ? (
                      <Badge
                        kind='priority'
                        value={issue.priority}
                        srPrefix='Severity'
                      />
                    ) : (
                      <span>Severity not set</span>
                    )}
                    {issue.category && <span>{issue.category}</span>}
                    {issue.wcag.length > 0 && (
                      <span>WCAG {issue.wcag.join(', ')}</span>
                    )}
                  </p>
                </div>
                {editable && (
                  <div className='flex flex-wrap gap-2'>
                    <button
                      type='button'
                      className={button('secondary', 'px-3 py-1.5')}
                      onClick={() => setEditing(issue)}
                    >
                      Edit
                      <span className='sr-only'>
                        {' '}
                        {issue.platform} #{issue.number}: {issue.description}
                      </span>
                    </button>
                    <button
                      type='button'
                      className={button('danger', 'px-3 py-1.5')}
                      onClick={() => void remove(issue)}
                    >
                      Remove
                      <span className='sr-only'>
                        {' '}
                        {issue.platform} #{issue.number}: {issue.description}
                      </span>
                    </button>
                  </div>
                )}
              </div>
              {issue.expectedBehavior && (
                <p className='m-0 mt-3 text-[0.9375rem] leading-5 text-ink'>
                  <span className='font-semibold'>Expected behavior: </span>
                  {issue.expectedBehavior}
                </p>
              )}
              {issue.fix && (
                <p className='m-0 mt-2 text-[0.9375rem] leading-5 whitespace-pre-wrap text-ink'>
                  <span className='font-semibold'>Fix: </span>
                  {issue.fix}
                </p>
              )}
              {issue.examples.some(
                (example) => example.url && !containsTargetLink(example.url),
              ) && (
                <ul className='m-0 mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[0.9375rem]'>
                  {issue.examples
                    .filter(
                      (example) =>
                        example.url &&
                        !containsTargetLink(example.url) &&
                        !containsTargetLink(example.label),
                    )
                    .map((example) => (
                      <li key={`${example.kind}-${example.url}`}>
                        <a
                          href={externalHref(example.url)}
                          target='_blank'
                          rel='noopener noreferrer'
                          className={`break-all ${link}`}
                        >
                          {example.label || example.url}
                          <span className='sr-only'>
                            {' '}
                            ({example.kind}, opens in a new tab)
                          </span>
                        </a>
                      </li>
                    ))}
                </ul>
              )}
              {issue.comments && (
                <p className='m-0 mt-2 text-[0.9375rem] leading-5 text-slate'>
                  <span className='font-semibold text-ink'>Comments: </span>
                  {issue.comments}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {remaining > 0 && (
        <div className='mt-4 flex justify-center'>
          <button
            type='button'
            className={button('secondary', 'flex-wrap text-center')}
            onClick={showMore}
          >
            Show {nextBatch} more common issue{nextBatch === 1 ? '' : 's'}
            {remaining > nextBatch && (
              <>
                {' '}
                <span>({remaining} remaining)</span>
              </>
            )}
          </button>
        </div>
      )}

      {confirmDialog}
      {creating && (
        <CommonIssueForm
          existing={data.commonIssues}
          defaultPlatform={platform === 'All' ? 'Desktop' : platform}
          onClose={() => setCreating(false)}
          onSubmit={async (draft) => {
            const saved = await createCommonIssue(draft)
            setCreating(false)
            changeQuery('')
            changePlatform('All')
            setAnnouncement(`Added ${saved.platform} number ${saved.number}.`)
            setRevealId(saved.id)
          }}
        />
      )}
      {editing && (
        <CommonIssueForm
          issue={editing}
          existing={data.commonIssues}
          defaultPlatform={editing.platform}
          onClose={() => setEditing(null)}
          onSubmit={async (draft) => {
            await updateCommonIssue(draft)
            setEditing(null)
            setAnnouncement(`Saved ${draft.platform} number ${draft.number}.`)
          }}
        />
      )}
    </>
  )
}
