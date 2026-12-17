import { useId } from 'react'

export function IntelligenceOrb({ variant = 'advisor' }: { variant?: 'advisor' | 'dashboard' }) {
  const id = useId()
  return <svg className={'intelligence-orb orb-' + variant} viewBox="0 0 320 220" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id={id}><stop stopColor="var(--intelligence)" stopOpacity=".23" /><stop offset="1" stopColor="var(--intelligence)" stopOpacity="0" /></radialGradient>
      <linearGradient id={id + '-line'} x1="80" y1="45" x2="239" y2="175" gradientUnits="userSpaceOnUse">
        <stop stopColor="var(--accent)" /><stop offset="1" stopColor="var(--intelligence)" />
      </linearGradient>
    </defs>
    <circle cx="160" cy="110" r="108" fill={`url(#${id})`} />
    <path d="M20 110h280M160 10v200" stroke="currentColor" opacity=".15" strokeDasharray="3 7" />
    <g transform="translate(160 110)" stroke={`url(#${id}-line)`}>
      <circle r="86" opacity=".24" strokeDasharray="2 6" />
      <circle r="72" opacity=".32" />
      <ellipse rx="70" ry="27" transform="rotate(-25)" />
      <ellipse rx="70" ry="27" transform="rotate(26)" opacity=".7" />
      <ellipse rx="70" ry="27" transform="rotate(90)" opacity=".4" />
      <g className="orb-satellite"><circle cx="0" cy="-72" r="3" fill="var(--intelligence)" /></g>
      <path d="M0-27 6-7 26 0 6 7 0 27-6 7-26 0-6-7Z" fill="var(--ai-tint)" strokeWidth="1.5" />
      <circle r="3" fill="var(--intelligence)" />
    </g>
    <circle cx="53" cy="75" r="2" fill="var(--accent)" opacity=".65" />
    <circle cx="264" cy="145" r="2" fill="var(--intelligence)" opacity=".65" />
  </svg>
}
