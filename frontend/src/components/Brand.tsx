export function Brand({ markOnly = false }: { markOnly?: boolean }) {
  return <span className="brand">
    <svg className="wordmark-symbol" width="34" height="32" viewBox="0 0 38 33" fill="currentColor" aria-hidden="true">
      <path d="M0 31 15 2h8L8 31zm12 0 7-13.6h8L20 31zm16 0-6-11.6 4-7.8L36 31z"/>
    </svg>
    {!markOnly && <span>AgyAdvisor</span>}
  </span>
}
