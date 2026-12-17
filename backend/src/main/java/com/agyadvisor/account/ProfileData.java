package com.agyadvisor.account;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.DayOfWeek;
import java.time.ZoneId;
import java.util.*;

public final class ProfileData {
    private ProfileData() {}

    public record Academic(@NotBlank @Size(max = 160) String university,
                    @NotBlank @Size(max = 160) String college, @NotBlank @Size(max = 100) String degree,
                    @NotBlank @Size(max = 100) String branch, @NotNull @Min(1) @Max(8) Integer year,
                    @NotNull @Min(1) @Max(16) Integer semester,
                    @Min(2000) @Max(2100) Integer graduationYear, @Size(max = 100) String regulation) {
        @JsonIgnore
        @AssertTrue(message = "The semester and year must fit the selected programme")
        public boolean isProgrammeProgressValid() {
            if (degree == null || year == null || semester == null) return true;
            int years = switch (degree.strip().toLowerCase(Locale.ROOT)) {
                case "b.tech", "b.e.", "b.s. (4 years)" -> 4;
                case "mba", "m.tech", "mca" -> 2;
                default -> 0;
            };
            return years == 0 || (year <= years && (semester == 2 * year - 1 || semester == 2 * year));
        }
    }

    public record Career(@NotEmpty @Size(max = 15) List<@NotBlank @Size(max = 100) String> interests,
                  @NotBlank @Size(max = 100) String primary, @Size(max = 100) String role,
                  @Size(max = 300) String goal, @Size(max = 100) String timeline,
                  @Size(max = 100) String preparation) {
        @JsonIgnore
        @AssertTrue(message = "Choose a primary goal from your interests")
        public boolean isPrimarySelected() {
            if (interests == null || !interests.contains(primary)) return false;
            if ("Not decided yet".equals(primary)) {
                return interests.size() == 1 && (role == null || role.isBlank()) && (goal == null || goal.isBlank());
            }
            return !interests.contains("Not decided yet");
        }
    }

    enum Proficiency { BEGINNER, INTERMEDIATE, ADVANCED }
    enum SkillStatus { EXISTING, LEARNING, COMPLETED }
    public record Skill(@NotBlank @Size(max = 80) String name, @NotBlank @Size(max = 60) String category,
                 @NotNull Proficiency proficiency, @NotNull SkillStatus status) {}
    public record Skills(@NotNull @Size(max = 40) List<@NotNull @Valid Skill> items,
                  @NotNull @Size(max = 300) String languages,
                  @NotNull @Size(max = 60) String experience,
                  @NotNull @Size(max = 600) String improvements, Boolean startingFromScratch) {
        @JsonIgnore
        @AssertTrue(message = "Remove existing skills before choosing to start from scratch")
        public boolean isStartingPointConsistent() {
            return !Boolean.TRUE.equals(startingFromScratch) || items == null || items.isEmpty();
        }
        @JsonIgnore
        @AssertTrue(message = "Each skill must have a unique name")
        public boolean isUnique() {
            return items == null || items.stream().filter(Objects::nonNull).map(Skill::name)
                    .filter(Objects::nonNull).map(name -> name.strip().toLowerCase(Locale.ROOT)).distinct().count() == items.size();
        }
    }

    enum StudyTime { MORNING, AFTERNOON, EVENING, FLEXIBLE }
    public record StudyWindow(@NotNull @Min(0) @Max(1439) Integer start, @NotNull @Min(1) @Max(1440) Integer end) {}
    public record Availability(@NotEmpty Map<DayOfWeek, @NotNull @Min(15) @Max(720) Integer> days,
                        @NotNull StudyTime preferredTime, @NotNull @Min(15) @Max(180) Integer sessionMinutes,
                        @NotNull @Min(0) @Max(100) Integer academicShare,
                        @Min(0) @Max(60) Integer breakMinutes,
                        @Min(0) @Max(720) Integer careerMinutes,
                        @Size(max = 7) Map<DayOfWeek, @NotNull @Size(max = 6) List<@NotNull @Valid StudyWindow>> windows) {
        @JsonIgnore
        @AssertTrue(message = "A session must fit within each available day")
        public boolean isSessionFeasible() {
            return days == null || sessionMinutes == null
                    || days.values().stream().filter(Objects::nonNull).allMatch(minutes -> minutes >= sessionMinutes);
        }
        @JsonIgnore
        @AssertTrue(message = "Use non-overlapping time windows on available days and leave room for your study duration and a full session")
        public boolean isWindowsFeasible() {
            if (windows == null || days == null || sessionMinutes == null) return true;
            for (var entry : windows.entrySet()) {
                var minutes = days.get(entry.getKey());
                var ranges = entry.getValue();
                if (minutes == null || ranges == null) return false;
                if (ranges.isEmpty()) continue;
                if (ranges.stream().anyMatch(range -> range == null || range.start() == null || range.end() == null)) return false;
                int previousEnd = -1, total = 0, longest = 0;
                for (var range : ranges.stream().sorted(Comparator.comparingInt(StudyWindow::start)).toList()) {
                    if (range.start() < previousEnd || range.end() <= range.start()) return false;
                    int duration = range.end() - range.start();
                    total += duration;
                    longest = Math.max(longest, duration);
                    previousEnd = range.end();
                }
                if (total < minutes || longest < sessionMinutes) return false;
            }
            return true;
        }
        @JsonIgnore
        @AssertTrue(message = "Choose a break shorter than your preferred study session")
        public boolean isBreakFeasible() { return breakMinutes == null || sessionMinutes == null || breakMinutes < sessionMinutes; }
    }

    public enum Priority { ACADEMIC_PERFORMANCE, PLACEMENT, SKILL_DEVELOPMENT, COMPETITIVE_EXAMS, HIGHER_EDUCATION, PROJECTS, BALANCED }
    public enum Focus { ACADEMIC, CAREER, BALANCED }
    public record Goals(@Size(max = 600) String shortTerm, @Size(max = 600) String longTerm,
                 @Size(max = 100) String timeline, @Size(max = 300) String learning,
                 @Size(max = 600) String requirements, @Size(max = 7) Set<@NotNull Priority> priorities, Focus focus) {
        @JsonIgnore
        @AssertTrue(message = "Select a priority or add a short-term or long-term goal")
        public boolean isGoalSpecified() {
            return (priorities != null && !priorities.isEmpty()) || (shortTerm != null && !shortTerm.isBlank())
                    || (longTerm != null && !longTerm.isBlank());
        }
    }

    enum Theme { LIGHT, DARK, SYSTEM }
    record Settings(@NotNull Theme theme, @NotBlank @Size(max = 80) String timezone) {
        @JsonIgnore
        @AssertTrue(message = "Choose a valid IANA timezone")
        public boolean isTimezoneValid() { return timezone != null && ZoneId.getAvailableZoneIds().contains(timezone); }
    }

    enum Section {
        ACADEMIC(Academic.class), CAREER(Career.class), SKILLS(Skills.class),
        AVAILABILITY(Availability.class), GOALS(Goals.class), SETTINGS(Settings.class);

        final Class<?> dataType;
        Section(Class<?> dataType) { this.dataType = dataType; }
    }

    record Profile(Academic academic, Career career, Skills skills, Availability availability, Goals goals,
                   Settings settings, int step, boolean onboarded) {}
}
