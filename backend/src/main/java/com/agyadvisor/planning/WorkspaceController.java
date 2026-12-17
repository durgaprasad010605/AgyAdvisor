package com.agyadvisor.planning;

import jakarta.validation.Valid;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;

import static com.agyadvisor.planning.WorkspaceData.*;

@Profile("!ui")
@RestController
@RequestMapping("/api/workspace")
class WorkspaceController {
    private final WorkspaceService service;

    WorkspaceController(WorkspaceService service) { this.service = service; }

    @GetMapping Snapshot get(@AuthenticationPrincipal Jwt jwt) { return service.get(student(jwt)); }

    @GetMapping("/analytics")
    Analytics analytics(@AuthenticationPrincipal Jwt jwt, @RequestParam LocalDate from, @RequestParam LocalDate through) {
        return service.analytics(student(jwt), from, through);
    }

    @GetMapping("/context")
    PlanningContext context(@AuthenticationPrincipal Jwt jwt) { return service.context(student(jwt)); }

    @PostMapping("/subjects")
    Snapshot createSubject(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Subject data) {
        return service.subject(student(jwt), null, data);
    }
    @PutMapping("/subjects/{id}")
    Snapshot updateSubject(@AuthenticationPrincipal Jwt jwt, @PathVariable long id, @Valid @RequestBody Subject data) {
        return service.subject(student(jwt), id, data);
    }

    @PostMapping("/tasks")
    Snapshot createTask(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Task data) {
        return service.task(student(jwt), null, data);
    }
    @PutMapping("/tasks/{id}")
    Snapshot updateTask(@AuthenticationPrincipal Jwt jwt, @PathVariable long id, @Valid @RequestBody Task data) {
        return service.task(student(jwt), id, data);
    }

    @PostMapping("/sessions")
    Snapshot createSession(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Session data) {
        return service.session(student(jwt), null, data);
    }
    @PutMapping("/sessions/{id}")
    Snapshot updateSession(@AuthenticationPrincipal Jwt jwt, @PathVariable long id, @Valid @RequestBody Session data) {
        return service.session(student(jwt), id, data);
    }

    @PostMapping("/events")
    Snapshot createEvent(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Event data) {
        return service.event(student(jwt), null, data);
    }
    @PutMapping("/events/{id}")
    Snapshot updateEvent(@AuthenticationPrincipal Jwt jwt, @PathVariable String id, @Valid @RequestBody Event data) {
        return service.event(student(jwt), id, data);
    }

    @PostMapping("/milestones")
    Snapshot createMilestone(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Milestone data) {
        return service.milestone(student(jwt), null, data);
    }
    @PutMapping("/milestones/{id}")
    Snapshot updateMilestone(@AuthenticationPrincipal Jwt jwt, @PathVariable long id, @Valid @RequestBody Milestone data) {
        return service.milestone(student(jwt), id, data);
    }

    @DeleteMapping("/{collection}/{id}")
    Snapshot remove(@AuthenticationPrincipal Jwt jwt, @PathVariable String collection, @PathVariable String id) {
        return service.remove(student(jwt), collection, id);
    }

    @PostMapping("/issues/check")
    Snapshot check(@AuthenticationPrincipal Jwt jwt) { return service.checkIssues(student(jwt)); }
    @PostMapping("/issues/{id}/acknowledge")
    Snapshot acknowledge(@AuthenticationPrincipal Jwt jwt, @PathVariable long id) { return service.acknowledge(student(jwt), id); }
    @PutMapping("/skill-target")
    Snapshot skillTarget(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody SkillTarget data) {
        return service.skillTarget(student(jwt), data);
    }

    private static long student(Jwt jwt) { return Long.parseLong(jwt.getSubject()); }
}
