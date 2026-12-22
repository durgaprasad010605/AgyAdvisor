import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileUp } from 'lucide-react'
import { useWorkspace } from '../hooks/useWorkspace'
import { api, errorMessage } from '../services/api'
import { priorities, type Subject, type Priority } from '../context/planning'
import { Dialog } from './ui'
import { StudyRequirementFields, readStudyRequirement } from './StudyRequirementFields'

type Source = { subtopics?: string[]; title: string; page: number; original: string }
type Course = { credits?: string; endPage?: number; title: string; code: string; semester: string; page: number; units: (Source & { topics: Source[] })[] }
type Result = { pages: number; fingerprint: string; subjects: Course[]; warnings: string[]; unassigned: {page: number; text: string}[] }
type Review = Omit<Course,'units'> & { selected: boolean; units: { title: string; text: string; sources: Source[] }[] }
type Job = { status: string; stage?: string; result?: Result; error?: string }
const path = '/workspace/syllabus'
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g,' ')
const lines = (s: string) => s.split('\n').map(t=>t.trim()).filter(Boolean)
const blank = () => ({ title:'', text:'', sources:[] as Source[] })
function match(c: Review, subjects: Subject[]) {
  return subjects.find(s => norm(s.title)===norm(c.title) && (!s.semester || s.semester===c.semester))
}

export function SyllabusImport({ onImported }: { onImported?: (items: Subject[]) => void }) {
  const { user, profile, planning, notify, refreshPlanning } = useWorkspace()
  const navigate = useNavigate()
  const key = 'syllabus:v2:'+user?.username
  const context = profile?.academic
  const semester = String(context?.semester ?? '')
  const [id,setId] = useState(()=>sessionStorage.getItem(key) || '')
  const [open,show] = useState(false)
  const [job,setJob] = useState<Job>()
  const [draft,setDraft] = useState<Review[]>([])
  const [error,report] = useState('')
  const [assist,allowAssist] = useState(false)
  const [saving,save] = useState(false)
  const [progress,track] = useState<number>()
  const upload = useRef<XMLHttpRequest | null>(null)
  const selected = draft.filter(c=>c.selected)
  const result = job?.result

  useEffect(()=>{
    if (!id || !open || result) return
    let active=true, timer=0
    async function read(){
      try {
        const next = await api<Job>(path+'/'+id)
        if(!active) return
        setJob(next)
        if(next.status==='READING') timer=window.setTimeout(read,1200)
        if(next.result) setDraft(next.result.subjects.map(c=>({...c, semester:c.semester || semester,
          selected:next.status!=='SAVED' && (!c.semester || c.semester===semester || !next.result?.subjects.some(s=>s.semester===semester)),
          units:c.units.map(u=>({title:u.title,text:u.topics.map(t=>t.title).join('\n'),sources:u.topics}))})))
      } catch(e) { if(active) report(errorMessage(e)) }
    }
    void read()
    return ()=>{active=false;window.clearTimeout(timer)}
  },[id,open,result,semester])

  async function send(file?:File) {
    if(!file || progress!==undefined || id) return
    report('')
    if(!/\.pdf$/i.test(file.name) || file.size>12*1024*1024 || !file.size) return report('Choose a PDF up to 12 MB.')
    track(0)
    const req=new XMLHttpRequest()
    upload.current=req
    try {
      const {token}=await api<{token:string}>('/auth/csrf')
      if(upload.current!==req) return
      req.open('POST','/api'+path+'?assist='+assist)
      req.setRequestHeader('Content-Type','application/pdf')
      req.setRequestHeader('X-XSRF-TOKEN',token)
      req.upload.onprogress=e=>track(Math.round(100*e.loaded/file.size))
      req.responseType='json'
      req.timeout=60000
      req.onload=()=>{
        if(req.status>=200 && req.status<300 && req.response?.id){
          sessionStorage.setItem(key,req.response.id)
          setId(req.response.id)
        } else report(req.response?.message || 'Upload failed. Check the PDF and try again.')
      }
      req.onerror=req.ontimeout=()=>report('Connection interrupted. Try again.')
      req.onloadend=()=>track(undefined)
      req.send(file)
    } catch(e){track(undefined);report(errorMessage(e))}
  }
  function reset(){
    upload.current?.abort()
    upload.current=null
    if(id && job?.status!=='SAVED') void api(path+'/'+id,'DELETE').catch(e=>notify(errorMessage(e)))
    sessionStorage.removeItem(key)
    setId('');setJob(undefined);setDraft([]);report('');track(undefined)
  }
  function update(index:number, change:Partial<Review>){
    setDraft(draft.map((c,i)=>i===index?{...c,...change}:c))
  }
  async function confirm(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!result || saving) return
    const form=new FormData(e.currentTarget)
    const subjects=selected.map((c,i)=>{
      const prefix='s'+i+'-'
      const prior=match(c,planning.subjects)
      const units=c.units.map((u,j)=>{
        const old=prior?.units.find(v=>norm(v.title)===norm(u.title))
        return {id:old?.id || crypto.randomUUID(),title:u.title.trim(),topics:lines(u.text).map(t=>{
          const found=old?.topics.find(v=>norm(v.title)===norm(t))
          const source=u.sources.find(v=>norm(v.title)===norm(t))
          const field=prefix+j+'-'+norm(t)
          const practice=form.has(prefix+'practice') || form.has(field+'-practice')
          const revision=form.has(prefix+'revision') || form.has(field+'-revision')
          return {id:found?.id || crypto.randomUUID(),title:t,complete:found?.complete || form.has(prefix+j+'-known') || form.has(field+'-known'),details:{
            fingerprint:result.fingerprint,page:source?.page,original:source?.original,regulation:context?.regulation,
            requires:found?.details?.requires,recommended:found?.details?.recommended,subtopics:source?.subtopics || found?.details?.subtopics || [],practice,revision,
            minutes:(t.split(/\s+/).length>5?35:20)+(practice?20:0)+(revision?10:0)}}
        })}
      })
      const subject:Subject={...prior,id:prior?.id || crypto.randomUUID(),title:c.title.trim(),code:c.code.trim(),
        semester:c.semester,priority:form.get(prefix+'priority') as Priority,units,requirement:readStudyRequirement(form,prefix)}
      return {subject,exam:form.get(prefix+'exam') || null}
    })
    if(subjects.some(({subject:s})=>!s.units.length || s.units.some(u=>!u.topics.length || u.topics.some(t=>t.title.length>160) || new Set(u.topics.map(t=>norm(t.title))).size!==u.topics.length)))
      return report('Each unit needs unique topics of up to 160 characters. Split long entries onto separate lines.')
    save(true);report('')
    try {
      const response=await api<{warning?:string}>(path+'/'+id+'/confirm'+(onImported?'?deferPlanning=true':''),'POST',{key:crypto.randomUUID(),subjects})
      sessionStorage.removeItem(key)
      show(false);setId('');setJob(undefined);setDraft([])
      const snapshot = await refreshPlanning()
      if (onImported) {
        const imported = snapshot.subjects.filter(s => subjects.some(({subject}) =>
          subject.id === s.id || (norm(subject.title) === norm(s.title) && subject.semester === s.semester)))
        onImported(imported)
        notify('Subjects saved. Continue setting up your plan.')
      } else if(response.warning) notify(response.warning)
      else navigate('/planning-setup?result=1')
    } catch(err){ report(errorMessage(err)) } finally{ save(false) }
  }
  return <><button className="btn secondary" onClick={()=>show(true)}><FileUp size={16}/>{id?'Resume import':onImported?'Import subjects from PDF':'Import syllabus'}</button>
    {open && <Dialog title={result?"Review your subjects":"Import syllabus"} className="syllabus-dialog" onClose={()=>show(false)}>
      <div className="content-stack import-review"><ol className="progress-rail">{['Choose PDF','Read topics','Review & save'].map((step,i)=><li key={step} aria-current={i===(result?2:id||progress!==undefined?1:0)?'step':undefined}>{step}</li>)}</ol>
        <small>{[context?.university,context?.degree,context?.branch,semester && 'Semester '+semester,context?.regulation].filter(Boolean).join(' · ')}</small>
        {!id && progress===undefined && <label><input type="checkbox" checked={assist} onChange={e=>allowAssist(e.target.checked)}/> If headings are unclear, allow AI to group up to 40 unassigned lines from one page. Leave off for private documents.</label>}
        {!id && progress===undefined && <label className="tile content-stack" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void send(e.dataTransfer.files[0])}}>
          <FileUp/> Drop a syllabus PDF or browse · 12 MB
          <input type="file" accept=".pdf,application/pdf" onChange={e=>{void send(e.target.files?.[0]);e.target.value=''}}/>
          <small>Review the topics before saving. We discard the PDF after reading it.</small>
        </label>}
        {progress!==undefined && <label>Uploading {progress}% <progress value={progress} max={100}/></label>}
        {id && !result && <div role="status">{job?.error || job?.stage || job?.status || 'Opening import…'}</div>}
        {(id || progress!==undefined) && <button className="btn secondary" disabled={saving} onClick={reset}>{result?'Choose another PDF':'Cancel'}</button>}
        {result && <form className="content-stack" onSubmit={confirm}>
          <strong>{result.pages} {result.pages===1?'page':'pages'} · {selected.length} of {draft.length} subjects selected</strong>
          {job?.status==='SAVED' && <p>Previously imported. Select only new or revised subjects.</p>}
          {!!(result.warnings.length+result.unassigned.length) && <details open><summary>Check these lines</summary>
            {result.warnings.map((w,i)=><p key={i}>{w}</p>)}
            {result.unassigned.map((w,i)=><p key={i}>Unassigned · p. {w.page} · {w.text}</p>)}
          </details>}
          <div className="section-line">{['All','Current semester','Backlogs','None'].map(filter=><button type="button" className="btn secondary" key={filter} onClick={()=>setDraft(draft.map(c=>({...c,selected:filter==='All'||(filter==='Backlogs'&&Number(c.semester)<Number(semester))||(filter==='Current semester'&&c.semester===semester)})))}>{filter}</button>)}</div>
          {draft.map((c,i)=>{
            const prior=match(c,planning.subjects)
            const old=prior?.units.flatMap(u=>u.topics.map(t=>norm(u.title+' / '+t.title))) || []
            const next=c.units.flatMap(u=>lines(u.text).map(t=>norm(u.title+' / '+t)))
            const removed=old.filter(t=>!next.includes(t))
            const prefix='s'+selected.indexOf(c)+'-'
            function unit(j:number,patch:Partial<Review['units'][number]>){
              update(i,{units:c.units.map((u,k)=>j===k?{...u,...patch}:u)})
            }
            return <section className="tile content-stack" key={i}>
              <label><input type="checkbox" checked={c.selected} onChange={e=>update(i,{selected:e.target.checked})}/> {c.code} {c.title || 'Untitled subject'} · S{c.semester}{Number(c.semester)<Number(semester) && ' (backlog)'} · {next.length} topics</label>
              {c.selected && <>
                {!!c.page && <small>PDF p. {c.page}{c.endPage && c.page!==c.endPage?'–'+c.endPage:''} {c.credits && '· '+c.credits+' credits'}</small>}
                <label>Subject<input required maxLength={160} value={c.title} onChange={e=>update(i,{title:e.target.value})}/></label>
                <div className="form-grid"><label>Code<input maxLength={24} value={c.code} onChange={e=>update(i,{code:e.target.value})}/></label>
                <label>Semester<input required type="number" min={1} max={30} value={c.semester} onChange={e=>update(i,{semester:e.target.value})}/></label></div>
                {prior && <label><input required type="checkbox" key={JSON.stringify(next)} /> Update {prior.title} · {next.length-next.filter(t=>old.includes(t)).length} new · {removed.length} archived. Matching topics retain progress. {removed.join(', ')}</label>}
                <details><summary>{c.units.length} units · Review and edit topics</summary>
                  <small>One topic per line. Use Enter to split or join lines to merge. Edited text is marked as your own.</small>
                  {c.units.map((u,j)=><div className="content-stack" key={j}>
                    <label>Unit<input required maxLength={160} value={u.title} onChange={e=>unit(j,{title:e.target.value})}/></label>
                    <textarea aria-label="Topics" required rows={5} value={u.text} onChange={e=>unit(j,{text:e.target.value})}/>
                    <details><summary>Known topics and practice</summary>
                      <label><input name={prefix+j+'-known'} type="checkbox"/> I know this whole unit</label>
                      {lines(u.text).map((t,k)=>{
                        const field=prefix+j+'-'+norm(t)
                        return <fieldset key={t+k}><legend>{t}</legend>
                          {['known','practice','revision'].map(option=><label key={option}><input name={field+'-'+option} type="checkbox"/> {option} </label>)}
                        </fieldset>
                      })}
                      <small>Individual practice and revision add to the options selected for the subject.</small>
                    </details>
                    <details><summary>Source text</summary>{u.sources.map((t,k)=><p key={k}>p. {t.page} · {t.original}</p>)}</details>
                    <button type="button" className="btn secondary" onClick={()=>update(i,{units:c.units.filter((_,k)=>j!==k)})}>Remove unit</button>
                  </div>)}
                  <button type="button" className="btn secondary" onClick={()=>update(i,{units:[...c.units,blank()]})}>Add unit</button>
                </details>
                <StudyRequirementFields prefix={prefix} value={prior?.requirement} required/>
                <div className="form-grid"><label>Exam date<input name={prefix+'exam'} type="date"/></label>
                  <label>Priority<select name={prefix+'priority'} defaultValue={prior?.priority || 'Normal'}>{priorities.map(p=><option key={p}>{p}</option>)}</select></label></div>
                <label><input type="checkbox" defaultChecked name={prefix+'practice'}/> Include practice</label>
                <label><input type="checkbox" name={prefix+'revision'}/> Include revision</label>
              </>}
            </section>
          })}
          <button type="button" className="btn secondary" onClick={()=>setDraft([...draft,{title:'',code:'',semester,page:0,selected:true,units:[blank()]}])}>Add missing subject</button>
          <button className="btn primary" disabled={saving || !selected.length || selected.length>30}>{saving?'Saving…':onImported?'Save subjects and continue setup':'Save & make my plan'}</button>
        </form>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>}
  </>
}
