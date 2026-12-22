import { createContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { api, ApiError, errorMessage } from '../services/api'
import type { Profile, Sections, Settings, User } from '../types/profile'

import { initialPlanning, put, removePlanning, type Collections, type Planning, type Snapshot } from './planning'
import { uiPreview } from './mode'

const themeKey = 'agyadvisor.theme'
function readLocalTheme(): Settings['theme'] {
  try {
    const theme = localStorage.getItem(themeKey)
    if (theme === 'LIGHT' || theme === 'DARK' || theme === 'SYSTEM') return theme
  } catch { /* Storage is optional in private browsing. */ }
  return 'LIGHT'
}

const emptyPreview: Profile = {
  academic: null, career: null, skills: null, availability: null, goals: null,
  step: 0, onboarded: false,
  settings: { theme: readLocalTheme(), timezone: 'Asia/Kolkata' },
}

type PreviewPersonal = { name: string; email: string }

interface Workspace {
  previewPersonal: PreviewPersonal
  setPreviewPersonal: (personal: PreviewPersonal) => void
  planning: Planning
  saveRecord: <K extends keyof Collections>(collection: K, record: Collections[K][number]) => Promise<Collections[K][number]>
  removeRecord: (collection: keyof Collections, id: string) => Promise<void>
  checkIssues: () => Promise<void>
  saveCommitment: (block: { title: string; startDate: string; endDate: string; start: number; end: number; subjectId: string }) => Promise<void>
  checkInSession: (id: string, feedback: import('./planning').CheckIn) => Promise<void>
  acknowledgeIssue: (id: string) => Promise<void>
  saveSkillTarget: (name: string, target: string) => Promise<void>
  planningBusy: boolean
  user: User | null
  profile: Profile | null
  loading: boolean
  loadError: string
  refresh: () => Promise<void>
  refreshPlanning: () => Promise<Planning>
  checkInBatch: (ids:number[]) => Promise<void>
  authenticate: (path: string, values: object) => Promise<void>
  logout: () => Promise<void>
  save: <K extends keyof Sections>(section: K, data: Sections[K]) => Promise<void>
  finish: () => Promise<void>
  savePersonal: (data: object) => Promise<void>
  notify: (message: string) => void
  guestTheme: Settings['theme']
  toggleGuestTheme: () => void
}

export const WorkspaceContext = createContext<Workspace | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [previewPersonal, setPreviewPersonal] = useState<PreviewPersonal>({ name: '', email: '' })
  const [planning, setPlanning] = useState(initialPlanning)
  const [planningBusy, setPlanningBusy] = useState(false)
  const pendingWrite = useRef(false)
  const sessionRevision = useRef(0)
  const [user, setUser] = useState<User | null>(null)
  const [guestTheme, setGuestTheme] = useState(readLocalTheme)
  const [profile, setProfile] = useState<Profile | null>(uiPreview ? emptyPreview : null)
  const [loading, setLoading] = useState(!uiPreview)
  const [loadError, setLoadError] = useState('')
  const [toast, setToast] = useState('')
  const reduced = useReducedMotion()
  const refresh = useCallback(async () => {
    if (uiPreview) return
    const revision = ++sessionRevision.current
    setLoading(true)
    setLoadError('')
    try {
      const current = await api<User>('/auth/me')
      const details = await api<Profile>(current.onboarded ? '/me/profile' : '/me/onboarding')
      const workspace = details.onboarded ? await api<Snapshot>('/workspace') : null
      if (revision !== sessionRevision.current) return
      setPlanning(workspace ? { ...initialPlanning, ...workspace } : initialPlanning)
      setProfile(details)
      setUser(current)
    } catch (error) {
      if (revision !== sessionRevision.current) return
      setProfile(null)
      setUser(null)
      setPlanning(initialPlanning)
      if (!(error instanceof ApiError && error.status === 401)) setLoadError(errorMessage(error))
    } finally {
      if (revision === sessionRevision.current) setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (uiPreview || !user) return
    const sessionExpired = () => {
      sessionRevision.current++
      setUser(null)
      setProfile(null)
      setPlanning(initialPlanning)
      setLoading(false)
    }
    window.addEventListener('agyadvisor:session-expired', sessionExpired)
    const checkSession = () => {
      if (document.visibilityState === 'visible') void api('/auth/me').catch(() => {})
    }
    document.addEventListener('visibilitychange', checkSession)
    const interval = window.setInterval(checkSession, 60_000)
    return () => {
      window.removeEventListener('agyadvisor:session-expired', sessionExpired)
      document.removeEventListener('visibilitychange', checkSession)
      window.clearInterval(interval)
    }
  }, [user])
  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(''), 4500)
    return () => window.clearTimeout(id)
  }, [toast])
  const inheritTheme = profile && !profile.onboarded && profile.settings.theme === 'SYSTEM'
  const theme = inheritTheme ? guestTheme : profile?.settings.theme ?? guestTheme
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = theme === 'SYSTEM' ? (media.matches ? 'dark' : 'light') : theme.toLowerCase() }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  function sync(next: Profile) {
    setProfile(next)
    setUser(current => current && { ...current, step: next.step, onboarded: next.onboarded })
  }

  async function logout() {
    try {
      await api('/auth/logout', 'POST')
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error
    }
    sessionRevision.current++
    setUser(null)
    setProfile(null)
    setPlanning(initialPlanning)
    setToast('Signed out')
  }

  async function workspaceRequest(path: string, method: string, body?: unknown) {
    if (pendingWrite.current) throw new ApiError(409, 'A workspace change is already being saved. Try again when it finishes.')
    const revision = sessionRevision.current
    pendingWrite.current = true
    setPlanningBusy(true)
    try {
      const snapshot = await api<Snapshot>('/workspace' + path, method, body)
      if (revision !== sessionRevision.current) throw new ApiError(401, 'Your session changed. Reload before continuing.')
      setPlanning({ ...initialPlanning, ...snapshot })
      return snapshot
    } finally {
      pendingWrite.current = false
      setPlanningBusy(false)
    }
  }

  return <WorkspaceContext.Provider value={{
    previewPersonal, setPreviewPersonal: value => { if (uiPreview) setPreviewPersonal(value) },
    planning, planningBusy,
    async saveRecord(collection, record) {
      const previous = planning[collection]
      const existing = previous.some(item => item.id === record.id)
      if (uiPreview) {
        setPlanning(current => ({ ...current, [collection]: put<Collections[typeof collection][number]>(current[collection], record) }))
        return record
      }
      const snapshot = await workspaceRequest('/' + collection + (existing ? '/' + encodeURIComponent(record.id) : ''), existing ? 'PUT' : 'POST', record)
      const known = new Set(previous.map(item => item.id))
      return snapshot[collection].find(item => existing ? item.id === record.id : !known.has(item.id)) ?? record
    },
    async removeRecord(collection, id) {
      if (uiPreview) setPlanning(current => removePlanning(current, collection, id))
      else await workspaceRequest('/' + collection + '/' + encodeURIComponent(id), 'DELETE')
    },
    async checkIssues() { if (!uiPreview) await workspaceRequest('/issues/check', 'POST') },
    async saveCommitment(block) { await workspaceRequest('/journey/commitment', 'POST', block) },
    async refreshPlanning(){ return uiPreview ? planning : workspaceRequest('', 'GET') },
    async checkInBatch(sessionIds){ await workspaceRequest('/journey/check-in','POST',{sessionIds}) },
    async checkInSession(id, feedback) { await workspaceRequest('/journey/check-in/' + encodeURIComponent(id), 'POST', feedback) },
    async acknowledgeIssue(id) { if (!uiPreview) await workspaceRequest('/issues/' + encodeURIComponent(id) + '/acknowledge', 'POST') },
    async saveSkillTarget(name, target) {
      if (uiPreview) setPlanning(current => ({ ...current, skillTargets: { ...current.skillTargets, [name]: target } }))
      else await workspaceRequest('/skill-target', 'PUT', { name, target })
    },
    user, profile, loading, loadError, refresh, logout, notify: setToast,
    guestTheme,
    toggleGuestTheme() {
      const next = document.documentElement.dataset.theme === 'light' ? 'DARK' : 'LIGHT'
      setGuestTheme(next)
      try { localStorage.setItem(themeKey, next) } catch { /* Theme still applies for this session. */ }
    },
    async authenticate(path, values) {
      const account = await api<User>(path, 'POST', values)
      const revision = ++sessionRevision.current
      try {
        const details = await api<Profile>(account.onboarded ? '/me/profile' : '/me/onboarding')
        const workspace = details.onboarded ? await api<Snapshot>('/workspace') : null
        if (revision !== sessionRevision.current) return
        setPlanning(workspace ? { ...initialPlanning, ...workspace } : initialPlanning)
        setProfile(details)
      } catch {
        await refresh()
        return
      }
      setUser(account)
      setToast(path.endsWith('register') ? 'Account created' : 'Signed in')
    },
    async save(section, data) {
      if (uiPreview) {
        if (section === 'settings') {
          try { localStorage.setItem(themeKey, (data as Settings).theme) } catch { /* Apply for this session. */ }
        }
        if (section === 'skills') {
          const names = new Set((data as Sections['skills']).items.map(item => item.name))
          setPlanning(current => ({ ...current, skillTargets: Object.fromEntries(Object.entries(current.skillTargets).filter(([name]) => names.has(name))) }))
        }
        setProfile(current => ({ ...(current ?? emptyPreview), [section]: data }))
        setToast(section === 'settings' ? 'Appearance updated' : 'Updated for this preview session')
        return
      }
      try {
        sync(await api<Profile>('/me/' + section, 'PUT', data))
        if (profile?.onboarded && (section === 'career' || section === 'availability' || section === 'settings')) {
          try { setPlanning({ ...initialPlanning, ...await api<Snapshot>('/workspace') }) }
          catch { setToast('Profile saved. Refresh to load workspace activity.') }
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) void refresh()
        throw error
      }
    },
    async finish() {
      if (inheritTheme && guestTheme !== 'SYSTEM') {
        await api('/me/settings', 'PUT', { ...profile.settings, theme: guestTheme })
      }
      const completed = await api<Profile>('/me/onboarding/complete', 'POST')
      setPlanning({ ...initialPlanning, ...await api<Snapshot>('/workspace') })
      sync(completed)
      setToast('Your workspace is ready')
    },
    async savePersonal(data) { setUser(await api<User>('/me', 'PUT', data)) },
  }}>
    {children}
    <div className="toast-region" role="status" aria-live="polite"><AnimatePresence>{toast && <motion.div className="toast" initial={reduced ? false : { opacity: 0, y: 10, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduced ? undefined : { opacity: 0, y: 6 }} transition={{ duration: .18 }}>{toast}<button className="icon-btn" aria-label="Dismiss notification" onClick={() => setToast('')}>×</button></motion.div>}</AnimatePresence></div>
  </WorkspaceContext.Provider>
}
