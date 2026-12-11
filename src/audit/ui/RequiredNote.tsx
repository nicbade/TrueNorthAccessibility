export default function RequiredNote({ className = '' }: { className?: string }) {
  return (
    <p className={`m-0 text-sm leading-5 text-slate ${className}`}>
      Fields marked with an asterisk (<span className="text-danger-text">*</span>) are required.
    </p>
  )
}
