export function Brand({ markOnly = false }: { markOnly?: boolean }) {
  return <span className="brand"><span className="brand-mark">
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 19 10.9 4h2.2L21 19h-4.2L12 9.8 7.2 19H3Z" fill="currentColor" />
      <circle cx="12" cy="17.3" r="1.7" fill="currentColor" />
    </svg>
  </span>{!markOnly && <span>Agy<span>Advisor</span></span>}</span>
}
