package com.agyadvisor.planning;

import com.agyadvisor.agent.AdvisorContracts.StudentContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.time.LocalDate;
import java.time.Instant;
import java.time.DayOfWeek;
import java.util.List;
import java.util.Map;

final class WorkspaceData {
    private WorkspaceData() {}

    record Details(@Min(5) @Max(720) int minutes, @Size(max=64) String fingerprint,
                   @Min(1) Integer page, @Size(max=500) String original, @Size(max=120) String regulation,
                   @Size(max=12) List<@NotBlank @Size(max=160) String> subtopics, boolean practice, boolean revision,
                   @Size(max=24) List<@NotBlank @Size(max=40) String> requires,
                   @Size(max=24) List<@NotBlank @Size(max=40) String> recommended) {}
    record Topic(@Size(max = 40) String id, @NotBlank @Size(max = 160) String title, boolean complete, @Valid Details details) {}
    record Unit(@Size(max = 40) String id, @NotBlank @Size(max = 160) String title,
                @NotNull @Size(max = 250) List<@NotNull @Valid Topic> topics) {}
    record StudyRequirement(@Min(1) @Max(90) int days, @Min(15) @Max(720) int minutes,
                            @Min(0) int preparedDays, @Size(max=7) List<@NotNull DayOfWeek> preferredDays,
                            LocalDate earliest, @NotNull LocalDate target, Boolean includesExams) {
        StudyRequirement {
            if(preferredDays==null) preferredDays=List.of();
            if(includesExams==null) includesExams=true;
        }
    }
    record Subject(String id, @NotBlank @Size(max = 160) String title, @Size(max = 24) String code,
                   @Pattern(regexp = "^$|[1-9]|[12][0-9]|30") String semester, @NotBlank String priority,
                   @Size(max = 120) String faculty, @Size(max = 4000) String description,
                   @Pattern(regexp = "^$|#[0-9a-fA-F]{6}") String color, String type,
                   @NotNull @Size(max = 100) List<@NotNull @Valid Unit> units, String updatedAt, @Valid StudyRequirement requirement) {}
    record Task(String id, @NotBlank @Size(max = 160) String title, @Size(max = 4000) String description,
                String subjectId, String milestoneId, String date,
                @Pattern(regexp = "^$|(?:[01][0-9]|2[0-3]):[0-5][0-9]") String time,
                @Min(0) @Max(1440) int effort, @NotBlank String priority, @NotBlank String status,
                String category, String completedOn, String createdAt, String updatedAt) {}
    record Session(String id, @NotBlank @Size(max = 160) String title, @NotNull LocalDate date,
                   @Min(0) @Max(1439) int start, @Min(1) @Max(1440) int end, @NotBlank String category,
                   String taskId, String subjectId, String milestoneId, String priority, String status,
                   @Size(max = 4000) String notes, @Min(0) @Max(1440) Integer actualMinutes,
                   boolean overrideWindow, boolean complete, String completedOn, String source,
                   Integer plannedMinutes, boolean partial, String planningSource,
                   com.fasterxml.jackson.databind.JsonNode feedback, List<String> blockedBy) {
        Session gated(List<String> blockers) {
            return new Session(id,title,date,start,end,category,taskId,subjectId,milestoneId,priority,status,notes,
                    actualMinutes,overrideWindow,complete,completedOn,source,plannedMinutes,partial,planningSource,feedback,blockers);
        }
        int credit() {
            if(!complete || actualMinutes==null) return 0;
            return feedback==null ? actualMinutes : feedback.path("credit").asInt(actualMinutes);
        }
        String activity() {
            if(planningSource==null) return "";
            if(!planningSource.contains("#")) return planningSource.startsWith("topic:") ? planningSource.substring(6) : "";
            return planningSource.substring(planningSource.indexOf('#')+1);
        }
    }
    record Event(String id, @NotBlank @Size(max = 160) String title, @NotNull LocalDate date,
                 @Min(0) @Max(1439) Integer start, @Min(0) @Max(1439) Integer end,
                 boolean endsNextDay, @NotBlank String category, String subjectId,
                 @Size(max = 4000) String description) {}
    record Milestone(String id, @NotBlank @Size(max = 160) String title, @Size(max = 4000) String objective,
                     @Size(max = 40) List<@NotBlank @Size(max = 80) String> skills,
                     @Min(0) @Max(100000) int effort, @NotBlank String status, LocalDate date,
                     List<String> concepts, List<String> practice, String project, List<String> criteria, List<String> prerequisites, LocalDate earliest, String origin, String roadmapGoal, String roadmapDirection, List<com.fasterxml.jackson.databind.JsonNode> lessons) {}
    record Issue(String id, String kind, String taskId, String sessionId, String createdAt, String resolvedAt,
                 Map<String, Object> details) {}
    record SkillTarget(@NotBlank @Size(max = 80) String name, @Pattern(regexp = "^$|BEGINNER|INTERMEDIATE|ADVANCED") String target) {}
    record Snapshot(List<Subject> subjects, List<Task> tasks, List<Session> sessions, List<Event> events,
                    List<Milestone> milestones, List<Issue> issues, Summary summary, Map<String, String> skillTargets) {}
    record Summary(int subjects, int topics, int completedTopics, int completedTasks, int pendingTasks,
                   int overdueTasks, int milestones, int completedMilestones, int syllabusPercentage,
                   int taskPercentage, int milestonePercentage) {}
    record StudyDay(LocalDate date, int planned, int actual, int eligible, int completed,
                    int careerMinutes, int completedTasks) {}
    record Analytics(Summary summary, List<StudyDay> days) {}
    record PlanningContext(int version, String studentId, Instant generatedAt, String revision,
                           StudentContext student, List<Subject> subjects, List<Task> tasks,
                           List<Session> sessions, List<Event> events, List<Milestone> milestones,
                           List<Issue> openIssues, Map<String, String> skillTargets) {}
}
