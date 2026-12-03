import { getWcag } from './wcag'

export type Platform = 'Desktop' | 'iOS' | 'Mobile'
export type Priority = 'Blocker' | 'Critical' | 'Major' | 'Minor' | 'UX / Content'
export type ExampleKind = 'Internal' | 'External' | 'iOS' | 'Android'

export type WorkingExample = {
  kind: ExampleKind
  label: string
  url: string
}

/**
 * One row of the common issues library (originally the Desktop, iOS and Mobile
 * sheets). Audit Hub reads and edits these rows in public.common_issues.
 * `fix` is the recommendation. Mobile's "iOS Fixes" and "Android Fixes"
 * columns were merged into `fix` with platform prefixes.
 */
export type CommonIssue = {
  id: string
  platform: Platform
  number: number
  description: string
  expectedBehavior: string
  fix: string
  priority: Priority | ''
  wcag: string[]
  category: string
  comments: string
  examples: WorkingExample[]
}

export const PLATFORMS: Platform[] = ['Desktop', 'iOS', 'Mobile']
export const PRIORITIES: Priority[] = ['Blocker', 'Critical', 'Major', 'Minor', 'UX / Content']
export const EXAMPLE_KINDS: ExampleKind[] = ['Internal', 'External', 'iOS', 'Android']

/** Preferred category order for metrics. New categories sort after these. */
export const CATEGORIES: string[] = [
  'Alert',
  'Buttons/Links',
  'Carousels',
  'Contrast',
  'Focus',
  'Forms',
  'Headings',
  'Icon',
  'Images',
  'Keyboard',
  'List',
  'Modal',
  'Page',
  'Screen Reader',
  'Tables',
  'Tabs',
  'Tooltips',
  'Videos',
]

const TARGET_LINK = /target\.com/i

export function containsTargetLink(value: string): boolean {
  return TARGET_LINK.test(value)
}

export function commonIssueHasTargetLink(issue: {
  description: string
  expectedBehavior: string
  fix: string
  comments: string
  examples: Pick<WorkingExample, 'label' | 'url'>[]
}): boolean {
  return [
    issue.description,
    issue.expectedBehavior,
    issue.fix,
    issue.comments,
    ...issue.examples.flatMap((example) => [example.label, example.url]),
  ].some(containsTargetLink)
}

export function sortCommonIssues(issues: readonly CommonIssue[]): CommonIssue[] {
  return [...issues].sort((a, b) => {
    const platform = PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform)
    return platform || a.number - b.number || a.description.localeCompare(b.description)
  })
}

export function nextCommonIssueNumber(issues: readonly CommonIssue[], platform: Platform): number {
  const used = issues.filter((issue) => issue.platform === platform).map((issue) => issue.number)
  return used.length ? Math.max(...used) + 1 : 1
}

export function commonIssueNumberTaken(
  issues: readonly CommonIssue[],
  platform: Platform,
  number: number,
  exceptId?: string,
): boolean {
  return issues.some((issue) => issue.id !== exceptId && issue.platform === platform && issue.number === number)
}

function haystack(issue: CommonIssue): string {
  return [
    issue.description,
    issue.expectedBehavior,
    issue.fix,
    issue.category,
    issue.priority,
    issue.platform,
    issue.comments,
    String(issue.number),
    ...issue.wcag,
    ...issue.wcag.map((id) => getWcag(id)?.name ?? ''),
    ...issue.examples.map((e) => `${e.label} ${e.url}`),
  ]
    .join(' ')
    .toLowerCase()
}

/** Every whitespace-separated term must match; description and WCAG hits rank higher. */
export function searchCommonIssues(
  issues: readonly CommonIssue[],
  query: string,
  platform?: Platform | 'All',
  limit = 30,
): CommonIssue[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const pool = (platform && platform !== 'All' ? issues.filter((issue) => issue.platform === platform) : issues).map(
    (issue) => ({
      issue,
      text: haystack(issue),
      desc: issue.description.toLowerCase(),
    }),
  )
  if (!terms.length) return pool.slice(0, limit).map((entry) => entry.issue)
  return pool
    .filter((entry) => terms.every((term) => entry.text.includes(term)))
    .map((entry) => {
      let score = 0
      for (const term of terms) {
        if (entry.desc.includes(term)) score += 3
        if (entry.issue.wcag.some((wcag) => wcag.startsWith(term))) score += 3
        if (entry.issue.category.toLowerCase().includes(term)) score += 2
      }
      return { issue: entry.issue, score }
    })
    .sort((a, b) => b.score - a.score || a.issue.number - b.issue.number)
    .slice(0, limit)
    .map((entry) => entry.issue)
}
