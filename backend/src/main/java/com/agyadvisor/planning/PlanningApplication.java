package com.agyadvisor.planning;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import java.time.*;
import java.util.*;
import static org.springframework.http.HttpStatus.CONFLICT;
import static com.agyadvisor.planning.WorkspaceRepository.Table.*;

@Service
@Profile("!ui")
class PlanningApplication {
    private final WorkspaceRepository repo;
    private final JdbcTemplate db;
    private final WorkspaceService workspace;
    PlanningApplication(WorkspaceRepository repo, WorkspaceService workspace) {
        this.repo=repo; this.db=repo.jdbc(); this.workspace=workspace;
    }

    void apply(long user, WorkspaceData.PlanningContext context, JsonNode proposal) {
        switch(proposal.path("type").asText()) {
            case "roadmap" -> roadmap(user,context,proposal);
            case "study_plan" -> sessions(user,context,proposal,Map.of());
            case "journey","replan" -> {
                var ids=proposal.path("milestones").isEmpty()?Map.<String,Long>of():roadmap(user,context,proposal);
                sessions(user,context,proposal,ids);
                retireMilestones(user,proposal);
            }
            default -> throw conflict("Unknown proposal type");
        }
    }
    static String careerDirection(com.agyadvisor.account.ProfileData.Career career) {
        if (career == null) return "";
        if (career.role() != null && !career.role().isBlank()) return career.role().strip();
        if (career.goal() != null && !career.goal().isBlank()) return career.goal().strip();
        return career.primary();
    }

    private Map<String,Long> roadmap(long user, WorkspaceData.PlanningContext context, JsonNode proposal) {
        var career=context.student().career();
        if(career==null || career.primary().equals("Not decided yet")) throw conflict("Choose a career goal first");
        String goal=career.primary();
        String direction=careerDirection(career);
        var goals=repo.list(CAREER_GOALS,user,"AND title=? AND archived_at IS NULL",goal);
        long goalId=goals.isEmpty()?repo.insert(CAREER_GOALS,user,Map.of("title",goal)):((Number)goals.get(0).get("id")).longValue();
        long roadmap=repo.insert(CAREER_ROADMAPS,user,Map.of("goal_id",goalId,"origin","ADVISOR","title",direction));
        var ids=new HashMap<String,Long>();
        int position=0;
        for(var m:proposal.path("milestones")) {
            var key=m.path("id").asText();
            if(ids.containsKey(key) || context.milestones().stream().anyMatch(old->old.id().equals(key))) throw conflict("Duplicate milestone identifier");
            long id=repo.insert(ROADMAP_MILESTONES,user,Map.of("roadmap_id",roadmap,"position",++position,
                    "title",m.required("title").asText(),"learning_objective",m.required("description").asText(),
                    "estimated_minutes",m.required("estimatedMinutes").asInt(),"due_date",LocalDate.parse(m.required("latestDate").asText()),
                    "completion_criteria",m.required("criteria").toString(),"practice_activities",m.path("lessons").isArray() && !m.path("lessons").isEmpty()?m.path("lessons").toString():m.path("activities").isArray()?m.path("activities").toString():"[]"));
            if(repo.hasColumn("roadmap_milestones","earliest_date"))
                repo.update(ROADMAP_MILESTONES,user,id,Map.of("earliest_date",LocalDate.parse(m.required("earliestDate").asText())));
            ids.put(key,id);
            for(var skill:m.required("skills")) {
                var name=skill.asText();
                var skills=repo.list(STUDENT_SKILLS,user,"AND name=?",name);
                long skillId=skills.isEmpty()?repo.insert(STUDENT_SKILLS,user,Map.of("name",name)):((Number)skills.get(0).get("id")).longValue();
                db.update("INSERT INTO milestone_skills(user_id,milestone_id,skill_id) VALUES(?,?,?)",user,id,skillId);
            }
        }
        for(var m:proposal.path("milestones")) for(var required:m.path("prerequisites")) {
            var key=required.asText();
            Long requiredId=ids.get(key);
            if(requiredId==null) {
                var previous=context.milestones().stream().filter(old->old.id().equals(key)).findFirst()
                        .orElseThrow(()->conflict("Missing milestone prerequisite"));
                if(!previous.status().equals("Completed") && (!proposal.path("type").asText().equals("replan") || !"advisor".equals(previous.origin())))
                    throw conflict("Prerequisite must be completed or retained for the transition");
                if(!repo.hasColumn("study_sessions","planning_source")) {
                    if(previous.status().equals("Completed")) continue;
                    throw conflict("Apply the Stage 4 database update before approving this career transition");
                }
                requiredId=Long.parseLong(key);
            }
            db.update("INSERT INTO milestone_prerequisites(user_id,roadmap_id,milestone_id,prerequisite_id) VALUES(?,?,?,?)",
                    user,roadmap,ids.get(m.get("id").asText()),requiredId);
        }
        return ids;
    }
    private void retireMilestones(long user, JsonNode proposal) {
        for(var milestone:proposal.path("retiredMilestoneIds")) {
            int updated=db.update("""
                    UPDATE roadmap_milestones m JOIN career_roadmaps r ON r.user_id=m.user_id AND r.id=m.roadmap_id
                    SET m.archived_at=UTC_TIMESTAMP(6)
                    WHERE m.user_id=? AND m.id=? AND m.archived_at IS NULL AND m.status<>'COMPLETED' AND r.origin='ADVISOR'
                    AND NOT EXISTS (SELECT 1 FROM study_sessions s WHERE s.user_id=m.user_id AND s.milestone_id=m.id
                        AND (s.status='IN_PROGRESS' OR (s.status='SCHEDULED' AND s.starts_at>UTC_TIMESTAMP(6))))
                    """,user,milestone.asText());
            if(updated!=1) throw conflict("A career requirement is completed, protected or has active sessions");
        }
    }

    private void sessions(long user, WorkspaceData.PlanningContext context, JsonNode proposal, Map<String,Long> newMilestones) {
        var zone=ZoneId.of(context.student().timezone());
        var touched=new HashSet<String>();
        for(var change:proposal.path("changes")) {
            if("ADD".equals(change.path("operation").asText())) continue;
            String id=change.required("sourceSessionId").asText();
            if(!"replan".equals(proposal.path("type").asText()) || !touched.add(id)
                    || db.update("""
                        UPDATE study_sessions SET status='CANCELLED',version=version+1
                        WHERE id=? AND user_id=? AND status='SCHEDULED' AND starts_at>UTC_TIMESTAMP(6)
                        """,id,user)!=1) throw conflict("The source session is protected or has changed");
        }
        var totals=new HashMap<LocalDate,Integer>();
        for(var old:context.sessions()) if(!"Break".equals(old.category()) && !touched.contains(old.id()) && !Set.of("Missed","Cancelled").contains(old.status()))
            totals.merge(old.date(),old.end()-old.start(),Integer::sum);
        for(var change:proposal.path("changes")) {
            if(change.path("operation").asText().equals("CANCEL")) continue;
            var s=change.required("session");
            var start=OffsetDateTime.parse(s.required("startsAt").asText()).atZoneSameInstant(zone);
            var end=OffsetDateTime.parse(s.required("endsAt").asText()).atZoneSameInstant(zone);
            var day=start.toLocalDate();
            int from=start.toLocalTime().toSecondOfDay()/60;
            int until=end.toLocalDate().equals(day)?end.toLocalTime().toSecondOfDay()/60:1440;
            var availability=context.student().availability();
            if(start.toInstant().isBefore(Instant.now()) || until-from!=s.required("plannedMinutes").asInt() || availability==null
                    || totals.merge(day,until-from,Integer::sum)>availability.days().getOrDefault(day.getDayOfWeek(),0))
                throw conflict("Study session exceeds current availability");
            for(var event:context.events()) {
                if("Deadline".equals(event.category()) || event.start()==null && !"Exam".equals(event.category())) continue;
                if("Other".equals(event.category()) && "Subject study restriction".equals(event.description())
                        && !Objects.equals(event.subjectId(),nullable(s,"subjectId"))) continue;
                var begin=event.date().atStartOfDay().plusMinutes(event.start()==null?0:event.start()).atZone(zone);
                var finish=event.end()==null?event.date().plusDays(1).atStartOfDay(zone):
                        event.date().plusDays(event.endsNextDay()?1:0).atStartOfDay().plusMinutes(event.end()).atZone(zone);
                if(start.isBefore(finish) && end.isAfter(begin)) throw conflict("The session overlaps a calendar commitment");
            }
            String task=nullable(s,"taskId"), milestone=nullable(s,"milestoneId");
            if(task!=null && context.tasks().stream().noneMatch(t->t.id().equals(task) && !Set.of("Completed","Cancelled").contains(t.status())
                    && (t.date()==null || t.date().isBlank() || !end.toLocalDateTime().isAfter(t.time()==null || t.time().isBlank()?LocalDate.parse(t.date()).plusDays(1).atStartOfDay():LocalDate.parse(t.date()).atTime(LocalTime.parse(t.time())))))) throw conflict("Task or deadline changed");
            if(milestone!=null && !newMilestones.containsKey(milestone) && context.milestones().stream().noneMatch(m->m.id().equals(milestone) && !Set.of("Blocked","Completed").contains(m.status())
                    && (m.date()==null || !day.isAfter(m.date())))) throw conflict("Milestone or deadline changed");
            String resolvedMilestone=milestone!=null && newMilestones.containsKey(milestone)?newMilestones.get(milestone).toString():milestone;
            String source=nullable(change,"sourceSessionId");
            Long id=source==null?null:Long.valueOf(source);
            String notes=id==null?s.path("objective").asText():context.sessions().stream().filter(old->old.id().equals(source)).findFirst().orElseThrow().notes();
            workspace.plannedSession(user,id,new WorkspaceData.Session(null,s.required("title").asText(),day,from,until,
                    s.required("category").asText(),task,nullable(s,"subjectId"),resolvedMilestone,s.required("priority").asText(),
                    "Scheduled",notes,null,false,false,null,"Advisor",until-from,false, id==null?planningSource(s,resolvedMilestone):null,null,List.of()));
        }
        for(var event:proposal.path("eventIds")) if(db.update("UPDATE scheduling_issues SET resolved_at=UTC_TIMESTAMP(6) WHERE user_id=? AND id=? AND resolved_at IS NULL",user,event.asText())!=1)
            throw conflict("Replanning event changed");
    }
    private static String planningSource(JsonNode session,String milestoneId) {
        var source=session.required("source");
        var kind=source.required("kind").asText();
        var activity=session.path("activityId").asText("");
        return kind+":"+("milestone".equals(kind)?milestoneId:source.required("id").asText())
                +(activity.isBlank()?"":"#"+activity);
    }
    private static String nullable(JsonNode value,String field) {return value.path(field).asText(null);}
    private static ResponseStatusException conflict(String message) {return new ResponseStatusException(CONFLICT,message);}
}
