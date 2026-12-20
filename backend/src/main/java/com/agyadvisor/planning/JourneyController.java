package com.agyadvisor.planning;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@RestController
@Profile("!ui")
@RequestMapping("/api/workspace/journey")
class JourneyController {
    record SubjectInput(@NotNull @Valid WorkspaceData.Subject subject, LocalDate exam) {}
    record Setup(@NotNull UUID key,@NotEmpty @Size(max=30) List<@NotNull @Valid SubjectInput> subjects) {}
    record Feedback(@NotBlank String outcome, Integer minutes, @Size(max=400) String reason,
                    @Size(max=12) List<@NotBlank @Size(max=160) String> known,
                    @Size(max=160) String difficulty, @Min(1) @Max(99) Integer percent) {}
    record BatchFeedback(@NotEmpty @Size(max=50) List<@NotNull @Positive Long> sessionIds) {}
    record Commitment(@NotBlank @Size(max=160) String title,@NotNull LocalDate startDate,@NotNull LocalDate endDate,
                      @Min(0) @Max(1439) int start,@Min(1) @Max(1440) int end,
                      @Pattern(regexp="^$|[0-9]+") String subjectId) {}
    record Initialization(PlanningJobs.Ticket ticket, String warning) {}
    private final WorkspaceService workspace;
    private final PlanningJobs jobs;

    JourneyController(WorkspaceService workspace, PlanningJobs jobs) {
        this.workspace=workspace;
        this.jobs=jobs;
    }

    @PostMapping
    Initialization setup(@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody Setup data) {
        long user=Long.parseLong(jwt.getSubject());
        workspace.setup(user,data.subjects());
        try {
            return new Initialization(jobs.submitFor(user,new PlanningJobs.Input(data.key(),PlanningClient.Kind.JOURNEY,
                    null,null,null,null,null)),null);
        } catch(ResponseStatusException failure) {
            return new Initialization(null,"Setup saved. " + failure.getReason());
        }
    }

    @PostMapping("/commitment")
    WorkspaceData.Snapshot commitment(@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody Commitment block) {
        return workspace.addCommitments(Long.parseLong(jwt.getSubject()),block);
    }

    @PostMapping("/check-in")
    WorkspaceData.Snapshot checkInBatch(@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody BatchFeedback batch) {
        return workspace.completeBatch(Long.parseLong(jwt.getSubject()),batch.sessionIds());
    }

    @PostMapping("/check-in/{id}")
    WorkspaceData.Snapshot checkIn(@AuthenticationPrincipal Jwt jwt,@PathVariable long id,@Valid @RequestBody Feedback feedback) {
        return workspace.checkIn(Long.parseLong(jwt.getSubject()),id,feedback);
    }
}

