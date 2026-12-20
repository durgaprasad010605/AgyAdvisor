import { uiPreview } from '../context/mode'
import { BookOpen, CalendarDays, ChartNoAxesCombined, ClipboardList, Compass, LayoutGrid, ListRestart, Settings, Sparkles, CalendarPlus, Clock3 } from 'lucide-react'

export const groups = [
  { label: 'Today', items: [{ title: 'Today', path: '/overview', icon: LayoutGrid }] },
  { label: 'Schedule', items: [
    { title: 'Planner', path: '/planner', icon: Clock3 },
    { title: 'Calendar', path: '/calendar', icon: CalendarDays },
    ...(!uiPreview ? [{ title: 'Make a plan', path: '/planning-setup', icon: CalendarPlus }] : []),
    { title: 'Adjust plan', path: '/replanning', icon: ListRestart },
  ] },
  { label: 'Tasks', items: [{ title: 'Tasks', path: '/tasks', icon: ClipboardList }] },
  { label: 'Learning', items: [
    { title: 'Subjects', path: '/subjects', icon: BookOpen },
    { title: 'Career', path: '/career', icon: Compass },
    { title: 'Progress', path: '/analytics', icon: ChartNoAxesCombined },
  ] },
  { label: 'Advisor', items: [{ title: 'Ask your advisor', path: '/advisor', icon: Sparkles }] },
  { label: 'Account', items: [{ title: 'Settings', path: '/settings', icon: Settings }] },
]

export const destinations = groups.flatMap(group => group.items)
