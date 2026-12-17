import { BookOpen, CalendarDays, ChartNoAxesCombined, ClipboardList, Compass, LayoutGrid, ListRestart, Settings, Sparkles, Timer } from 'lucide-react'

export const groups = [
  { label: 'Workspace', items: [
    { title: 'Overview', path: '/overview', icon: LayoutGrid },
    { title: 'My Subjects', path: '/subjects', icon: BookOpen },
    { title: 'Tasks & Deadlines', path: '/tasks', icon: ClipboardList },
    { title: 'Daily Study Planner', path: '/planner', icon: Timer },
    { title: 'Calendar', path: '/calendar', icon: CalendarDays },
  ] },
  { label: 'Career development', items: [
    { title: 'Career Journey', path: '/career', icon: Compass },
  ] },
  { label: 'Intelligence', items: [
    { title: 'AI Academic Advisor', path: '/advisor', icon: Sparkles },
    { title: 'Adaptive Replanning', path: '/replanning', icon: ListRestart },
    { title: 'Progress Analytics', path: '/analytics', icon: ChartNoAxesCombined },
  ] },
  { label: 'Preferences', items: [{ title: 'Profile & Settings', path: '/settings', icon: Settings }] },
]

export const destinations = groups.flatMap(group => group.items)
