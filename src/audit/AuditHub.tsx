import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Logo from '../components/Logo'
import ThemeToggle, { type Theme } from '../components/ThemeToggle'
import CommonIssuesView from './CommonIssuesView'
import ComponentView from './ComponentView'
import IssueListView, { filterTitle, isFilterValue } from './IssueListView'
import IssueView from './IssueView'
import PageView from './PageView'
import ProjectsView from './ProjectsView'
import ProjectView from './ProjectView'
import SearchView from './SearchView'
import { HUB_PATH, hrefFor, parseRoute, useHash } from './router'
import { signOut, useAuth } from './auth'
import LoginScreen from './LoginScreen'
import { loadHubData, resetHubData, useAuditData } from './store'
import { supabaseConfigured } from './supabase'
import { button, link } from './ui/styles'

type Props = { theme: Theme; onToggleTheme: () => void }

/** Below this width (Tailwind `sm`) the header always uses the menu; logo and title sizes change only here. */
const SMALL_SCREEN = 640
/** Gap between the brand and the header links in the one-row layout (`gap-x-6`). */
const HEADER_GAP = 24

function setHeadTag(selector: string, tag: 'meta' | 'link', attrs: Record<string, string>) {
  let el = document.head.querySelector(selector)
  if (!el) {
    el = document.createElement(tag)
    document.head.appendChild(el)
  }
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
}

export default function AuditHub({ theme, onToggleTheme }: Props) {
  const hash = useHash()
  const route = parseRoute(hash)
  const data = useAuditData()
  const auth = useAuth()
  const userId = auth.session?.user.id ?? null
  const email = auth.session?.user.email ?? ''
  const ready = auth.status === 'signed-in' && data.status === 'ready'
  const mainRef = useRef<HTMLElement>(null)
  const firstRender = useRef(true)
  const lastIssueId = useRef<string | null>(null)
  const lastFilter = useRef<string | null>(null)
  const lastComponentId = useRef<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [compact, setCompact] = useState(true)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const menuPanelRef = useRef<HTMLDivElement>(null)
  const headerRowRef = useRef<HTMLDivElement>(null)
  const brandRef = useRef<HTMLDivElement>(null)
  const headerLinksRef = useRef<HTMLDivElement>(null)

  const project =
    route.view !== 'projects' && route.view !== 'common-issues'
      ? data.projects.find((p) => p.id === route.projectId)
      : undefined
  const page =
    route.view === 'page' || route.view === 'issue'
      ? data.pages.find((p) => p.id === route.pageId && p.projectId === route.projectId)
      : undefined
  const issue =
    route.view === 'issue'
      ? data.issues.find((i) => i.id === route.issueId && i.pageId === route.pageId)
      : undefined
  const component =
    route.view === 'component'
      ? data.components.find((c) => c.id === route.componentId && c.projectId === route.projectId)
      : undefined
  const missing =
    ready &&
    (route.view === 'common-issues'
      ? !data.isOwner
      : (route.view !== 'projects' && !project) ||
        ((route.view === 'page' || route.view === 'issue') && !page) ||
        (route.view === 'issue' && !issue) ||
        (route.view === 'component' && !component) ||
        (route.view === 'issues' && !isFilterValue(route.filter, route.value)))

  const title = !supabaseConfigured
    ? 'Not configured'
    : auth.status === 'signed-out'
      ? 'Sign in'
      : missing
        ? 'Not found'
        : route.view === 'common-issues'
          ? 'Common issues'
          : issue
          ? `Issue #${issue.number}: ${issue.description}`
          : route.view === 'issues' && project
            ? `${filterTitle(route.filter, route.value)} · ${project.name}`
            : component && project
              ? `Component: ${component.name} · ${project.name}`
              : route.view === 'search' && project
                ? `${route.q ? `Search: ${route.q}` : 'Search issues'} · ${project.name}`
                : (page?.name ?? project?.name ?? 'Audit projects')

  useEffect(() => {
    if (userId) void loadHubData(userId, email)
    else resetHubData()
  }, [userId])

  useEffect(() => {
    document.title = `${title} | Audit Hub | True North Accessibility`
  }, [title])

  useEffect(() => {
    setHeadTag('meta[name="robots"]', 'meta', { name: 'robots', content: 'noindex, nofollow' })
    setHeadTag('link[rel="canonical"]', 'link', {
      rel: 'canonical',
      href: `https://truenorth-accessibility.com${HUB_PATH}`,
    })
  }, [])

  // Typing in the search box rewrites the address; only arriving at the search view moves focus.
  const focusKey = route.view === 'search' ? `search:${route.projectId}` : hash

  useEffect(() => {
    const fromIssue = lastIssueId.current
    lastIssueId.current = route.view === 'issue' ? route.issueId : null
    const fromFilter = lastFilter.current
    lastFilter.current = route.view === 'issues' ? `${route.filter}:${route.value}` : null
    const fromComponent = lastComponentId.current
    lastComponentId.current = route.view === 'component' ? route.componentId : null
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    // Coming back from an issue to its page, return focus to that issue in the list.
    const issueLink =
      (route.view === 'page' ||
        route.view === 'issues' ||
        route.view === 'search' ||
        route.view === 'component') &&
      fromIssue
        ? mainRef.current?.querySelector<HTMLElement>(`[data-issue-link="${CSS.escape(fromIssue)}"]`)
        : null
    // Coming back from a severity/status list to the dashboard, return focus to the link that opened it.
    const filterLink =
      route.view === 'project' && fromFilter
        ? mainRef.current?.querySelector<HTMLElement>(`[data-filter-link="${CSS.escape(fromFilter)}"]`)
        : null
    // Coming back from a component to the dashboard, return focus to its link in the Components table.
    const componentLink =
      route.view === 'project' && fromComponent
        ? mainRef.current?.querySelector<HTMLElement>(`[data-component-link="${CSS.escape(fromComponent)}"]`)
        : null
    if (componentLink) {
      componentLink.focus()
      componentLink.closest('tr')?.scrollIntoView({ block: 'center' })
      return
    }
    if (filterLink) {
      filterLink.focus()
      filterLink.closest('section')?.scrollIntoView({ block: 'center' })
      return
    }
    if (issueLink) {
      issueLink.focus()
      issueLink.closest('article')?.scrollIntoView({ block: 'center' })
      return
    }
    mainRef.current?.querySelector<HTMLElement>('h1')?.focus()
    window.scrollTo({ top: 0 })
  }, [focusKey])

  useEffect(() => setMenuOpen(false), [hash])

  useLayoutEffect(() => {
    const row = headerRowRef.current
    const brand = brandRef.current
    const links = headerLinksRef.current
    if (!row || !brand || !links) return
    const measure = () => {
      const style = getComputedStyle(row)
      const available = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const needed = brand.getBoundingClientRect().width + HEADER_GAP + links.getBoundingClientRect().width
      setCompact(window.innerWidth < SMALL_SCREEN || needed > available)
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const el of [row, brand, links]) observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!compact) setMenuOpen(false)
  }, [compact])

  const closeMenu = () => {
    setMenuOpen(false)
    menuButtonRef.current?.focus()
  }

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setMenuOpen(false)
      menuButtonRef.current?.focus()
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element
      if (menuPanelRef.current?.contains(target) || menuButtonRef.current?.contains(target)) return
      setMenuOpen(false)
      // A click on another control keeps focus there; anywhere else returns it to the menu button.
      if (!target.closest('a, button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')) menuButtonRef.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('click', onClick)
    }
  }, [menuOpen])
  const showCommonIssues = ready && data.isOwner
  const onCommonIssues = route.view === 'common-issues'
  const viewOnlyBadge = data.status === 'ready' && !data.isOwner && (
    <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-[0.8125rem] font-semibold whitespace-nowrap text-ink ring-1 ring-slate ring-inset">
      View only
    </span>
  )
  const signOutButton = (
    <button type="button" className={button('secondary', 'px-3 py-1.5')} onClick={() => void signOut()}>
      Sign out
    </button>
  )

  const crumbs: { label: string; href: string }[] = [{ label: 'Projects', href: hrefFor.projects() }]
  if (route.view === 'common-issues' && data.isOwner) {
    crumbs.push({ label: 'Common issues', href: hrefFor.commonIssues() })
  }
  if (project) crumbs.push({ label: project.name, href: hrefFor.project(project.id) })
  if (project && page) crumbs.push({ label: page.name, href: hrefFor.page(project.id, page.id) })
  if (project && route.view === 'issues') {
    crumbs.push({
      label: filterTitle(route.filter, route.value),
      href: hrefFor.issues(project.id, route.filter, route.value),
    })
  }
  if (project && component) {
    crumbs.push({ label: `Component: ${component.name}`, href: hrefFor.component(project.id, component.id) })
  }
  if (project && route.view === 'search') {
    crumbs.push({ label: 'Search issues', href: hrefFor.search(project.id, route) })
  }
  if (project && page && issue) {
    crumbs.push({ label: `Issue #${issue.number}`, href: hrefFor.issue(project.id, page.id, issue.id) })
  }

  return (
    <div className="min-h-screen bg-cream font-sans text-ink">
      <a
        href="#hub-main"
        onClick={(e) => {
          e.preventDefault()
          mainRef.current?.focus()
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-forest-btn focus:text-white focus:rounded"
      >
        Skip to main content
      </a>
      {/* Collapsed whenever the full row would wrap. Static while collapsed, so it never covers focus at 400% zoom. */}
      <header
        className={`z-30 border-b border-divider bg-cream ${compact ? 'relative' : 'sticky top-0'}`}
      >
        <div
          ref={headerRowRef}
          className={`relative mx-auto flex max-w-7xl items-center justify-between px-6 py-3 ${
            compact ? 'gap-x-3' : 'gap-x-6'
          }`}
        >
          <div ref={brandRef} className="flex shrink-0 items-center gap-3 sm:gap-4">
            <a href="/" className="shrink-0 rounded [&_svg]:h-auto [&_svg]:w-[104px] sm:[&_svg]:w-[150px]">
              <Logo compact dark={theme === 'dark'} />
              <span className="sr-only">TrueNorth Accessibility, Home</span>
            </a>
            <p className="m-0 border-l border-divider pl-3 font-serif text-xl leading-tight whitespace-nowrap sm:pl-4 sm:text-2xl">
              <a href={hrefFor.projects()} className="text-ink hover:text-forest rounded">
                Audit Hub
              </a>
            </p>
          </div>
          {/* Always rendered so its one-row width can be measured; while collapsed it is invisible, out of the
              tab order, and parked off the left edge where it can't cause sideways scrolling. */}
          <div
            ref={headerLinksRef}
            className={`flex w-max shrink-0 items-center gap-4 ${
              compact ? 'pointer-events-none invisible absolute top-0 right-full' : ''
            }`}
          >
            <a href="/" className="text-base font-medium whitespace-nowrap text-slate hover:text-ink rounded">
              Back to site
            </a>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
            {showCommonIssues && (
              <a
                href={hrefFor.commonIssues()}
                aria-current={onCommonIssues ? 'page' : undefined}
                className={`rounded text-base font-medium whitespace-nowrap ${
                  onCommonIssues ? 'font-semibold text-ink' : 'text-slate hover:text-ink'
                }`}
              >
                Common issues
              </a>
            )}
            {auth.status === 'signed-in' && (
              <div className="flex items-center gap-3 border-l border-divider pl-4">
                <p className="m-0 text-[0.9375rem] whitespace-nowrap text-slate">
                  <span className="sr-only">Signed in as </span>
                  <span className="text-ink">{email}</span>
                  {viewOnlyBadge}
                </p>
                {signOutButton}
              </div>
            )}
          </div>
          {compact && (
            <button
              ref={menuButtonRef}
              type="button"
              aria-expanded={menuOpen}
              aria-controls="hub-menu"
              onClick={() => setMenuOpen((open) => !open)}
              className="-mr-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-ink hover:text-forest"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                <path
                  d={menuOpen ? 'M18 6L6 18M6 6l12 12' : 'M4 6h16M4 12h16M4 18h16'}
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span className="sr-only">{menuOpen ? 'Close menu' : 'Menu'}</span>
            </button>
          )}
        </div>
        <div
          ref={menuPanelRef}
          id="hub-menu"
          hidden={!compact || !menuOpen}
          className="mb-2 border-y border-divider px-6 py-4"
        >
          <ul className="m-0 flex list-none flex-col items-start gap-3 p-0">
            <li>
              <a href="/" className="text-base font-medium text-ink hover:text-forest rounded">
                Back to site
              </a>
            </li>
            {showCommonIssues && (
              <li>
                <a
                  href={hrefFor.commonIssues()}
                  aria-current={onCommonIssues ? 'page' : undefined}
                  className={`rounded text-base ${onCommonIssues ? 'font-semibold text-ink' : 'font-medium text-ink hover:text-forest'}`}
                >
                  Common issues
                </a>
              </li>
            )}
            <li>
              <ThemeToggle theme={theme} onToggle={onToggleTheme} showLabel />
            </li>
          </ul>
          {auth.status === 'signed-in' && (
            <div className="mt-4 flex flex-col items-start gap-3 border-t border-divider pt-4">
              <p className="m-0 max-w-full text-[0.9375rem] text-slate [overflow-wrap:anywhere]">
                Signed in as <span className="text-ink">{email}</span>
                {viewOnlyBadge}
              </p>
              {signOutButton}
            </div>
          )}
          <div className="mt-4 border-t border-divider pt-4">
            <button type="button" className={button('ghost', '-ml-2 px-2')} onClick={closeMenu}>
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
                <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              Close menu
            </button>
          </div>
        </div>
        {ready && crumbs.length > 1 && (
          <nav aria-label="Breadcrumb" className="mx-auto max-w-7xl px-6 pb-2">
            <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0 text-[0.9375rem]">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1
                return (
                  <li key={i} className="flex items-center gap-1">
                    {i > 0 && (
                      <span aria-hidden="true" className="text-slate">
                        /
                      </span>
                    )}
                    {last ? (
                      <a href={c.href} aria-current="page" className="rounded font-semibold text-ink">
                        {c.label}
                      </a>
                    ) : (
                      <a href={c.href} className={`rounded ${link}`}>
                        {c.label}
                      </a>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>
        )}
      </header>

      <main id="hub-main" ref={mainRef} tabIndex={-1} className="mx-auto max-w-7xl px-6 py-8 outline-none">
        {!supabaseConfigured ? (
          <div className="mx-auto max-w-xl">
            <h1 tabIndex={-1} className="m-0 font-serif text-3xl">
              Audit Hub is not configured
            </h1>
            <p className="mt-2">
              This build has no Supabase connection. Set <code>VITE_SUPABASE_URL</code> and{' '}
              <code>VITE_SUPABASE_ANON_KEY</code> and rebuild.
            </p>
          </div>
        ) : auth.status === 'loading' ? (
          <p role="status" className="m-0">
            Checking sign-in…
          </p>
        ) : auth.status === 'signed-out' ? (
          <LoginScreen />
        ) : data.status === 'error' ? (
          <div role="alert">
            <h1 tabIndex={-1} className="m-0 font-serif text-3xl">
              Could not load audit data
            </h1>
            <p className="mt-2">{data.error}</p>
            <button
              type="button"
              className={button('primary')}
              onClick={() => userId && void loadHubData(userId, email)}
            >
              Try again
            </button>
          </div>
        ) : !ready ? (
          <p role="status" className="m-0">
            Loading audit data…
          </p>
        ) : missing ? (
          <div>
            <h1 tabIndex={-1} className="m-0 font-serif text-3xl">
              Not found
            </h1>
            <p className="mt-2">
              That project, page, component or issue does not exist, or you don't have access to it.{' '}
              <a href={hrefFor.projects()} className={link}>
                Return to all projects
              </a>
              .
            </p>
          </div>
        ) : route.view === 'common-issues' ? (
          <CommonIssuesView />
        ) : route.view === 'issues' && project ? (
          <IssueListView
            key={`${route.filter}:${route.value}`}
            project={project}
            filter={route.filter}
            value={route.value}
          />
        ) : route.view === 'component' && project && component ? (
          <ComponentView key={component.id} project={project} component={component} />
        ) : route.view === 'search' && project ? (
          <SearchView
            key={project.id}
            project={project}
            q={route.q}
            severity={route.severity}
            status={route.status}
          />
        ) : route.view === 'issue' && project && page && issue ? (
          <IssueView key={issue.id} project={project} page={page} issue={issue} />
        ) : route.view === 'page' && project && page ? (
          <PageView key={page.id} project={project} page={page} />
        ) : route.view === 'project' && project ? (
          <ProjectView key={project.id} project={project} />
        ) : (
          <ProjectsView />
        )}
      </main>
    </div>
  )
}
