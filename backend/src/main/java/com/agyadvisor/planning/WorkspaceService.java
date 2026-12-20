package com.agyadvisor.planning;

import com.agyadvisor.account.ProfileService;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.fasterxml.jackson.databind.SerializationFeature;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.*;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

import static com.agyadvisor.planning.WorkspaceData.*;
import static com.agyadvisor.planning.WorkspaceQueries.*;
import static com.agyadvisor.planning.WorkspaceRepository.Table;
import static com.agyadvisor.planning.WorkspaceRepository.Table.*;
import static org.springframework.http.HttpStatus.*;

@Profile("!ui")
@Service
class WorkspaceService {
    private static final Set<String> PRIORITIES = Set.of("LOW", "NORMAL", "HIGH");
    private static final Set<String> SUBJECT_TYPES = Set.of("THEORY", "PRACTICAL", "LABORATORY", "ELECTIVE", "OTHER");
    private static final Set<String> TASK_TYPES = Set.of("ASSIGNMENT", "ACADEMIC", "CAREER", "PERSONAL", "EXAMINATION",
            "LABORATORY", "PROJECT", "PRESENTATION", "REVISION", "OTHER");
    private static final Set<String> SESSION_TYPES = Set.of("ACADEMIC", "CAREER", "REVISION", "BREAK", "ASSIGNMENT",
            "EXAMINATION", "PROJECT", "OTHER");
    private static final Set<String> MILESTONE_STATUSES = Set.of("UPCOMING", "CURRENT", "BLOCKED", "COMPLETED");
    private final WorkspaceRepository repo;
    private final WorkspaceQueries queries;
    private final WorkspaceEvents events;
    private final ProfileService profiles;
    private final ObjectWriter revisionWriter;
    private final ObjectMapper json;

    WorkspaceService(WorkspaceRepository repo, WorkspaceQueries queries, WorkspaceEvents events, ProfileService profiles, ObjectMapper json) {
        this.repo = repo;
        this.queries = queries;
        this.events = events;
        this.profiles = profiles;
        this.json=json;
        revisionWriter = json.writer().with(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);
    }

    @Transactional(readOnly = true)
    Snapshot get(long user) {
        guard(user, false);
        return queries.snapshot(user, zone(user));
    }

    @Transactional(readOnly = true)
    Analytics analytics(long user, LocalDate from, LocalDate through) {
        guard(user, false);
        require(!through.isBefore(from) && ChronoUnit.DAYS.between(from, through) <= 365, "Choose a date range of up to 366 days");
        var zone = zone(user);
        return queries.analytics(queries.snapshot(user, zone), from, through);
    }

    @Transactional(readOnly = true)
    PlanningContext context(long user) {
        guard(user, false);
        var student = profiles.planningContext(user);
        var data = queries.snapshot(user, ZoneId.of(student.timezone()));
        var openIssues = queries.openIssues(user);
        var inputs = List.of(1, Long.toString(user), student, data.subjects(), data.tasks(), data.sessions(),
                data.events(), data.milestones(), openIssues, data.skillTargets());
        try {
            var revision = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(revisionWriter.writeValueAsBytes(inputs)));
            return new PlanningContext(1, Long.toString(user), Instant.now(), revision, student, data.subjects(), data.tasks(),
                    data.sessions(), data.events(), data.milestones(), openIssues, data.skillTargets());
        } catch (NoSuchAlgorithmException | com.fasterxml.jackson.core.JsonProcessingException failure) {
            throw new IllegalStateException("Could not build the planning context revision", failure);
        }
    }

    @Transactional
    Snapshot subject(long user, Long id, Subject data) {
        return saveSubject(user,id,data,true);
    }

    @Transactional
    void setup(long user, List<JourneyController.SubjectInput> inputs) {
        guard(user,true);
        if(!repo.hasColumn("subjects","study_requirement"))
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Apply the Stage 3.1 SQL update in Workbench");
        var context=context(user);
        require(context.student().academic()!=null && context.student().availability()!=null,
                "Save academic details and study availability first");
        var titles=new HashSet<String>();
        for(var input:inputs) {
            var data=input.subject();
            require(data.requirement()!=null,"Enter study requirements for each subject");
            require(titles.add(data.title().strip().toLowerCase(Locale.ROOT)),"A subject was entered twice");
            var subjectId=existingId(data.id());
            if(subjectId==null && context.subjects().stream().anyMatch(s->s.title().equalsIgnoreCase(data.title().strip())))
                throw new ResponseStatusException(CONFLICT,"This subject already exists. Reload the setup to edit it.");
            if(!blank(data.code()) && context.subjects().stream().anyMatch(s->!Objects.equals(s.id(),data.id())
                    && data.code().strip().equalsIgnoreCase(s.code())))
                throw new ResponseStatusException(CONFLICT,"This subject code already exists. Review the syllabus update.");
            var saved=saveSubject(user,subjectId,data,false);
            if(input.exam()!=null) {
                var subject=saved.subjects().stream().filter(s->s.title().equals(data.title().strip())).findFirst().orElseThrow();
                if(saved.events().stream().noneMatch(e->e.category().equals("Exam") && e.date().equals(input.exam()) && subject.id().equals(e.subjectId())))
                    saveEvent(user,null,new Event(null,subject.title()+" exam",input.exam(),null,null,false,"Exam",subject.id(),""),false);
            }
        }
    }

    @Transactional
    Snapshot addCommitments(long user,JourneyController.Commitment block) {
        guard(user,true);
        var zone=zone(user);
        require(!block.startDate().isBefore(LocalDate.now(zone)) && !block.endDate().isBefore(block.startDate())
                && block.endDate().isBefore(block.startDate().plusDays(14)),"Choose up to 14 consecutive dates starting today or later");
        require(block.start()<block.end(),"End time must be after start time");
        var subject=link(SUBJECTS,user,block.subjectId());
        var subjectKey=subject==null?"":subject.toString();
        var snapshot=queries.snapshot(user,zone);
        for(var day:block.startDate().datesUntil(block.endDate().plusDays(1)).toList()) {
            int end=block.end()==1440?0:block.end();
            boolean nextDay=block.end()==1440;
            var title=block.title().strip();
            if(snapshot.events().stream().anyMatch(e->e.title().equals(title) && e.date().equals(day)
                    && Objects.equals(e.subjectId(),subjectKey) && Objects.equals(e.start(),block.start()) && Objects.equals(e.end(),end) && e.endsNextDay()==nextDay))
                continue;
            snapshot=saveEvent(user,null,new Event(null,title,day,block.start(),end,nextDay,"Other",subjectKey,subject==null?"":"Subject study restriction"),true);
        }
        return snapshot;
    }

    @Transactional
    Snapshot completeBatch(long user, List<Long> sessionIds) {
        guard(user,true);
        for(long id:new LinkedHashSet<>(sessionIds)) saveFeedback(user,id,new JourneyController.Feedback("completed",null,null,null,null,null));
        return queries.snapshot(user,zone(user));
    }

    @Transactional
    Snapshot checkIn(long user, long id, JourneyController.Feedback feedback) {
        guard(user,true);
        saveFeedback(user,id,feedback);
        return queries.snapshot(user,zone(user));
    }

    private void saveFeedback(long user,long id,JourneyController.Feedback feedback) {
        var row=repo.owned(STUDY_SESSIONS,user,id,"");
        var status=str(row,"status");
        if(Set.of("COMPLETED","MISSED","CANCELLED").contains(status)) return;
        require(Set.of("SCHEDULED","IN_PROGRESS").contains(status),"The session is no longer available for check-in");
        require(!stamp(row,"ends_at").isAfter(now()),"Check in after the session ends");
        int planned=(int)Duration.between(stamp(row,"starts_at"),stamp(row,"ends_at")).toMinutes();
        var outcome=feedback.outcome();
        boolean extended=repo.hasColumn("study_sessions","learning_feedback");
        if(!extended && (!Set.of("completed","partial","missed").contains(outcome) || feedback.known()!=null && !feedback.known().isEmpty()))
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Apply database/stage_5.sql in MySQL Workbench.");
        if(!repo.hasColumn("study_sessions","check_in_reason"))
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Apply the Stage 3.1 SQL update in Workbench");
        var snapshot=queries.snapshot(user,zone(user));
        var current=snapshot.sessions().stream().filter(x->x.id().equals(String.valueOf(id))).findFirst().orElseThrow();
        boolean blocked=!current.blockedBy().isEmpty();
        var evidence=json.createObjectNode().put("outcome",outcome).put("reportedAt",Instant.now().toString());
        if("later".equals(outcome)) {
            evidence.put("resumeAt",Instant.now().plusSeconds(3600).toString());
            repo.update(STUDY_SESSIONS,user,id,values("learning_feedback",evidence.toString()));
            return;
        }
        int actual=switch(outcome) {
            case "completed","outside" -> planned;
            case "partial" -> feedback.minutes()==null?0:feedback.minutes();
            case "revision" -> feedback.minutes()==null || feedback.minutes()==0?planned:feedback.minutes();
            case "missed","deferred" -> 0;
            default -> throw new ResponseStatusException(BAD_REQUEST,"Choose a check-in outcome");
        };
        require(actual>=0 && actual<=planned && (!"partial".equals(outcome) || actual>0 && actual<planned),
                "Enter actual minutes below the planned duration for partial study.");
        require(!blocked || actual==0 || outcome.equals("revision"),"First confirm the required learning: "+String.join(", ",current.blockedBy()));
        var known=feedback.known()==null?Set.<String>of():new LinkedHashSet<>(feedback.known());
        int credit=outcome.equals("revision")?0:actual;
        if(!known.isEmpty()) {
            var concepts=new LinkedHashSet<String>();
            for(var m:snapshot.milestones()) if(m.id().equals(current.milestoneId()))
                for(var l:m.lessons()) if(!current.activity().isEmpty() && current.activity().equals(l.path("activityId").asText()))
                    l.path("concepts").forEach(c->concepts.add(c.asText()));
            for(var subject:snapshot.subjects()) if(subject.id().equals(current.subjectId()))
                for(var u:subject.units()) for(var t:u.topics()) if(t.id().equals(current.activity()) && t.details()!=null && t.details().subtopics()!=null)
                    concepts.addAll(t.details().subtopics());
            require(outcome.equals("partial") && concepts.containsAll(known),"Choose subtopics from the current learning activity.");
            evidence.set("known",json.valueToTree(known));
        }
        if(feedback.percent()!=null) evidence.put("percent",feedback.percent());
        if(!blank(feedback.difficulty())) evidence.put("difficulty",feedback.difficulty().strip());
        evidence.put("credit",credit).put("spent",actual);
        var state=switch(outcome) {
            case "revision","deferred" -> "CANCELLED";
            case "missed" -> "MISSED";
            default -> "COMPLETED";
        };
        var update=values("status",state,"completed_at",state.equals("COMPLETED")?now():null,
                "actual_minutes",state.equals("COMPLETED")?actual:null,"check_in_reason",clean(feedback.reason()),"version",number(row,"version")+1);
        if(extended) update.put("learning_feedback",evidence.toString());
        repo.update(STUDY_SESSIONS,user,id,update);
        if(credit>0) updateLearning(user,id);
        if(credit<planned) events.record(user,switch(outcome){
            case "missed" -> "MISSED_SESSION";
            case "partial" -> "PARTIAL_SESSION";
            default -> "SESSION_CANCELLED";
        },null,id,str(row,"title"),values("plannedMinutes",planned),values("actualMinutes",actual,"outcome",outcome));
        else if(!current.activity().isBlank() && snapshot.sessions().stream().anyMatch(x->x.blockedBy().contains(current.title())))
            events.record(user,"SESSION_RESCHEDULED",null,id,current.title(),"Unconfirmed","Prerequisite progress confirmed");
    }

    private void updateLearning(long user, long sessionId) {
        var ids=repo.jdbc().queryForList("""
                SELECT m.id FROM study_sessions s
                JOIN roadmap_milestones m ON m.id=s.milestone_id AND m.user_id=s.user_id
                JOIN career_roadmaps r ON r.id=m.roadmap_id AND r.user_id=m.user_id
                WHERE s.user_id=? AND s.id=? AND s.origin='ADVISOR' AND s.category='CAREER'
                AND r.origin='ADVISOR' AND m.status IN ('CURRENT','UPCOMING') AND m.archived_at IS NULL
                FOR UPDATE
                """,Long.class,user,sessionId);
        if(ids.isEmpty()) return;
        var snapshot=queries.snapshot(user,zone(user));
        var milestone=snapshot.milestones().stream().filter(m->m.id().equals(ids.get(0).toString())).findFirst().orElseThrow();
        if(!milestone.prerequisites().stream().allMatch(id->snapshot.milestones().stream()
                .anyMatch(m->id.equals(m.id()) && "Completed".equals(m.status())))) return;
        var completed=snapshot.sessions().stream().filter(s->s.complete() && milestone.id().equals(s.milestoneId())
                && "advisor".equals(s.source()) && "Career".equals(s.category()) && s.actualMinutes()!=null).toList();
        int minutes=completed.stream().mapToInt(Session::actualMinutes).sum();
        boolean achieved=milestone.effort()>0 && minutes>=milestone.effort() && milestone.lessons().stream().allMatch(lesson->
                completed.stream().filter(s->!s.activity().isEmpty()?s.activity().equals(lesson.path("activityId").asText()):lesson.path("title").asText().equals(s.title()))
                        .mapToInt(Session::actualMinutes).sum()>=lesson.path("minutes").asInt());
        if(achieved) {
            repo.update(ROADMAP_MILESTONES,user,ids.get(0),values("status","COMPLETED","completed_at",now()));
            events.record(user,"MILESTONE_COMPLETED",null,null,milestone.title(),milestone.status(),milestone.id());
        } else if(minutes>0) repo.update(ROADMAP_MILESTONES,user,ids.get(0),values("status","CURRENT"));
    }

    private Snapshot saveSubject(long user, Long id, Subject data, boolean signal) {
        guard(user, true);
        LearningGraph.validate(data);
        var before=before(SUBJECTS,user,id,ACTIVE);
        var prior=signal && id!=null ? queries.snapshot(user,zone(user)).subjects().stream()
                .filter(s->s.id().equals(id.toString())).findFirst().orElseThrow() : null;
        var requirement=data.requirement();
        if(requirement!=null) {
            require(requirement.preparedDays()<=requirement.days() && (requirement.earliest()==null || !requirement.earliest().isAfter(requirement.target())),
                    "Review required study days and dates");
            if(!repo.hasColumn("subjects","study_requirement"))
                throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Apply the Stage 3.1 SQL update in Workbench");
        }
        if (id != null) {
            var current = repo.owned(SUBJECTS, user, id, ACTIVE);
            if (!Objects.equals(data.updatedAt(), instantText(current, "updated_at"))) {
                throw new ResponseStatusException(CONFLICT, "This subject changed. Reload the workspace before saving");
            }
        }
        long subject = store(SUBJECTS, user, id, ACTIVE, values("title", data.title().strip(), "code", clean(data.code()),
                "semester", blank(data.semester()) ? null : Integer.valueOf(data.semester()), "priority", choice(data.priority(), PRIORITIES, "priority"),
                "faculty", clean(data.faculty()), "description", clean(data.description()), "color", clean(data.color()),
                "subject_type", choice(defaultTo(data.type(), "Other"), SUBJECT_TYPES, "subject type"), "updated_at", now()));
        if(requirement!=null) {
            var next=json.valueToTree(requirement);
            repo.update(SUBJECTS,user,subject,values("study_requirement",next.toString()));

        }
        var units = repo.list(SYLLABUS_UNITS, user, "AND subject_id = ?", subject);
        var unitIds = new HashSet<Long>();
        long position = maxPosition(units);
        for (var unit : data.units()) {
            var key = existingId(unit.id());
            if (key != null) {
                require(unitIds.add(key), "A syllabus unit was repeated");
                repo.owned(SYLLABUS_UNITS, user, key, ACTIVE + " AND subject_id = " + subject);
                repo.update(SYLLABUS_UNITS, user, key, values("title", unit.title().strip(), "position", ++position));
            } else {
                key = repo.insert(SYLLABUS_UNITS, user, values("subject_id", subject, "position", ++position, "title", unit.title().strip()));
                unitIds.add(key);
            }
            saveTopics(user, key, unit.topics());
        }
        archiveOmitted(SYLLABUS_UNITS, user, units, unitIds);
        if(signal && ((requirement!=null && !requirement.equals(readRequirement(str(before,"study_requirement"))))
                || (prior==null ? !data.units().isEmpty() : !prior.units().equals(data.units()) || !prior.priority().equals(data.priority()))))
            events.record(user,"SUBJECT_REQUIREMENTS",null,null,data.title(),before.get("study_requirement"),Long.toString(subject));
        return queries.snapshot(user, zone(user));
    }

    private StudyRequirement readRequirement(String raw) {
        if(raw.isBlank()) return null;
        try { return json.readValue(raw,StudyRequirement.class); }
        catch(com.fasterxml.jackson.core.JsonProcessingException invalid) { throw new IllegalStateException("Invalid subject requirements",invalid); }
    }

    private void saveTopics(long user, long unit, List<Topic> topics) {
        var existing = repo.list(SYLLABUS_TOPICS, user, "AND unit_id = ?", unit);
        long position = maxPosition(existing);
        var keep = new HashSet<Long>();
        for (var topic : topics) {
            var id = existingId(topic.id());
            if (id == null) {
                id = repo.insert(SYLLABUS_TOPICS, user, values("unit_id", unit, "position", ++position,
                        "title", topic.title().strip(), "completed_at", topic.complete() ? now() : null));
                keep.add(id);
            } else {
                require(keep.add(id), "A topic was repeated");
                var before = repo.owned(SYLLABUS_TOPICS, user, id, ACTIVE + " AND unit_id = " + unit);
                repo.update(SYLLABUS_TOPICS, user, id, values("title", topic.title().strip(), "position", ++position,
                        "completed_at", completion(topic.complete(), before)));
            }
            if(topic.details()!=null) {
                if(!repo.hasColumn("syllabus_topics","learning_details"))
                    throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Apply database/stage_4_3.sql in Workbench.");
                repo.update(SYLLABUS_TOPICS,user,id,values("learning_details",json.valueToTree(topic.details()).toString()));
            }
        }
        archiveOmitted(SYLLABUS_TOPICS, user, existing, keep);

    }

    @Transactional
    Snapshot task(long user, Long id, Task data) {
        guard(user, true);
        var zone = zone(user);
        var before = before(TASKS, user, id, ACTIVE);
        var day = parseDate(data.date());
        require(blank(data.time()) || day != null, "A due time requires a due date");
        var deadline = blank(data.time()) ? null : utc(day, minutes(day.atTime(LocalTime.parse(data.time()))), zone);
        var priority = choice(data.priority(), PRIORITIES, "priority");
        var status = mapped(TASK_STATUSES, data.status(), "task status");
        var idSaved = store(TASKS, user, id, ACTIVE, values("title", data.title().strip(), "description", clean(data.description()),
                "subject_id", link(SUBJECTS, user, data.subjectId()), "milestone_id", link(ROADMAP_MILESTONES, user, data.milestoneId()),
                "category", choice(defaultTo(data.category(), "Assignment"), TASK_TYPES, "task category"),
                "priority", priority, "status", status, "estimated_minutes", data.effort(),
                "due_date", deadline == null ? day : null, "due_at", deadline, "completed_at", completion("COMPLETED".equals(status), before)));
        String oldDeadline = deadlineText(date(before, "due_date"), stamp(before, "due_at"));
        String newDeadline = deadlineText(deadline == null ? day : null, deadline);
        if (id != null && !oldDeadline.equals(newDeadline)) {
            events.record(user, "DEADLINE_CHANGED", id, null, data.title(), oldDeadline, newDeadline);
        }
        if(id==null && "Assignment".equalsIgnoreCase(defaultTo(data.category(),"Assignment"))
                && !"HIGH".equals(priority) && repo.hasColumn("scheduling_issues","analyzed_at"))
            events.record(user,"NEW_ASSIGNMENT",idSaved,null,data.title(),null,newDeadline);
        if ("HIGH".equals(priority) && !"HIGH".equals(str(before, "priority")) && Set.of("TODO", "IN_PROGRESS").contains(status)) {
            events.record(user, "URGENT_TASK", idSaved, null, data.title(), null, newDeadline);
        }
        return queries.snapshot(user, zone);
    }

    @Transactional
    Snapshot session(long user, Long id, Session data) {
        return saveSession(user,id,data,false);
    }

    void plannedSession(long user, Long id, Session data) {
        saveSession(user,id,data,true);
    }

    private Snapshot saveSession(long user, Long id, Session data, boolean approvedProposal) {
        guard(user, true);
        var student = profiles.planningContext(user);
        var zone = ZoneId.of(student.timezone());
        var before = before(STUDY_SESSIONS, user, id, "");
        var status = mapped(SESSION_STATUSES, defaultTo(data.status(), data.complete() ? "Completed" : "Scheduled"), "session status");
        require(data.start() < data.end(), "End time must be after the start");
        var start = utc(data.date(), data.start(), zone);
        var end = utc(data.date(), data.end(), zone);
        require(start.isBefore(end), "End time must be after the start");
        if(!approvedProposal && id!=null && before.get("planning_source")!=null) {
            require(!Set.of("COMPLETED","MISSED","CANCELLED").contains(str(before,"status")),"Confirmed learning history cannot be edited.");
            require(!"COMPLETED".equals(status) && !"IN_PROGRESS".equals(status) || queries.snapshot(user,zone).sessions().stream()
                    .anyMatch(x->x.id().equals(id.toString()) && x.blockedBy().isEmpty()),"Complete the required learning first.");
        }
        boolean moved = !start.equals(stamp(before, "starts_at")) || !end.equals(stamp(before, "ends_at"));
        if (!Set.of("MISSED", "CANCELLED").contains(status) && (moved || Set.of("MISSED", "CANCELLED").contains(str(before, "status")))) {
            var availability = student.availability();
            if (availability != null) {
                require(availability.days().containsKey(data.date().getDayOfWeek()), "This day is unavailable in your study preferences");
                var windows = availability.windows() == null ? null : availability.windows().get(data.date().getDayOfWeek());
                if (windows != null && !windows.isEmpty() && !data.overrideWindow()
                        && windows.stream().noneMatch(window -> data.start() >= window.start() && data.end() <= window.end())) {
                    throw new ResponseStatusException(CONFLICT, "Confirm that you want to schedule outside your preferred window");
                }
            }
            Integer overlapping = repo.jdbc().queryForObject("""
                    SELECT COUNT(*) FROM study_sessions
                    WHERE user_id = ? AND id <> ? AND status NOT IN ('CANCELLED','MISSED') AND starts_at < ? AND ends_at > ?
                    """, Integer.class, user, id == null ? 0 : id, end, start);
            if (overlapping != null && overlapping > 0) throw new ResponseStatusException(CONFLICT, "This study session overlaps another session");
            if(!approvedProposal && start.isAfter(now())) validateManualCapacity(user,id,data,zone,availability,start,end);
        }
        require(data.actualMinutes() == null || "COMPLETED".equals(status), "Actual duration can only be recorded for a completed session");
        long plan = repo.list(DAILY_STUDY_PLANS, user, "AND plan_date = ?", data.date()).stream()
                .findFirst().map(row -> number(row, "id"))
                .orElseGet(() -> repo.insert(DAILY_STUDY_PLANS, user, values("plan_date", data.date(), "time_zone", zone.getId())));
        long saved = store(STUDY_SESSIONS, user, id, "", values("plan_id", plan, "title", data.title().strip(),
                "starts_at", start, "ends_at", end, "category", choice(data.category(), SESSION_TYPES, "session category"),
                "priority", choice(defaultTo(data.priority(), "Normal"), PRIORITIES, "priority"), "status", status,
                "notes", clean(data.notes()), "task_id", link(TASKS, user, data.taskId()), "subject_id", link(SUBJECTS, user, data.subjectId()),
                "milestone_id", link(ROADMAP_MILESTONES, user, data.milestoneId()),
                "completed_at", completion("COMPLETED".equals(status), before), "actual_minutes", data.actualMinutes()));
        if (approvedProposal && id == null) {
            repo.jdbc().update("UPDATE study_sessions SET origin='ADVISOR' WHERE user_id=? AND id=?",user,saved);
            if(data.planningSource()!=null && repo.hasColumn("study_sessions","planning_source"))
                repo.update(STUDY_SESSIONS,user,saved,values("planning_source",data.planningSource()));
        }
        if(!approvedProposal && id!=null && before.get("planning_source")!=null
                && (!Objects.equals(str(before,"task_id"),defaultTo(data.taskId(),""))
                    || !Objects.equals(str(before,"subject_id"),defaultTo(data.subjectId(),""))
                    || !Objects.equals(str(before,"milestone_id"),defaultTo(data.milestoneId(),""))
                    || !str(before,"category").equalsIgnoreCase(data.category())))
            repo.update(STUDY_SESSIONS,user,id,values("planning_source",null));
        if (!approvedProposal && "COMPLETED".equals(status)) updateLearning(user,saved);
        if (!approvedProposal && id != null && moved) {
            events.record(user, "SESSION_RESCHEDULED", null, saved, data.title(),
                    values("start", instantText(before, "starts_at"), "end", instantText(before, "ends_at")),
                    values("start", start.toInstant(ZoneOffset.UTC).toString(), "end", end.toInstant(ZoneOffset.UTC).toString()));
        }
        if (!status.equals(str(before, "status")) && Set.of("MISSED", "CANCELLED").contains(status)) {
            events.record(user, "MISSED".equals(status) ? "MISSED_SESSION" : "SESSION_CANCELLED", null, saved,
                    data.title(), str(before, "status"), status);
        }
        return queries.snapshot(user, zone);
    }

    private void validateManualCapacity(long user,Long id,Session data,ZoneId zone,
            com.agyadvisor.account.ProfileData.Availability availability,LocalDateTime start,LocalDateTime end) {
        var dayStart=utc(data.date(),0,zone);
        var dayEnd=utc(data.date(),1440,zone);
        if(availability!=null && !"Break".equals(data.category())) {
            var minutes=repo.jdbc().queryForObject("""
                    SELECT COALESCE(SUM(TIMESTAMPDIFF(MINUTE,GREATEST(starts_at,?),LEAST(ends_at,?))),0)
                    FROM study_sessions WHERE user_id=? AND id<>? AND starts_at<? AND ends_at>?
                    AND status NOT IN ('MISSED','CANCELLED') AND category<>'BREAK'
                    """,Integer.class,dayStart,dayEnd,user,id==null?0:id,dayEnd,dayStart);
            if(minutes!=null && minutes+data.end()-data.start()>availability.days().getOrDefault(data.date().getDayOfWeek(),0))
                throw new ResponseStatusException(CONFLICT,"This change exceeds your study time for the day");
        }
        var conflicts=repo.jdbc().queryForObject("""
                SELECT EXISTS (SELECT 1 FROM calendar_events WHERE user_id=? AND archived_at IS NULL
                    AND category<>'DEADLINE' AND (COALESCE(description,'')<>'Subject study restriction' OR subject_id=?)
                    AND starts_at<? AND COALESCE(ends_at,?)>? AND (ends_at IS NOT NULL OR starts_at>=?))
                OR EXISTS (SELECT 1 FROM examinations WHERE user_id=? AND archived_at IS NULL
                    AND (exam_date=? OR starts_at<? AND COALESCE(ends_at,?)>? AND (ends_at IS NOT NULL OR starts_at>=?)))
                """,Boolean.class,user,link(SUBJECTS,user,data.subjectId()),end,dayEnd,start,dayStart,user,data.date(),end,dayEnd,start,dayStart);
        if(Boolean.TRUE.equals(conflicts)) throw new ResponseStatusException(CONFLICT,"This study time overlaps a calendar commitment");
    }

    @Transactional
    Snapshot event(long user, String key, Event data) {
        return saveEvent(user,key,data,true);
    }

    private Snapshot saveEvent(long user,String key,Event data,boolean signal) {
        guard(user, true);
        boolean exam = "Exam".equals(data.category());
        var zone = zone(user);
        var table = exam ? EXAMINATIONS : CALENDAR_EVENTS;
        var id = key == null ? null : eventId(key, exam);
        require(data.end() == null || data.start() != null, "An end time requires a start time");
        require(!data.endsNextDay() || data.end() != null, "An overnight event requires an end time");
        var start = data.start() == null ? null : utc(data.date(), data.start(), zone);
        var end = data.end() == null ? null : utc(data.endsNextDay() ? data.date().plusDays(1) : data.date(), data.end(), zone);
        require(end == null || end.isAfter(start), "The event must end after it starts");
        var columns = values("title", data.title().strip(), "subject_id", link(SUBJECTS, user, data.subjectId()),
                exam ? "exam_date" : "event_date", start == null ? data.date() : null, "starts_at", start, "ends_at", end);
        if (!exam) {
            columns.put("category", choice(data.category(), Set.of("DEADLINE", "OTHER"), "event category"));
            columns.put("description", clean(data.description()));
        }
        var previous=before(table,user,id,ACTIVE);
        long saved=store(table, user, id, ACTIVE, columns);
        if(signal && (exam || start!=null) && (id==null || !Objects.equals(start,stamp(previous,"starts_at"))
                || !Objects.equals(end,stamp(previous,"ends_at")) || !Objects.equals(data.date(),date(previous,exam?"exam_date":"event_date")))
                && repo.hasColumn("scheduling_issues","analyzed_at"))
            events.record(user,"COMMITMENT_ADDED",null,null,data.title(),instantText(previous,"starts_at"),(exam?"exam-":"event-")+saved);
        return queries.snapshot(user, zone);
    }

    @Transactional
    Snapshot milestone(long user, Long id, Milestone data) {
        guard(user, true);
        var before = before(ROADMAP_MILESTONES, user, id, ACTIVE);
        var status = choice(data.status(), MILESTONE_STATUSES, "milestone status");
        var columns = values("title", data.title().strip(), "learning_objective", clean(data.objective()),
                "status", status, "estimated_minutes", data.effort(), "due_date", data.date(),
                "completed_at", completion("COMPLETED".equals(status), before));
        if (id == null) {
            long roadmap = manualRoadmap(user);
            columns.put("roadmap_id", roadmap);
            columns.put("position", maxPosition(repo.list(ROADMAP_MILESTONES, user, "AND roadmap_id = ?", roadmap)) + 1);
        }
        if("COMPLETED".equals(status) && id!=null) {
            var current=queries.snapshot(user,zone(user));
            var complete=current.milestones().stream().filter(m->m.status().equals("Completed")).map(Milestone::id).toList();
            require(current.milestones().stream().filter(m->m.id().equals(id.toString())).allMatch(m->complete.containsAll(m.prerequisites())),
                    "Complete the prerequisite milestones first");
        }
        long milestone = store(ROADMAP_MILESTONES, user, id, ACTIVE, columns);
        if("COMPLETED".equals(status) && !"COMPLETED".equals(str(before,"status")) && repo.hasColumn("scheduling_issues","analyzed_at"))
            events.record(user,"MILESTONE_COMPLETED",null,null,data.title(),str(before,"status"),Long.toString(milestone));
        var skillIds = new LinkedHashSet<Long>();
        for (String skill : data.skills() == null ? List.<String>of() : data.skills()) {
            var name = skill.strip();
            var skillId = repo.list(STUDENT_SKILLS, user, "AND name = ?", name).stream().findFirst()
                    .map(row -> number(row, "id")).orElseGet(() -> repo.insert(STUDENT_SKILLS, user, values("name", name)));
            skillIds.add(skillId);
        }
        var linked = repo.jdbc().queryForList("SELECT skill_id FROM milestone_skills WHERE user_id = ? AND milestone_id = ?",
                Long.class, user, milestone);
        for (var skill : linked) {
            if (!skillIds.contains(skill)) repo.jdbc().update("DELETE FROM milestone_skills WHERE user_id = ? AND milestone_id = ? AND skill_id = ?", user, milestone, skill);
        }
        for (long skill : skillIds) {
            if (!linked.contains(skill)) repo.jdbc().update("INSERT INTO milestone_skills (user_id, milestone_id, skill_id) VALUES (?, ?, ?)", user, milestone, skill);
        }
        return queries.snapshot(user, zone(user));
    }

    private long manualRoadmap(long user) {
        var title = "Manual milestones";
        var goal = repo.list(CAREER_GOALS, user, "AND title = ?", title).stream().findFirst()
                .map(row -> number(row, "id")).orElseGet(() -> repo.insert(CAREER_GOALS, user, values("title", title)));
        return repo.list(CAREER_ROADMAPS, user, "AND goal_id = ? AND origin = 'MANUAL' " + ACTIVE + " ORDER BY id LIMIT 1", goal)
                .stream().findFirst().map(row -> number(row, "id"))
                .orElseGet(() -> repo.insert(CAREER_ROADMAPS, user, values("title", title, "goal_id", goal)));
    }

    @Transactional
    Snapshot remove(long user, String collection, String key) {
        guard(user, true);
        var table = switch (collection) {
            case "subjects" -> SUBJECTS;
            case "tasks" -> TASKS;
            case "sessions" -> STUDY_SESSIONS;
            case "milestones" -> ROADMAP_MILESTONES;
            case "events" -> key.startsWith("exam-") ? EXAMINATIONS : CALENDAR_EVENTS;
            default -> throw new ResponseStatusException(NOT_FOUND, "Workspace collection was not found");
        };
        long id = "events".equals(collection) ? eventId(key, table == EXAMINATIONS) : id(key);
        var before = repo.owned(table, user, id, table == STUDY_SESSIONS ? "" : ACTIVE);
        if (table == STUDY_SESSIONS) {
            if (!"CANCELLED".equals(str(before, "status"))) {
                repo.update(table, user, id, values("status", "CANCELLED", "completed_at", null, "actual_minutes", null));
                events.record(user, "SESSION_CANCELLED", null, id, str(before, "title"), str(before, "status"), "CANCELLED");
            }
        } else {
            repo.update(table, user, id, values("archived_at", now()));
        }
        return queries.snapshot(user, zone(user));
    }

    @Transactional
    Snapshot checkIssues(long user) {
        guard(user, true);
        var zone = zone(user);
        var now = ZonedDateTime.now(zone);
        queries.tasks(user, zone).stream().filter(task -> overdue(task, now)).forEach(task ->
                events.overdue(user, id(task.id()), task.title(), (task.date() + " " + task.time()).strip()));
        return queries.snapshot(user, zone);
    }

    @Transactional
    Snapshot acknowledge(long user, long id) {
        guard(user, true);
        var issue = repo.owned(SCHEDULING_ISSUES, user, id, "");
        if (issue.get("resolved_at") == null) repo.update(SCHEDULING_ISSUES, user, id, values("resolved_at", now()));
        return queries.snapshot(user, zone(user));
    }

    @Transactional
    Snapshot skillTarget(long user, SkillTarget input) {
        guard(user, true);
        var student = profiles.planningContext(user);
        var skill = student.skills() == null ? null : student.skills().items().stream()
                .filter(item -> item.name().equalsIgnoreCase(input.name().strip())).findFirst().orElse(null);
        if (skill == null) throw new ResponseStatusException(NOT_FOUND, "Record this skill in your profile first");
        var current = repo.list(STUDENT_SKILLS, user, "AND name = ?", skill.name()).stream().findFirst();
        if (current.isPresent()) {
            repo.update(STUDENT_SKILLS, user, number(current.get(), "id"), values("target_proficiency", clean(input.target())));
        } else if (!blank(input.target())) {
            repo.insert(STUDENT_SKILLS, user, values("name", skill.name(), "target_proficiency", input.target()));
        }
        return queries.snapshot(user, ZoneId.of(student.timezone()));
    }

    private void guard(long user, boolean lock) {
        var rows = repo.jdbc().queryForList("SELECT onboarded FROM users WHERE id = ?" + (lock ? " FOR UPDATE" : ""), Boolean.class, user);
        if (rows.isEmpty() || !Boolean.TRUE.equals(rows.get(0))) throw new ResponseStatusException(FORBIDDEN, "Complete onboarding before opening your workspace");
        if (lock && !repo.schemaReady()) throw new ResponseStatusException(SERVICE_UNAVAILABLE,
                "Workspace editing requires the Stage 1.3.4 MySQL Workbench update");
    }

    private ZoneId zone(long user) { return ZoneId.of(profiles.planningContext(user).timezone()); }
    private Long link(Table table, long user, String key) {
        if (blank(key)) return null;
        long id = id(key);
        repo.owned(table, user, id, "");
        return id;
    }
    private Map<String, Object> before(Table table, long user, Long id, String condition) {
        return id == null ? Map.of() : repo.owned(table, user, id, condition);
    }
    private long store(Table table, long user, Long id, String condition, Map<String, Object> columns) {
        if (id == null) return repo.insert(table, user, columns);
        repo.owned(table, user, id, condition);
        repo.update(table, user, id, columns);
        return id;
    }
    private void archiveOmitted(Table table, long user, List<Map<String, Object>> existing, Set<Long> retained) {
        existing.stream().filter(row -> row.get("archived_at") == null && !retained.contains(number(row, "id")))
                .forEach(row -> repo.update(table, user, number(row, "id"), values("archived_at", now())));
    }
    private static long maxPosition(List<Map<String, Object>> rows) {
        return rows.stream().mapToLong(row -> number(row, "position")).max().orElse(0);
    }
    private static long eventId(String key, boolean exam) {
        String prefix = exam ? "exam-" : "event-";
        if (!key.startsWith(prefix)) throw new ResponseStatusException(CONFLICT, "Keep the event type when editing an existing event");
        return id(key.substring(prefix.length()));
    }
    private static Long existingId(String key) {
        if (blank(key)) return null;
        if (key.matches("[0-9]+")) return id(key);
        try { UUID.fromString(key); return null; }
        catch (IllegalArgumentException error) { throw new ResponseStatusException(BAD_REQUEST, "Invalid syllabus identifier"); }
    }
    private static long id(String key) {
        try {
            long id = Long.parseLong(key);
            if (id > 0) return id;
        } catch (NumberFormatException ignored) { }
        throw new ResponseStatusException(NOT_FOUND, "Workspace record was not found");
    }
    private static LocalDate parseDate(String value) {
        if (blank(value)) return null;
        try { return LocalDate.parse(value); }
        catch (DateTimeParseException error) { throw new ResponseStatusException(BAD_REQUEST, "Enter a valid date"); }
    }
    private static String deadlineText(LocalDate day, LocalDateTime utc) {
        return utc != null ? utc.toInstant(ZoneOffset.UTC).toString() : day != null ? day.toString() : "Unset";
    }
    private static String mapped(Map<String, String> options, String value, String label) {
        String result = options.get(value);
        require(result != null, "Choose a valid " + label);
        return result;
    }
    private static String choice(String value, Set<String> options, String label) {
        String code = value.strip().toUpperCase(Locale.ROOT).replace(' ', '_');
        require(options.contains(code), "Choose a valid " + label);
        return code;
    }
    private static String defaultTo(String value, String fallback) { return blank(value) ? fallback : value; }
    private static String clean(String value) { return blank(value) ? null : value.strip(); }
    private static LocalDateTime now() { return LocalDateTime.now(ZoneOffset.UTC); }
    private static LocalDateTime completion(boolean complete, Map<String, Object> before) {
        var previous = stamp(before, "completed_at");
        return complete ? previous == null ? now() : previous : null;
    }
    private static void require(boolean valid, String message) {
        if (!valid) throw new ResponseStatusException(BAD_REQUEST, message);
    }
    static Map<String, Object> values(Object... entries) {
        var values = new LinkedHashMap<String, Object>();
        for (int i = 0; i < entries.length; i += 2) values.put((String) entries[i], entries[i + 1]);
        return values;
    }
}
