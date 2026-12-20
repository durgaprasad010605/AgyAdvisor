"""Activity dependencies scoped to a single saved subject or milestone."""
from collections import defaultdict
from zoneinfo import ZoneInfo

from .scheduling import local_instant, INACTIVE_SESSIONS


def key(row):
    ref = getattr(row,"planning_source",None) or ""
    identifier = getattr(row,"activity_id",None) or ref.partition("#")[2]
    if not identifier and ref.startswith("topic:"):
        identifier = ref[6:]
    if not identifier and getattr(row,"source",None) and getattr(row.source,"kind",None)=="topic":
        identifier = row.source.id
    if identifier:
        return ("m"+row.milestone_id if row.milestone_id else "s"+(row.subject_id or ""),identifier)


class Dependencies:
    def __init__(self,context):
        self.parents, self.labels, self.effort = {}, {}, {}
        self.children = defaultdict(set)
        self.confirmed = defaultdict(int)
        self.trouble = {}
        self.known = defaultdict(set)
        self.invalid = []
        self.shared = {}
        academic = defaultdict(list)
        def normalize(text):
            return " ".join(text.casefold().split())
        def add(scope,identifier,title,minutes,requires,recommended,done):
            node = (scope,identifier)
            parents = {(scope,p) for p in requires}
            # The persisted inventory order must be a topological ordering. A forward
            # reference, self-loop or cycle necessarily violates this condition.
            if node in self.parents or any(k not in self.parents or k==node for k in parents | {(scope,r) for r in recommended}):
                self.invalid.append(title)
            self.parents[node] = parents
            self.labels[node] = title
            self.effort[node] = minutes
            if done:
                self.confirmed[node] = minutes
            for parent in parents:
                self.children[parent].add(node)
        for subject in context.subjects:
            for unit in subject.units:
                for t in unit.topics:
                    d = t.details
                    add("s"+subject.id,t.id,t.title,d.minutes if d else 30,
                        (d.requires or []) if d else [],(d.recommended or []) if d else [],t.complete)
                    if d and d.subtopics:
                        academic[normalize(t.title)].append((subject.title, {normalize(x) for x in d.subtopics}))
        for m in context.milestones:
            previous = {}
            for l in m.lessons:
                if not l.activity_id:
                    continue
                parents = set(l.requires)
                if l.topic in previous:
                    parents.add(previous[l.topic])
                add("m"+m.id,l.activity_id,l.title,l.minutes,parents,l.recommended,m.status=="Completed")
                previous[l.topic] = l.activity_id
                # Syllabus text is not proof of mastery. Suggest reuse without awarding time twice.
                for subject,concepts in academic.get(normalize(l.topic), []):
                    overlap=[c for c in l.concepts if normalize(c) in concepts]
                    if len(overlap)>=2:
                        self.shared["m"+m.id,l.activity_id]=(subject,overlap)
                        break
        for s in context.sessions:
            k=key(s)
            if k not in self.parents:
                continue
            if s.status=="Completed":
                self.confirmed[k]+=s.actual_minutes or 0
                self.known[k].update((s.feedback or {}).get("known",[]))
            if s.status=="Needs revision":
                self.trouble[k]=(s.feedback or {}).get("difficulty") or s.title

    def descendants(self, roots):
        pending=list(roots)
        found=set()
        while pending:
            for child in self.children[pending.pop()]:
                if child not in found and self.confirmed[child]<self.effort[child]:
                    found.add(child)
                    pending.append(child)
        return found

    def disrupted(self,request):
        by_id={s.id:s for s in request.context.sessions}
        roots={key(by_id[i.session_id]) for i in request.context.open_issues
               if i.id in request.parameters.event_ids and i.session_id in by_id and not i.resolved_at
               and i.kind in {"MISSED_SESSION","PARTIAL_SESSION","SESSION_CANCELLED"}}
        return self.descendants(roots-{None})

    def release(self,request):
        affected = self.disrupted(request)
        edited={i.details.after for i in request.context.open_issues
                if i.id in request.parameters.event_ids and i.kind=="SUBJECT_REQUIREMENTS"
                and not i.resolved_at and isinstance(i.details.after,str)}
        for s in request.context.sessions:
            node=key(s)
            if s.subject_id in edited and node and not s.task_id and not s.milestone_id and node not in self.parents:
                affected.add(node)
        locked = set(request.parameters.locked_session_ids)
        zone = ZoneInfo(request.context.student.timezone)
        return {s.id for s in request.context.sessions if key(s) in affected and s.source=="advisor"
                and s.status=="Scheduled" and not s.complete and s.id not in locked
                and (local_instant(s.date,s.start,zone) or request.context.generated_at)>request.context.generated_at}

    def advice(self,session):
        k=key(session)
        if k in self.trouble:
            return ("Revisit "+self.trouble[k]+". Trace a simpler example, then solve a new case without notes.")[:160]
        if self.known.get(k):
            return ("Continue unfinished work. Already confirmed: "+", ".join(sorted(self.known[k])))[:160]
        if k in self.shared:
            subject,concepts=self.shared[k]
            return (f"Reuse your {subject} example for "+", ".join(concepts)+". Check the career exercise separately.")[:160]
        return session.explanation

    def verify_order(self,context,proposal,issue):
        zone=ZoneInfo(context.student.timezone)
        removed={c.source_session_id for c in proposal.changes if c.source_session_id}
        rows=[]
        old={s.id:s for s in context.sessions}
        for s in context.sessions:
            k=key(s)
            if s.id in removed or s.complete or s.status in INACTIVE_SESSIONS or k not in self.parents:
                continue
            begin=local_instant(s.date,s.start,zone)
            finish=local_instant(s.date,s.end,zone)
            if begin and finish and finish>context.generated_at:
                rows.append((begin,finish,k,s.planned_minutes or s.end-s.start,s.id,False))
        for c in proposal.changes:
            s=c.session
            if not s:
                continue
            k=key(old[c.source_session_id]) if c.source_session_id in old else key(s)
            if k in self.parents:
                rows.append((s.starts_at,s.ends_at,k,s.planned_minutes,s.id,True))
        expected=defaultdict(int,self.confirmed)
        finished={}
        changed={k for _,_,k,_,_,new in rows if new}
        impacted=self.descendants(changed)
        for start,end,k,length,identifier,new in sorted(rows):
            unmet=[p for p in self.parents[k] if expected[p]<self.effort.get(p,1) or finished.get(p,start)>start]
            if unmet:
                if new or k in impacted:
                    issue("activity_dependency","Schedule required learning before "+self.labels[k],[identifier])
                continue
            expected[k]+=length
            finished[k]=end


def released_context(context,ids):
    return context.model_copy(update={"sessions":[s for s in context.sessions if s.id not in ids]}) if ids else context
