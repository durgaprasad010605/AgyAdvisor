package com.agyadvisor.planning;

import java.time.*;
import java.util.List;
import java.util.Map;

public final class PlanningContracts {
    private PlanningContracts() {}

    public record AvailabilityWindow(ZonedDateTime start, ZonedDateTime end) {}
    public record WorkItem(String id, Instant deadline, Duration effort, int priority) {}
    public record StudyBlock(String workId, Instant start, Instant end) {}
    public record PlanningInput(Instant asOf, ZoneId timezone, List<WorkItem> work,
                                List<AvailabilityWindow> availability, List<StudyBlock> lockedBlocks,
                                Map<LocalDate, Duration> dailyLimits) {}
    public record Violation(String rule, String detail) {}

    public interface SchedulingEngine {
        List<StudyBlock> plan(PlanningInput input);
    }

    public interface ConstraintVerifier {
        List<Violation> verify(PlanningInput input, List<StudyBlock> proposal);
    }
}
