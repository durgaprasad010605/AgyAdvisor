import { lazy, Suspense } from 'react'
import { MotionConfig } from 'framer-motion'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { WorkspaceProvider } from './context/WorkspaceContext'
import { useWorkspace } from './hooks/useWorkspace'
import { Alert, Loading } from './components/ui'
import { WorkspaceLayout } from './layouts/WorkspaceLayout'
const PlanningSetupPage = lazy(() => import('./components/JourneyDashboard').then(module=>({default:module.PlanningSetupPage})))
const Overview = lazy(() => import('./pages/Overview').then(module=>({default:module.Overview})))
import { uiPreview } from './context/mode'
import './styles/app.css'

const CareerPage = lazy(() => import('./pages/Development').then(module => ({ default: module.CareerPage })))
const CalendarPage = lazy(() => import('./pages/Academic').then(module => ({ default: module.CalendarPage })))
const PlannerPage = lazy(() => import('./pages/Academic').then(module => ({ default: module.PlannerPage })))
const SubjectsPage = lazy(() => import('./pages/Academic').then(module => ({ default: module.SubjectsPage })))
const TasksPage = lazy(() => import('./pages/Academic').then(module => ({ default: module.TasksPage })))
const AdvisorPage = lazy(() => import('./pages/Intelligence').then(module => ({ default: module.AdvisorPage })))
const ReplanningPage = lazy(() => import('./pages/Intelligence').then(module => ({ default: module.ReplanningPage })))
const AnalyticsPage = lazy(() => import('./pages/Analytics'))
const AuthPage = lazy(() => import('./pages/Auth').then(module => ({ default: module.AuthPage })))
const RecoveryPage = lazy(() => import('./pages/Recovery'))
const Onboarding = lazy(() => import('./pages/Onboarding').then(module => ({ default: module.Onboarding })))
const SettingsPage = lazy(() => import('./pages/Profile').then(module => ({ default: module.SettingsPage })))

function AppRoutes() {
  const { user, profile, loading, loadError, refresh } = useWorkspace()
  if (loading) return <Loading />
  if (loadError) return <main className="loading-screen"><Alert message={loadError} /><button className="btn primary" onClick={refresh}>Try again</button></main>

  if (!uiPreview && !user) return <Routes>
    <Route path="/login" element={<AuthPage key="login" signup={false} />} />
    <Route path="/register" element={<AuthPage key="register" signup />} />
    <Route path="/recover/*" element={<RecoveryPage />} />
    <Route path="*" element={<Navigate to="/login" replace />} />
  </Routes>

  if (!uiPreview && !profile?.onboarded) return <Routes><Route path="/onboarding" element={<Onboarding />} /><Route path="*" element={<Navigate to="/onboarding" replace />} /></Routes>

  return <Routes><Route element={<WorkspaceLayout />}>
    <Route path="/planning-setup" element={uiPreview ? <Navigate to="/overview" replace /> : <PlanningSetupPage />} />
    <Route path="/overview" element={<Overview />} />
    <Route path="/subjects" element={<SubjectsPage />} />
    <Route path="/tasks" element={<TasksPage />} />
    <Route path="/planner" element={<PlannerPage />} />
    <Route path="/calendar" element={<CalendarPage />} />
    <Route path="/career" element={<CareerPage />} />
    <Route path="/advisor" element={<AdvisorPage />} />
    <Route path="/replanning" element={<ReplanningPage />} />
    <Route path="/analytics" element={<AnalyticsPage />} />
    <Route path="/settings" element={<SettingsPage />} />
    <Route path="*" element={<Navigate to="/overview" replace />} />
  </Route></Routes>
}

createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user"><BrowserRouter><WorkspaceProvider><Suspense fallback={<Loading />}><AppRoutes /></Suspense></WorkspaceProvider></BrowserRouter></MotionConfig>)
