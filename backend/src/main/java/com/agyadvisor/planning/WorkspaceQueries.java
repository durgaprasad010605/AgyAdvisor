package com.agyadvisor.planning;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Stream;

import static com.agyadvisor.planning.WorkspaceData.*;
import static com.agyadvisor.planning.WorkspaceRepository.Table.*;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

@Profile("!ui")
@Component
class WorkspaceQueries {
    static final String ACTIVE = "AND archived_at IS NULL";
    static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    static final Map<String, String> TASK_STATUSES = Map.of("To do", "TODO", "In progress", "IN_PROGRESS",
            "Completed", "COMPLETED", "Cancelled", "CANCELLED");
    static final Map<String, String> SESSION_STATUSES = Map.of("Scheduled", "SCHEDULED", "In progress", "IN_PROGRESS",
            "Completed", "COMPLETED", "Missed", "MISSED", "Cancelled", "CANCELLED");

    private final WorkspaceRepository repo;
    private final ObjectMapper json;

    WorkspaceQueries(WorkspaceRepository repo, ObjectMapper json) { this.repo = repo; this.json = json; }

    Snapshot snapshot(long user, ZoneId zone) {
        var topics = repo.list(SYLLABUS_TOPICS, user, ACTIVE + " ORDER BY position").stream()
                .collect(java.util.stream.Collectors.groupingBy(row -> number(row, "unit_id")));
        var units = repo.list(SYLLABUS_UNITS, user, ACTIVE + " ORDER BY position").stream()
                .collect(java.util.stream.Collectors.groupingBy(row -> number(row, "subject_id")));
        var subjects = repo.list(SUBJECTS, user, ACTIVE + " ORDER BY title, id").stream().map(row -> new Subject(
                id(row, "id"), str(row, "title"), str(row, "code"), str(row, "semester"), label(row, "priority"),
                str(row, "faculty"), str(row, "description"), str(row, "color"), label(row, "subject_type"),
                units.getOrDefault(number(row, "id"), List.of()).stream().map(unit -> new Unit(
                        id(unit, "id"), str(unit, "title"), topics.getOrDefault(number(unit, "id"), List.of()).stream()
                        .map(topic -> new Topic(id(topic, "id"), str(topic, "title"), topic.get("completed_at") != null,
                                topic.get("learning_details")==null?null:json.convertValue(tree(str(topic,"learning_details")), Details.class))).toList())).toList(),
                instantText(row, "updated_at"), row.get("study_requirement")==null ? null :
                        json.convertValue(tree(str(row, "study_requirement")), StudyRequirement.class))).toList();
        var tasks = tasks(user, zone);
        var partialSessions = new HashSet<>(repo.jdbc().queryForList("""
                SELECT session_id FROM scheduling_issues WHERE user_id=? AND kind='PARTIAL_SESSION'
                """,Long.class,user));
        var sessions = repo.list(STUDY_SESSIONS, user, "ORDER BY starts_at, id").stream()
                .map(row -> session(row, zone, partialSessions.contains(number(row,"id")))).toList();
        var events = Stream.concat(repo.list(EXAMINATIONS, user, ACTIVE + " ORDER BY id").stream().map(row -> event(row, zone, true)),
                repo.list(CALENDAR_EVENTS, user, ACTIVE + " ORDER BY id").stream().map(row -> event(row, zone, false))).toList();
        var milestones = milestones(user);
        sessions = LearningGraph.gate(subjects,milestones,sessions);
        var issues = issues(user, "ORDER BY created_at DESC, id DESC LIMIT 200");
        var skillTargets = new LinkedHashMap<String, String>();
        repo.list(STUDENT_SKILLS, user, ACTIVE + " AND target_proficiency IS NOT NULL")
                .forEach(row -> skillTargets.put(str(row, "name"), str(row, "target_proficiency")));
        return new Snapshot(subjects, tasks, sessions, events, milestones, issues, summary(subjects, tasks, milestones, zone), skillTargets);
    }

    List<Task> tasks(long user, ZoneId zone) {
        return repo.list(TASKS, user, ACTIVE + " ORDER BY id DESC").stream().map(row -> task(row, zone)).toList();
    }

    List<Issue> openIssues(long user) {
        return issues(user, "AND resolved_at IS NULL ORDER BY created_at DESC, id DESC");
    }

    private List<Issue> issues(long user, String filter) {
        return repo.list(SCHEDULING_ISSUES, user, filter).stream()
                .map(row -> new Issue(id(row, "id"), str(row, "kind"), id(row, "task_id"), id(row, "session_id"),
                        instantText(row, "created_at"), instantText(row, "resolved_at"),
                        json.convertValue(tree(str(row, "details")), new TypeReference<Map<String, Object>>() {}))).toList();
    }

    private List<Milestone> milestones(long user) {
        var skills = repo.jdbc().queryForList("""
                SELECT ms.milestone_id, s.name FROM milestone_skills ms
                JOIN student_skills s ON s.user_id = ms.user_id AND s.id = ms.skill_id
                WHERE ms.user_id = ? ORDER BY s.name
                """, user).stream().collect(java.util.stream.Collectors.groupingBy(row -> number(row, "milestone_id"),
                java.util.stream.Collectors.mapping(row -> str(row, "name"), java.util.stream.Collectors.toList())));
        var prerequisites = repo.jdbc().queryForList("SELECT milestone_id, prerequisite_id FROM milestone_prerequisites WHERE user_id = ?", user)
                .stream().collect(java.util.stream.Collectors.groupingBy(row -> number(row, "milestone_id"),
                        java.util.stream.Collectors.mapping(row -> id(row, "prerequisite_id"), java.util.stream.Collectors.toList())));
        return repo.jdbc().queryForList("""
                SELECT m.*,r.origin,r.title AS roadmap_direction,g.title AS roadmap_goal FROM roadmap_milestones m JOIN career_roadmaps r
                  ON r.user_id=m.user_id AND r.id=m.roadmap_id
                JOIN career_goals g ON g.user_id=r.user_id AND g.id=r.goal_id
                WHERE m.user_id=? AND m.archived_at IS NULL ORDER BY m.roadmap_id,m.position,m.id
                """,user).stream().map(row ->
                new Milestone(id(row, "id"), str(row, "title"), str(row, "learning_objective"),
                        skills.getOrDefault(number(row, "id"), List.of()), (int) number(row, "estimated_minutes"),
                        label(row, "status"), date(row, "due_date"), strings(row, "concepts"),
                        strings(row, "practice_activities"), str(row, "project_objective"),
                        strings(row, "completion_criteria"), prerequisites.getOrDefault(number(row, "id"), List.of()), date(row, "earliest_date"),str(row,"origin").toLowerCase(Locale.ROOT), str(row,"roadmap_goal"), str(row,"roadmap_direction"), lessons(row))).toList();
    }

    private Task task(Map<String, Object> row, ZoneId zone) {
        var due = local(row, "due_at", zone);
        return new Task(id(row, "id"), str(row, "title"), str(row, "description"), id(row, "subject_id"),
                id(row, "milestone_id"), due == null ? str(row, "due_date") : due.toLocalDate().toString(),
                due == null ? "" : TIME.format(due), (int) number(row, "estimated_minutes"), label(row, "priority"),
                display(TASK_STATUSES, str(row, "status")), label(row, "category"), localDateText(row, "completed_at", zone),
                instantText(row, "created_at"), instantText(row, "updated_at"));
    }

    private String feedbackStatus(Map<String,Object> row) {
        if(row.get("learning_feedback")!=null && "CANCELLED".equals(str(row,"status"))) {
            var outcome=tree(str(row,"learning_feedback")).path("outcome").asText();
            if(outcome.equals("revision")) return "Needs revision";
            if(outcome.equals("deferred")) return "Deferred";
        }
        return display(SESSION_STATUSES,str(row,"status"));
    }

    private Session session(Map<String, Object> row, ZoneId zone, boolean partialFeedback) {
        var start = local(row, "starts_at", zone);
        var end = local(row, "ends_at", zone);
        return new Session(id(row, "id"), str(row, "title"), start.toLocalDate(), minutes(start),
                start.toLocalDate().equals(end.toLocalDate()) ? minutes(end) : 1440,
                label(row, "category"), id(row, "task_id"), id(row, "subject_id"), id(row, "milestone_id"),
                label(row, "priority"), feedbackStatus(row), str(row, "notes"),
                row.get("actual_minutes") == null ? null : (int) number(row, "actual_minutes"), false,
                row.get("completed_at") != null, localDateText(row, "completed_at", zone),
                str(row, "origin").toLowerCase(Locale.ROOT),
                (int) Duration.between(stamp(row, "starts_at"), stamp(row, "ends_at")).toMinutes(),
                partialFeedback && row.get("actual_minutes")!=null && number(row,"actual_minutes") <
                        Duration.between(stamp(row,"starts_at"),stamp(row,"ends_at")).toMinutes(),
                (String)row.get("planning_source"),
                row.get("learning_feedback")==null?null:tree(str(row,"learning_feedback")),List.of());
    }

    private Event event(Map<String, Object> row, ZoneId zone, boolean exam) {
        var start = local(row, "starts_at", zone);
        var end = local(row, "ends_at", zone);
        return new Event((exam ? "exam-" : "event-") + id(row, "id"), str(row, "title"),
                start == null ? date(row, exam ? "exam_date" : "event_date") : start.toLocalDate(),
                start == null ? null : minutes(start), end == null ? null : minutes(end),
                end != null && !end.toLocalDate().equals(start.toLocalDate()), exam ? "Exam" : label(row, "category"),
                id(row, "subject_id"), str(row, "description"));
    }

    Summary summary(List<Subject> subjects, List<Task> tasks, List<Milestone> milestones, ZoneId zone) {
        var topics = subjects.stream().flatMap(subject -> subject.units().stream()).flatMap(unit -> unit.topics().stream()).toList();
        int doneTopics = (int) topics.stream().filter(Topic::complete).count();
        int doneTasks = (int) tasks.stream().filter(task -> "Completed".equals(task.status())).count();
        int pending = (int) tasks.stream().filter(task -> !"Completed".equals(task.status()) && !"Cancelled".equals(task.status())).count();
        var now = ZonedDateTime.now(zone);
        int overdue = (int) tasks.stream().filter(task -> overdue(task, now)).count();
        int doneMilestones = (int) milestones.stream().filter(item -> "Completed".equals(item.status())).count();
        return new Summary(subjects.size(), topics.size(), doneTopics, doneTasks, pending, overdue, milestones.size(),
                doneMilestones, percent(doneTopics, topics.size()), percent(doneTasks, doneTasks + pending),
                percent(doneMilestones, milestones.size()));
    }

    static boolean overdue(Task task, ZonedDateTime now) {
        if (blank(task.date()) || "Completed".equals(task.status()) || "Cancelled".equals(task.status())) return false;
        var deadline = LocalDate.parse(task.date());
        return blank(task.time()) ? deadline.isBefore(now.toLocalDate())
                : deadline.atTime(LocalTime.parse(task.time())).isBefore(now.toLocalDateTime());
    }

    Analytics analytics(Snapshot snapshot, LocalDate from, LocalDate through) {
        var scheduled = new HashMap<LocalDate, int[]>();
        for (var session : snapshot.sessions()) {
            if ("Cancelled".equals(session.status()) || "Break".equals(session.category())) continue;
            var day = scheduled.computeIfAbsent(session.date(), ignored -> new int[6]);
            day[0] += session.plannedMinutes();
            if ("Career".equals(session.category())) day[4] += session.plannedMinutes();
            day[2]++;
            if("Needs revision".equals(session.status())) day[1]+=session.feedback().path("spent").asInt();
            if (session.complete()) {
                if (!session.partial()) day[3]++;
                if (session.actualMinutes() != null) scheduled.computeIfAbsent(LocalDate.parse(session.completedOn()), ignored -> new int[6])[1] += session.actualMinutes();
            }
        }
        snapshot.tasks().stream().filter(task -> "Completed".equals(task.status()) && task.completedOn() != null)
                .forEach(task -> scheduled.computeIfAbsent(LocalDate.parse(task.completedOn()), ignored -> new int[6])[5]++);
        return new Analytics(snapshot.summary(), from.datesUntil(through.plusDays(1)).map(date -> {
            var totals = scheduled.getOrDefault(date, new int[6]);
            return new StudyDay(date, totals[0], totals[1], totals[2], totals[3], totals[4], totals[5]);
        }).toList());
    }

    static int percent(int part, int total) { return total == 0 ? 0 : Math.round(100f * part / total); }
    static String str(Map<String, Object> row, String key) { return Objects.toString(row.get(key), ""); }
    static String id(Map<String, Object> row, String key) { return str(row, key); }
    static long number(Map<String, Object> row, String key) { return row.get(key) instanceof Number n ? n.longValue() : 0; }
    static boolean blank(String value) { return value == null || value.isBlank(); }
    static LocalDate date(Map<String, Object> row, String key) {
        return row.get(key) == null ? null : LocalDate.parse(str(row, key));
    }
    static LocalDateTime stamp(Map<String, Object> row, String key) {
        Object value = row.get(key);
        if (value == null) return null;
        if (value instanceof Timestamp timestamp) return timestamp.toLocalDateTime();
        if (value instanceof LocalDateTime time) return time;
        return LocalDateTime.parse(str(row, key).replace(' ', 'T'));
    }
    static LocalDateTime local(Map<String, Object> row, String key, ZoneId zone) {
        var time = stamp(row, key);
        return time == null ? null : time.atZone(ZoneOffset.UTC).withZoneSameInstant(zone).toLocalDateTime();
    }
    static String localDateText(Map<String, Object> row, String key, ZoneId zone) {
        var time = local(row, key, zone);
        return time == null ? null : time.toLocalDate().toString();
    }
    static String instantText(Map<String, Object> row, String key) {
        var time = stamp(row, key);
        return time == null ? null : time.toInstant(ZoneOffset.UTC).toString();
    }
    static LocalDateTime utc(LocalDate day, int minute, ZoneId zone) {
        var time = day.atStartOfDay().plusMinutes(minute);
        var offsets = zone.getRules().getValidOffsets(time);
        if (offsets.size() != 1) throw new ResponseStatusException(BAD_REQUEST, "Choose an unambiguous local time outside the clock change");
        return LocalDateTime.ofInstant(time.toInstant(offsets.get(0)), ZoneOffset.UTC);
    }
    static int minutes(LocalDateTime value) { return value.getHour() * 60 + value.getMinute(); }
    static String label(Map<String, Object> row, String key) {
        String value = str(row, key);
        return value.isEmpty() ? value : value.substring(0, 1) + value.substring(1).toLowerCase(Locale.ROOT).replace('_', ' ');
    }
    private static String display(Map<String, String> map, String value) {
        return map.entrySet().stream().filter(entry -> entry.getValue().equals(value)).map(Map.Entry::getKey).findFirst().orElseThrow();
    }
    private List<com.fasterxml.jackson.databind.JsonNode> lessons(Map<String, Object> row) {
        if(row.get("practice_activities")==null) return List.of();
        var result = new java.util.ArrayList<com.fasterxml.jackson.databind.JsonNode>();
        tree(str(row,"practice_activities")).forEach(node -> { if(node.isObject()) result.add(node); });
        return result;
    }
    private List<String> strings(Map<String, Object> row, String key) {
        if(key.equals("practice_activities")) {
            var activities = lessons(row);
            if(!activities.isEmpty()) return activities.stream().map(node -> node.path("title").asText()).toList();
        }
        return row.get(key) == null ? List.of() : json.convertValue(tree(str(row, key)), new TypeReference<List<String>>() {});
    }
    private com.fasterxml.jackson.databind.JsonNode tree(String value) {
        try { return json.readTree(value); } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new IllegalStateException("Invalid workspace JSON", error);
        }
    }
}
