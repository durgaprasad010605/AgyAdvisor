import type { Variants } from 'framer-motion'

export const spring = { type: 'spring', stiffness: 460, damping: 36 } as const
export const pageMotion: Variants = {
  enter: { opacity: 0, y: 9 },
  visible: { opacity: 1, y: 0, transition: { duration: .22, staggerChildren: .035 } },
}
export const itemMotion: Variants = {
  enter: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: { duration: .18 } },
}
