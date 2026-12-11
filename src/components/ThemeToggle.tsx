export type Theme = 'light' | 'dark'

export default function ThemeToggle({
  theme,
  onToggle,
  showLabel = false,
}: {
  theme: Theme
  onToggle: () => void
  /** Shows the label next to the icon instead of only naming the button with it. */
  showLabel?: boolean
}) {
  const isDark = theme === 'dark'
  const label = isDark ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isDark}
      aria-label={showLabel ? undefined : label}
      className={`p-2 rounded text-slate hover:text-ink transition-colors ${
        showLabel ? 'inline-flex items-center gap-2 -ml-2 text-base font-medium' : ''
      }`}
    >
      {isDark ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
          <path
            d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M21 14.5A8.5 8.5 0 1 1 9.5 3a7 7 0 0 0 11.5 11.5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {showLabel && <span>{label}</span>}
    </button>
  )
}
