import { useId, useState, type FormEvent } from 'react'
import {
  EXAMPLE_KINDS,
  PLATFORMS,
  PRIORITIES,
  CATEGORIES,
  commonIssueHasTargetLink,
  commonIssueNumberTaken,
  nextCommonIssueNumber,
  type CommonIssue,
  type ExampleKind,
  type Platform,
  type Priority,
} from '../data/commonIssues'
import { getWcag, parseWcagList } from '../data/wcag'
import Dialog from './ui/Dialog'
import RequiredNote from './ui/RequiredNote'
import { button, hint, input, label } from './ui/styles'

type Props = {
  issue?: CommonIssue
  existing: readonly CommonIssue[]
  defaultPlatform: Platform
  onClose: () => void
  onSubmit: (issue: CommonIssue) => Promise<void>
}

type Fields = {
  platform: Platform
  number: string
  description: string
  expectedBehavior: string
  fix: string
  priority: Priority | ''
  wcagText: string
  category: string
  comments: string
  examples: CommonIssue['examples']
}

function fromIssue(issue: CommonIssue): Fields {
  return {
    platform: issue.platform,
    number: String(issue.number),
    description: issue.description,
    expectedBehavior: issue.expectedBehavior,
    fix: issue.fix,
    priority: issue.priority,
    wcagText: issue.wcag.join(', '),
    category: issue.category,
    comments: issue.comments,
    examples: issue.examples.map((example) => ({ ...example })),
  }
}

export default function CommonIssueForm({
  issue,
  existing,
  defaultPlatform,
  onClose,
  onSubmit,
}: Props) {
  const id = useId()
  const formId = `${id}-form`
  const [fields, setFields] = useState<Fields>(() =>
    issue
      ? fromIssue(issue)
      : {
          platform: defaultPlatform,
          number: String(nextCommonIssueNumber(existing, defaultPlatform)),
          description: '',
          expectedBehavior: '',
          fix: '',
          priority: '',
          wcagText: '',
          category: '',
          comments: '',
          examples: [],
        },
  )
  const [numberTouched, setNumberTouched] = useState(Boolean(issue))
  const [draftId] = useState(() => issue?.id ?? crypto.randomUUID())
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const categories = Array.from(
    new Set([
      ...CATEGORIES,
      ...existing.map((row) => row.category).filter(Boolean),
    ]),
  ).sort((a, b) => a.localeCompare(b))
  const wcagIds = parseWcagList(fields.wcagText)

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) =>
    setFields((current) => ({ ...current, [key]: value }))

  const updateExample = (
    index: number,
    patch: Partial<Fields['examples'][number]>,
  ) =>
    set(
      'examples',
      fields.examples.map((example, i) =>
        i === index ? { ...example, ...patch } : example,
      ),
    )

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const description = fields.description.trim()
    const number = Number(fields.number)
    if (!description) {
      setError('Enter a description of the common issue.')
      return
    }
    if (!Number.isInteger(number) || number < 1) {
      setError('Enter a number greater than zero.')
      return
    }
    if (commonIssueNumberTaken(existing, fields.platform, number, issue?.id)) {
      setError(
        `There is already a ${fields.platform} common issue numbered ${number}.`,
      )
      return
    }
    const examples = fields.examples
      .map((example) => ({
        ...example,
        label: example.label.trim(),
        url: example.url.trim(),
      }))
      .filter((example) => example.label || example.url)
    if (examples.some((example) => !example.label || !example.url)) {
      setError(
        'Each reference needs a label and a URL. Remove any reference you do not want to keep.',
      )
      return
    }
    const draft: CommonIssue = {
      id: draftId,
      platform: fields.platform,
      number,
      description,
      expectedBehavior: fields.expectedBehavior.trim(),
      fix: fields.fix.trim(),
      priority: fields.priority,
      wcag: parseWcagList(fields.wcagText),
      category: fields.category.trim(),
      comments: fields.comments.trim(),
      examples,
    }
    if (commonIssueHasTargetLink(draft)) {
      setError(
        'Common issues cannot include target.com or any link to target.com.',
      )
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSubmit(draft)
    } catch (err) {
      setSaving(false)
      const message =
        err instanceof Error
          ? err.message
          : 'Could not save the common issue. Please try again.'
      if (
        /target\.com|common_issues_content_ok|check constraint/i.test(message)
      ) {
        setError(
          'Common issues cannot include target.com or any link to target.com.',
        )
      } else if (
        /duplicate key|unique constraint|common_issues_platform_number/i.test(
          message,
        )
      ) {
        setError(
          `There is already a ${draft.platform} common issue numbered ${draft.number}.`,
        )
      } else {
        setError(message)
      }
    }
  }

  return (
    <Dialog
      size='lg'
      title={
        issue ? `Edit ${issue.platform} #${issue.number}` : 'Add common issue'
      }
      description='Saved in the library used to fill in a new issue. Existing audit issues are not changed.'
      onClose={onClose}
      footer={
        <>
          <button
            type='button'
            className={button('secondary')}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type='submit'
            form={formId}
            className={button('primary')}
            disabled={saving}
          >
            {saving
              ? 'Saving…'
              : issue
                ? 'Save common issue'
                : 'Add common issue'}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => void submit(event)}
        noValidate
        className='grid gap-4 sm:grid-cols-2'
      >
        <RequiredNote className='sm:col-span-2' />
        {error && (
          <p
            role='alert'
            className='m-0 rounded border border-danger-border bg-danger-bg px-3 py-2 text-[0.9375rem] font-semibold text-danger-text sm:col-span-2'
          >
            {error}
          </p>
        )}

        <div>
          <label htmlFor={`${id}-platform`} className={label}>
            Platform
          </label>
          <select
            id={`${id}-platform`}
            data-autofocus
            className={input}
            value={fields.platform}
            onChange={(event) => {
              const platform = event.target.value as Platform
              setFields((current) => ({
                ...current,
                platform,
                number:
                  issue || numberTouched
                    ? current.number
                    : String(nextCommonIssueNumber(existing, platform)),
              }))
            }}
          >
            {PLATFORMS.map((platform) => (
              <option key={platform}>{platform}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-number`} className={label}>
            Number{' '}
            <span aria-hidden='true' className='text-danger-text'>
              *
            </span>
          </label>
          <input
            id={`${id}-number`}
            className={input}
            inputMode='numeric'
            value={fields.number}
            onChange={(event) => {
              setNumberTouched(true)
              set('number', event.target.value)
            }}
            required
            aria-required='true'
          />
        </div>

        <div className='sm:col-span-2'>
          <label htmlFor={`${id}-description`} className={label}>
            Description{' '}
            <span aria-hidden='true' className='text-danger-text'>
              *
            </span>
          </label>
          <textarea
            id={`${id}-description`}
            rows={3}
            className={input}
            value={fields.description}
            onChange={(event) => set('description', event.target.value)}
            required
            aria-required='true'
          />
        </div>

        <div className='sm:col-span-2'>
          <label htmlFor={`${id}-expected`} className={label}>
            Expected behavior
          </label>
          <textarea
            id={`${id}-expected`}
            rows={2}
            className={input}
            value={fields.expectedBehavior}
            onChange={(event) => set('expectedBehavior', event.target.value)}
          />
        </div>

        <div className='sm:col-span-2'>
          <label htmlFor={`${id}-fix`} className={label}>
            Fix
          </label>
          <textarea
            id={`${id}-fix`}
            rows={4}
            className={input}
            value={fields.fix}
            onChange={(event) => set('fix', event.target.value)}
          />
        </div>

        <div>
          <label htmlFor={`${id}-priority`} className={label}>
            Priority (severity)
          </label>
          <select
            id={`${id}-priority`}
            className={input}
            value={fields.priority}
            onChange={(event) =>
              set('priority', event.target.value as Priority | '')
            }
          >
            <option value=''>Not set</option>
            {PRIORITIES.map((priority) => (
              <option key={priority}>{priority}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-category`} className={label}>
            Category
          </label>
          <input
            id={`${id}-category`}
            className={input}
            list={`${id}-categories`}
            value={fields.category}
            onChange={(event) => set('category', event.target.value)}
          />
          <datalist id={`${id}-categories`}>
            {categories.map((category) => (
              <option key={category} value={category} />
            ))}
          </datalist>
        </div>

        <div className='sm:col-span-2'>
          <label htmlFor={`${id}-wcag`} className={label}>
            WCAG success criteria
          </label>
          <input
            id={`${id}-wcag`}
            className={input}
            placeholder='e.g. 1.4.3, 4.1.2'
            value={fields.wcagText}
            onChange={(event) => set('wcagText', event.target.value)}
            aria-describedby={`${id}-wcag-hint`}
          />
          <div id={`${id}-wcag-hint`} className={hint}>
            {wcagIds.length ? (
              <ul className='m-0 list-none p-0'>
                {wcagIds.map((wcag) => {
                  const criterion = getWcag(wcag)
                  return (
                    <li key={wcag}>
                      <strong>{wcag}</strong>{' '}
                      {criterion
                        ? `${criterion.name} (Level ${criterion.level})`
                        : '— not a WCAG 2.2 criterion'}
                    </li>
                  )
                })}
              </ul>
            ) : (
              'Separate multiple criteria with commas.'
            )}
          </div>
        </div>

        <fieldset className='m-0 min-w-0 rounded-lg border border-divider p-4 sm:col-span-2'>
          <legend className='px-1 text-[0.9375rem] font-semibold text-ink'>
            Working examples and references
          </legend>
          {fields.examples.length === 0 && (
            <p className='m-0 mb-3 text-[0.875rem] text-slate'>
              No references added.
            </p>
          )}
          <ul className='m-0 grid list-none gap-3 p-0'>
            {fields.examples.map((example, index) => (
              <li
                key={index}
                className='grid items-end gap-2 sm:grid-cols-[8rem_1fr_1fr_auto]'
              >
                <div>
                  <label htmlFor={`${id}-ex-kind-${index}`} className={label}>
                    Type{' '}
                    <span className='sr-only'>for reference {index + 1}</span>
                  </label>
                  <select
                    id={`${id}-ex-kind-${index}`}
                    className={input}
                    value={example.kind}
                    onChange={(event) =>
                      updateExample(index, {
                        kind: event.target.value as ExampleKind,
                      })
                    }
                  >
                    {EXAMPLE_KINDS.map((kind) => (
                      <option key={kind}>{kind}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${id}-ex-label-${index}`} className={label}>
                    Label{' '}
                    <span className='sr-only'>for reference {index + 1}</span>
                  </label>
                  <input
                    id={`${id}-ex-label-${index}`}
                    className={input}
                    value={example.label}
                    onChange={(event) =>
                      updateExample(index, { label: event.target.value })
                    }
                  />
                </div>
                <div>
                  <label htmlFor={`${id}-ex-url-${index}`} className={label}>
                    URL{' '}
                    <span className='sr-only'>for reference {index + 1}</span>
                  </label>
                  <input
                    id={`${id}-ex-url-${index}`}
                    type='url'
                    className={input}
                    value={example.url}
                    onChange={(event) =>
                      updateExample(index, { url: event.target.value })
                    }
                  />
                </div>
                <button
                  type='button'
                  className={button('ghost', 'text-danger-text')}
                  onClick={() =>
                    set(
                      'examples',
                      fields.examples.filter((_, item) => item !== index),
                    )
                  }
                >
                  Remove<span className='sr-only'> reference {index + 1}</span>
                </button>
              </li>
            ))}
          </ul>
          <button
            type='button'
            className={button('secondary', 'mt-3')}
            onClick={() =>
              set('examples', [
                ...fields.examples,
                { kind: 'External', label: '', url: '' },
              ])
            }
          >
            Add reference
          </button>
        </fieldset>

        <div className='sm:col-span-2'>
          <label htmlFor={`${id}-comments`} className={label}>
            Comments
          </label>
          <textarea
            id={`${id}-comments`}
            rows={2}
            className={input}
            value={fields.comments}
            onChange={(event) => set('comments', event.target.value)}
          />
        </div>
      </form>
    </Dialog>
  )
}
