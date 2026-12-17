package com.agyadvisor.planning;

import jakarta.validation.constraints.Pattern;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.*;

@RestController
@Profile("!ui")
@RequestMapping("/api/workspace/notifications")
class PlanningNotifications {
    record Notification(String key, String title, String route, boolean read) {}

    private final WorkspaceService workspace;
    private final WorkspaceRepository repo;
    private final JdbcTemplate db;

    PlanningNotifications(WorkspaceService workspace, WorkspaceRepository repo) {
        this.workspace=workspace;
        this.repo=repo;
        this.db=repo.jdbc();
    }

    @GetMapping
    List<Notification> list(@AuthenticationPrincipal Jwt jwt) {
        long user=Long.parseLong(jwt.getSubject());
        var context=workspace.context(user);
        boolean persistence=repo.hasColumn("planning_notification_reads","notification_key");
        var read=persistence ? new HashSet<>(db.queryForList(
                "SELECT notification_key FROM planning_notification_reads WHERE user_id=?",String.class,user)) : Set.<String>of();
        var now=context.generatedAt().atZone(ZoneId.of(context.student().timezone()));
        var today=now.toLocalDate();
        var result=new ArrayList<Notification>();
        var checkIns=context.sessions().stream().filter(s->!s.complete() && !s.category().equals("Break")
                && Set.of("Scheduled","In progress").contains(s.status())
                && !s.date().atStartOfDay().plusMinutes(s.end()).isAfter(now.toLocalDateTime())).toList();
        if(!checkIns.isEmpty()) {
            var key="check-in:"+today+":"+checkIns.get(checkIns.size()-1).id();
            result.add(new Notification(key,"Study sessions need your check-in","/overview#daily-check-in",read.contains(key)));
        }
        db.query("""
                SELECT p.id,r.kind FROM plan_proposals p JOIN planning_requests r ON p.request_id=r.id AND p.user_id=r.user_id
                WHERE p.user_id=? AND p.status='PENDING' AND
                JSON_UNQUOTE(JSON_EXTRACT(p.recommendations,'$.proposal.contextRevision'))=?
                ORDER BY p.created_at DESC LIMIT 8
                """,rs->{
                    var key="proposal:"+rs.getLong(1);
                    var kind=rs.getString(2);
                    var route=switch(kind) {
                        case "REPLAN" -> "/replanning";
                        case "CAREER_ROADMAP" -> "/career";
                        case "ADVICE" -> "/advisor";
                        default -> "/overview";
                    };
                    result.add(new Notification(key,"A planning proposal is ready to review",route,read.contains(key)));
                },user,context.revision());
        for(var exam:context.events()) {
            if(!exam.category().equals("Exam") || exam.date().isBefore(today) || exam.date().isAfter(today.plusDays(7))) continue;
            var key="exam:"+exam.id()+":"+exam.date();
            result.add(new Notification(key,exam.title()+" · "+exam.date(),"/calendar?date="+exam.date(),read.contains(key)));
        }
        for(var task:context.tasks()) {
            if(task.date().isBlank() || Set.of("Completed","Cancelled").contains(task.status())) continue;
            var date=LocalDate.parse(task.date());
            if(date.isBefore(today) || date.isAfter(today.plusDays(3))) continue;
            var key="task:"+task.id()+":"+task.date();
            result.add(new Notification(key,task.title()+" · due "+task.date(),"/tasks?edit="+task.id(),read.contains(key)));
        }
        return result.stream().sorted(Comparator.comparing(Notification::read)).limit(20).toList();
    }

    @PostMapping("/{key}/read")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    void read(@AuthenticationPrincipal Jwt jwt,@PathVariable @Pattern(regexp="[a-z0-9:_-]{1,100}") String key) {
        if(list(jwt).stream().noneMatch(item->item.key().equals(key)))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND,"Notification unavailable");
        if(!repo.hasColumn("planning_notification_reads","notification_key"))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,"Apply the Stage 4 database update to save read receipts");
        db.update("""
                INSERT INTO planning_notification_reads(user_id,notification_key) VALUES(?,?)
                ON DUPLICATE KEY UPDATE read_at=read_at
                """,Long.parseLong(jwt.getSubject()),key);
    }
}

