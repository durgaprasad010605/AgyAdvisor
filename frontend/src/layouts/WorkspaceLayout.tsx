import { PlanningNotifications } from '../components/PlanningNotifications'
import { Suspense, useEffect, useId, useState } from 'react'
import { History, LoaderCircle, Bell, ChevronsUpDown, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, UserRound } from 'lucide-react'
import { Link, NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom'
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion'
import { Brand } from '../components/Brand'
import { Dialog, Empty, Loading } from '../components/ui'
import { useWorkspace } from '../hooks/useWorkspace'
import { pageMotion, spring } from '../components/motion'
import { sessionConflicts, todayKey } from '../context/planning'
import { uiPreview } from '../context/mode'
import { api, errorMessage } from '../services/api'
import { destinations, groups } from './navigation'

function SearchDialog({ close, toggleTheme }: { close: () => void; toggleTheme: () => Promise<void> }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const navigate = useNavigate()
  const listId = useId()
  const commands = [
    ...destinations.map(destination => ({ ...destination, hint: 'Page', run: () => navigate(destination.path) })),
    { title: 'Jump to academic preferences', path: '/settings?section=academic', icon: UserRound, hint: 'Action', run: () => navigate('/settings?section=academic') },
    { title: 'Toggle light or dark theme', path: 'theme', icon: Sun, hint: 'Action', run: () => { void toggleTheme() } },
  ]
  const matches = commands.filter(item => `${item.title} ${item.path}`.toLowerCase().includes(query.trim().toLowerCase()))
  const active = matches[selected]
  function activate(command: typeof active) {
    if (!command) return
    command.run()
    close()
  }
  return <Dialog variant="command" title="Command palette" onClose={close}>
    <div className="command-input"><Search size={19} /><input role="combobox" aria-label="Search pages and actions" aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
      aria-activedescendant={active ? `${listId}-${selected}` : undefined} placeholder="Search pages and actions…" value={query} data-autofocus
      onChange={event => { setQuery(event.target.value); setSelected(0) }}
      onKeyDown={event => {
        if (!matches.length) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
          setSelected(next)
          document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' })
        }
        if (event.key === 'Enter') { event.preventDefault(); activate(active) }
      }} /></div>
    <div className="command-results" id={listId} role="listbox" aria-label="Search results">
      {matches.map((item, index) => <div id={`${listId}-${index}`} key={item.path} role="option" aria-selected={selected === index}
        onMouseEnter={() => setSelected(index)} onMouseDown={event => event.preventDefault()} onClick={() => activate(item)}>
        <item.icon size={17} aria-hidden="true" /><span>{item.title}</span><small>{item.hint}</small>
      </div>)}
    </div>
    {!matches.length && <p className="command-empty" role="status">No matching pages or actions.</p>}
    <footer className="command-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Select</span><span><kbd>Enter</kbd> Open</span><span><kbd>Esc</kbd> Close</span></footer>
  </Dialog>
}

function Navigation({ compact = false, close }: { compact?: boolean; close?: () => void }) {
  const reduced = useReducedMotion()
  return <nav aria-label="Workspace navigation">{groups.map(group => <div className="nav-group" key={group.label}><p>{group.label}</p>
    {group.items.map(({ title, path, icon: Icon }) => <NavLink key={path} to={path} aria-label={title}
      className={path === '/advisor' ? 'ai-nav' : undefined} title={compact ? title : undefined} onClick={close}>
      {({ isActive }) => <>{isActive && <motion.i aria-hidden="true" className="nav-highlight" layoutId={reduced ? undefined : 'active-page'} transition={spring} />}
        <Icon size={17} strokeWidth={1.7} /><span>{title}</span></>}
    </NavLink>)}
  </div>)}</nav>
}

type Activity={id:number;kind:string;status:string;error?:string;decision?:string;createdAt:string;startedAt?:string;finishedAt?:string;stage?:string}
const stages:Record<string,string>={
  analyze:'Reviewing your workload',roadmap:'Generating your roadmap',validate:'Checking learning content',
  fallback:'Switching to an alternative AI provider',activities:'Preparing study activities',
  schedule:'Optimizing your schedule',verify:'Verifying deadlines and availability',interpret:'Understanding your request'
}
const routes: Record<string,string>={JOURNEY:'/planning-setup?result=1',STUDY_PLAN:'/planner?plan=1',CAREER_ROADMAP:'/career',REPLAN:'/replanning',ADVICE:'/advisor',INTERPRET:'/advisor?change=1'}
const names: Record<string,string>={JOURNEY:'Personalized plan',STUDY_PLAN:'Study plan',CAREER_ROADMAP:'Career roadmap',REPLAN:'Schedule review',ADVICE:'Advisor',INTERPRET:'Planning change'}
function BackgroundPlanning() {
  const [open,show]=useState(false)
  const [history,setHistory]=useState<Activity[]>([])
  const [more,setMore]=useState(false)
  const [loading,load]=useState(false)
  async function fetchPage(before?:number) {
    load(true)
    try {
      const rows=await api<Activity[]>('/workspace/ai/activity'+(before?'?before='+before:''))
      setHistory(h=>before?[...h,...rows]:rows)
      setMore(rows.length===12)
    } catch(e){notify(errorMessage(e))} finally{load(false)}
  }
  const [jobs,setJobs]=useState<Activity[]>([])
  const [stopping, setStopping] = useState(false)
  const { notify } = useWorkspace()
  useEffect(() => {
    if (uiPreview) return
    let mounted = true
    let timeout: number | undefined
    async function poll() {
      try {
        const latest=await api<Activity[]>('/workspace/ai/activity')
        if(mounted){
          setJobs(latest.slice(0,1))
          setHistory(old=>old.length?[...latest,...old.filter(x=>x.id<(latest.at(-1)?.id??0))]:old)
        }
      } catch {
        if (mounted) setJobs([])
      } finally {
        if (mounted) timeout = window.setTimeout(poll, 5000)
      }
    }
    void poll()
    return () => { mounted = false; window.clearTimeout(timeout) }
  }, [])
  const latest=jobs[0]
  const job=latest && ['QUEUED','RUNNING','VERIFYING','WAITING_FOR_PROVIDER'].includes(latest.status)?latest:null
  const [now,tick]=useState(Date.now)
  useEffect(()=>{
    if(!job || !open) return
    const timer=window.setInterval(()=>tick(Date.now()),1000)
    return ()=>window.clearInterval(timer)
  },[job,open])
  const [seen,markSeen]=useState(0)
  const [hidden,dismiss]=useState<number[]>([])
  const groups=new Map<string,Activity[]>()
  for(const row of history){
    if(row.id===job?.id||hidden.includes(row.id)) continue
    const key=row.status==='FAILED'?row.kind+'-'+row.error:String(row.id)
    const group=groups.get(key)??[]
    group.push(row)
    groups.set(key,group)
  }
  const failed=latest?.status==='FAILED' && !latest.error?.startsWith('Planning stopped')
  async function stop(id: number) {
    setStopping(true)
    try {
      await api('/workspace/ai/' + id + '/stop', 'POST')
      setJobs(current => current.filter(item => item.id !== id))
      await fetchPage()
    } catch (error) {
      notify(errorMessage(error))
    } finally {
      setStopping(false)
    }
  }
  return <>
    <button className="icon-btn" aria-label="Planning activity" title="Planning activity" onClick={()=>{show(true);markSeen(latest?.id??0);if(!uiPreview)void fetchPage()}}>
      {job?<LoaderCircle className="processing" aria-label="Planning in progress"/>:<History size={19} color={failed?'var(--error)':undefined}/>}
      {latest?.id>seen && (failed||latest?.decision==='PENDING') && <span className="notification-dot" aria-label={failed?'Planning failed':'Proposal ready'}/>}
    </button>
    {open && <Dialog variant="right" title="Planning activity" onClose={()=>show(false)}>
      <div className="detail-stack">
      {job && <div className="tile"><h3>{names[job.kind]} · {job.status==='QUEUED'?'Queued':'In progress'}</h3>
        {job.stage && stages[job.stage] && <p role="status">{stages[job.stage]}</p>}
        <small>{job.startedAt?'Started':'Queued'} {new Date(job.startedAt||job.createdAt).toLocaleTimeString()} ? {Math.max(0,Math.floor((now-Date.parse(job.startedAt||job.createdAt))/1000))} s</small>
        <button className="btn secondary" disabled={stopping} onClick={()=>void stop(job.id)}>Cancel request</button></div>}
      {[...groups.values()].map((rows,index)=>{
        const row=rows[0]
        const label=row.error?.startsWith('Planning stopped')?'Cancelled':row.decision==='PENDING'?'Ready for review':row.status==='SUCCEEDED'&&!row.decision?'Completed':(row.decision||row.status).toLowerCase().replaceAll('_',' ')
        const seconds=row.startedAt&&row.finishedAt?(Date.parse(row.finishedAt)-Date.parse(row.startedAt))/1000:null
        return <details className="history-row" key={row.id} open={index===0&&!job}>
          <summary>{names[row.kind]} <span>{label}{rows.length>1?' ? '+rows.length:''}</span></summary>
          <small>{new Date(row.startedAt||row.createdAt).toLocaleString()}{seconds!==null?' ? '+seconds.toFixed(1)+' s':''}</small>
          {row.error && <p>{row.error}</p>}
          {rows.length>1 && <details><summary>Previous requests</summary>{rows.slice(1).map(r=><small key={r.id}>#{r.id} ? {new Date(r.createdAt).toLocaleString()}</small>)}</details>}
          <div className="section-line"><Link className="text-link" to={routes[row.kind]||'/overview'} onClick={()=>show(false)}>Open workspace</Link>
          {row.decision!=='PENDING' && <button className="text-link" onClick={()=>dismiss(ids=>[...ids,...rows.map(r=>r.id)])}>Dismiss</button>}</div>
        </details>
      })}
      {!loading && !groups.size && !job && <p>No planning activity to show.</p>}
      {loading?<Loading/>:more && <button className="btn secondary" onClick={()=>void fetchPage(history.at(-1)?.id)}>Show older activity</button>}
      </div>
    </Dialog>}
  </>
}

export function WorkspaceLayout() {
  const { user, profile, logout, save, notify, planning, previewPersonal } = useWorkspace()
  const [compact, setCompact] = useState(false)
  const [dialog, setDialog] = useState<'nav' | 'search' | 'notifications' | null>(null)
  const [themeBusy, setThemeBusy] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)
  const { pathname } = useLocation()
  const reduced = useReducedMotion()
  const outlet = useOutlet()
  const current = destinations.find(item => item.path === pathname)
  const group = groups.find(item => item.items.some(destination => destination.path === pathname))
  const label = user?.name ?? (previewPersonal.name || 'Local preview')
  const overlaps = sessionConflicts(planning.sessions).filter(pair => pair.first.date >= todayKey(profile?.settings.timezone ?? 'Asia/Kolkata')).length
  const initials = (user?.name || previewPersonal.name || '').trim().split(/\s+/).slice(0, 2).map(name => name[0]).join('').toUpperCase()
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setDialog('search')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  useEffect(() => { document.querySelector('.workspace-body')?.scrollTo(0, 0) }, [pathname])

  async function toggleTheme() {
    if (!profile) return
    setThemeBusy(true)
    try { await save('settings', { ...profile.settings, theme: document.documentElement.dataset.theme === 'dark' ? 'LIGHT' : 'DARK' }) }
    catch (error) { notify(errorMessage(error)) }
    finally { setThemeBusy(false) }
  }

  return <div className={'workspace' + (compact ? ' compact' : '')}>
    <a className="skip-link" href="#content">Skip to content</a>
    <aside className="sidebar">
      <div className="sidebar-brand"><Link to="/overview" aria-label="AgyAdvisor overview"><Brand markOnly={compact} /></Link>
        <button className="icon-btn" type="button" aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCompact(!compact)}>{compact ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
      </div>
      <LayoutGroup id="workspace-sidebar"><Navigation compact={compact} /></LayoutGroup>
      <Link to="/settings?section=personal" className="sidebar-account" title={compact ? user?.name : undefined}><span className="avatar">{initials || <UserRound size={17} />}</span><span className="account-name"><strong>{label}</strong><small>Student workspace</small></span></Link>
    </aside>
    <div className="workspace-body">
      <header className="topbar">
        <button className="icon-btn mobile-menu" aria-label="Open navigation" onClick={() => setDialog('nav')}><Menu size={22} /></button>
        <nav className="breadcrumb" aria-label="Breadcrumb">{group && <span className="breadcrumb-group">{group.label} / </span>}<span aria-current="page">{current?.title ?? 'Workspace'}</span></nav>
        <div className="topbar-actions"><BackgroundPlanning />
          <button className="search-button" onClick={() => setDialog('search')} aria-label="Search workspace" aria-keyshortcuts="Control+K Meta+K"><Search size={17} /><span>Search workspace</span><kbd>Ctrl K</kbd></button>
          <button className="icon-btn" aria-label="Notifications" onClick={() => setDialog('notifications')}><Bell size={19} />{overlaps > 0 && <span className="notification-dot" aria-label="Unread schedule signals" />}</button>
          <button className="icon-btn" aria-label="Toggle theme" disabled={themeBusy} onClick={toggleTheme}><Sun className="theme-sun" size={18} /><Moon className="theme-moon" size={18} /></button>
          <details className="profile-menu" key={pathname}><summary aria-label="Student profile menu"><span className="avatar">{initials || <UserRound size={17} />}</span><ChevronsUpDown size={15} /></summary><div>
            <p><strong>{label}</strong><small>{user?.email}</small></p><Link to="/settings">Profile &amp; Settings</Link>
            {user && <button disabled={logoutBusy} onClick={async () => { setLogoutBusy(true); try { await logout() } catch (error) { notify(errorMessage(error)) } finally { setLogoutBusy(false) } }}><LogOut size={16} /> {logoutBusy ? 'Signing out…' : 'Logout'}</button>}
          </div></details>
        </div>
      </header>
      <main id="content" className="workspace-content">
        <motion.div key={pathname} variants={pageMotion} initial={reduced ? false : "enter"} animate="visible"><Suspense fallback={<Loading />}>{outlet}</Suspense></motion.div>
      </main>
    </div>
    {dialog === 'search' && <SearchDialog close={() => setDialog(null)} toggleTheme={toggleTheme} />}
    {dialog === 'notifications' && <Dialog variant="right" title="Notifications" onClose={() => setDialog(null)}>{!uiPreview && <PlanningNotifications/>}{overlaps ? <Link className="replan-notice" to="/replanning" onClick={() => setDialog(null)}>{overlaps} overlapping {overlaps === 1 ? 'pair' : 'pairs'} of study sessions</Link> : <Empty icon={Bell} title="No session overlaps" text="Schedule conflicts will appear here when detected." />}</Dialog>}
    {dialog === 'nav' && <Dialog variant="left" title="Workspace navigation" onClose={() => setDialog(null)}><LayoutGroup id="workspace-drawer"><Navigation close={() => setDialog(null)} /></LayoutGroup></Dialog>}
  </div>
}
