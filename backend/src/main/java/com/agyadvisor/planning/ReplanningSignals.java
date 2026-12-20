package com.agyadvisor.planning;

import org.springframework.context.annotation.Profile;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.*;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import java.util.*;

@Component
@Profile("!ui")
// This is the single scheduling entry point, including PlanningJobs.recoverQueued.
@ConditionalOnProperty(name="app.planning.scheduled-scans", havingValue="true", matchIfMissing=true)
@EnableScheduling
class ReplanningSignals {
    private final PlanningJobs jobs;
    private final WorkspaceRepository repo;
    private final PlanningClient client;
    private final WorkspaceService workspace;

    ReplanningSignals(PlanningJobs jobs, WorkspaceRepository repo, PlanningClient client, WorkspaceService workspace) {
        this.workspace=workspace;
        this.jobs=jobs;
        this.repo=repo;
        this.client=client;
    }

    // A late session is awaiting confirmation. Never infer a missed lesson from inactivity.
    @Scheduled(fixedDelay=30000, initialDelay=1000)
    void reconcile() {
        if(!repo.hasColumn("study_sessions","unconfirmed_at")) return;
        repo.jdbc().update("""
            UPDATE study_sessions SET unconfirmed_at=UTC_TIMESTAMP(6)
            WHERE status IN ('SCHEDULED','IN_PROGRESS') AND category<>'BREAK'
              AND unconfirmed_at IS NULL AND ends_at<=UTC_TIMESTAMP(6) AND created_at>=?
            ORDER BY ends_at LIMIT 500
            """,jobs.scanSince());
    }

    @Scheduled(fixedDelay=60000)
    void extendHorizons() {
        if(!repo.hasColumn("study_sessions","planning_source")) return;
        var candidates=repo.jdbc().queryForList("""
                SELECT DISTINCT p.user_id FROM plan_proposals p JOIN planning_requests r
                  ON r.id=p.request_id AND r.user_id=p.user_id
                WHERE p.applied_at>=? AND r.kind IN ('JOURNEY','STUDY_PLAN','REPLAN')
                AND NOT EXISTS (SELECT 1 FROM study_sessions s WHERE s.user_id=p.user_id AND s.status IN ('SCHEDULED','IN_PROGRESS')
                    AND s.ends_at<=UTC_TIMESTAMP(6) AND s.category<>'BREAK')
                AND NOT EXISTS (SELECT 1 FROM study_sessions s WHERE s.user_id=p.user_id AND s.status='SCHEDULED'
                    AND s.origin='ADVISOR' AND s.starts_at>UTC_TIMESTAMP(6) + INTERVAL 3 DAY)
                AND NOT EXISTS (SELECT 1 FROM planning_requests q WHERE q.user_id=p.user_id AND
                    (q.status IN ('RUNNING','QUEUED') AND q.updated_at>CURRENT_TIMESTAMP - INTERVAL 15 MINUTE
                     OR q.created_at>CURRENT_TIMESTAMP - INTERVAL 1 DAY
                     AND JSON_EXTRACT(IF(JSON_VALID(q.instructions),q.instructions,'{}'),'$.parameters.rolling')=true))
                ORDER BY p.user_id LIMIT 20
                """,Long.class,jobs.scanSince());
        if(candidates.isEmpty() || !client.available()) return;
        for(long user:candidates) {
            try {
                var context=workspace.context(user);
                var pending=repo.jdbc().queryForObject("""
                        SELECT COUNT(*) FROM plan_proposals WHERE user_id=? AND status='PENDING'
                        AND JSON_UNQUOTE(JSON_EXTRACT(recommendations,'$.proposal.contextRevision'))=?
                        """,Integer.class,user,context.revision());
                if(pending!=null && pending>0) continue;
                var today=context.generatedAt().atZone(java.time.ZoneId.of(context.student().timezone())).toLocalDate();
                var key=UUID.nameUUIDFromBytes(("rolling:"+user+":"+today).getBytes(java.nio.charset.StandardCharsets.UTF_8));
                jobs.submitFor(user,new PlanningJobs.Input(key,PlanningClient.Kind.STUDY_PLAN,null,today,
                        today.plusDays(13),null,null),true);
            } catch(ResponseStatusException deferred) {
                // Interactive requests and rolling planning share the same per-student admission rules.
            }
        }
    }

    @Scheduled(fixedDelay=10000)
    void submitChanges() {
        if(!repo.hasColumn("scheduling_issues","analyzed_at")) return;
        var pending=repo.jdbc().query("""
                SELECT i.user_id,i.id FROM scheduling_issues i JOIN users u ON i.user_id=u.id
                WHERE i.created_at>=? AND u.onboarded=1 AND i.analyzed_at IS NULL AND i.resolved_at IS NULL
                AND i.created_at<CURRENT_TIMESTAMP - INTERVAL 5 SECOND
                AND NOT EXISTS (SELECT 1 FROM planning_requests r WHERE r.user_id=i.user_id AND
                    (r.status IN ('QUEUED','RUNNING') AND r.updated_at>CURRENT_TIMESTAMP - INTERVAL 15 MINUTE
                    OR r.kind='REPLAN' AND r.status='FAILED' AND (
                        r.updated_at>CURRENT_TIMESTAMP - INTERVAL 5 MINUTE OR
                        (r.error_code IN ('The AI provider key is missing.',
                            'The configured AI provider model is unavailable.',
                            'The AI provider rejected its configured credentials.',
                            'AI provider denied access. Check the project and model permissions.',
                            'AI provider rejected the structured response schema.',
                            'AI provider reached the output limit before completing the plan.',
                            'AI provider rejected the model or request format.',
                            'AI provider quota exhausted. Check project limits.',
                            'Planning stopped. You can start a new request.')
                         AND JSON_CONTAINS(JSON_EXTRACT(IF(JSON_VALID(r.instructions),r.instructions,'{}'),
                             '$.parameters.eventIds'),JSON_QUOTE(CAST(i.id AS CHAR)))))))

                AND (i.kind IN ('MISSED_SESSION','PARTIAL_SESSION','SESSION_CANCELLED','MILESTONE_COMPLETED','CAREER_CHANGED','SESSION_RESCHEDULED','NEW_ASSIGNMENT','URGENT_TASK','SUBJECT_REQUIREMENTS','COMMITMENT_ADDED','DEADLINE_CHANGED') OR
                    EXISTS (SELECT 1 FROM study_sessions s WHERE s.user_id=i.user_id AND s.status='SCHEDULED'
                        AND s.starts_at>UTC_TIMESTAMP(6)))
                ORDER BY i.created_at,i.id LIMIT 200
                """,(rs,index)->Map.entry(rs.getLong(1),rs.getString(2)),jobs.scanSince());
        if(pending.isEmpty() || !client.available()) return;
        var students=new LinkedHashMap<Long,List<String>>();
        for(var issue:pending) students.computeIfAbsent(issue.getKey(), ignored->new ArrayList<>()).add(issue.getValue());
        for(var student:students.entrySet()) {
            try {
                var locks=workspace.context(student.getKey()).sessions().stream()
                        .filter(s->"manual".equals(s.source()) && "Scheduled".equals(s.status())).map(WorkspaceData.Session::id).toList();
                jobs.submitFor(student.getKey(),new PlanningJobs.Input(UUID.randomUUID(),PlanningClient.Kind.REPLAN,
                        null,null,null,student.getValue().stream().limit(30).toList(),locks));
            } catch(ResponseStatusException failure) {
                // A concurrent workspace change or another running request can defer this batch.
            }
        }
    }
}

