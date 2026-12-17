package com.agyadvisor.planning;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import static com.agyadvisor.planning.WorkspaceRepository.Table.SCHEDULING_ISSUES;
import static com.agyadvisor.planning.WorkspaceService.values;

@Profile("!ui")
@Component
public class WorkspaceEvents {
    private final WorkspaceRepository repo;
    private final ObjectMapper json;

    WorkspaceEvents(WorkspaceRepository repo, ObjectMapper json) {
        this.repo = repo;
        this.json = json;
    }

    public void profileChanged(long user, String section, JsonNode before, JsonNode after) {
        if (before == null || before.equals(after)) return;
        if ("GOALS".equals(section) && (!before.path("priorities").equals(after.path("priorities")) || !before.path("focus").equals(after.path("focus")))) {
            record(user,"ACADEMIC_PRIORITIES_CHANGED",null,null,"Academic priorities updated",before,after);
        }
        if (("CAREER".equals(section) || "AVAILABILITY".equals(section)) && repo.schemaReady()) {
            record(user, "CAREER".equals(section) ? "CAREER_CHANGED" : "AVAILABILITY_CHANGED", null, null,
                    "CAREER".equals(section) ? "Career preferences updated" : "Study availability updated", before, after);
        }
    }

    void record(long user, String kind, Long task, Long session, String title, Object before, Object after) {
        repo.insert(SCHEDULING_ISSUES, user, values("kind", kind, "task_id", task, "session_id", session,
                "details", json.valueToTree(values("title", title, "before", before, "after", after)).toString()));

    }

    void overdue(long user, long task, String title, String deadline) {
        String key="overdue:"+task+":"+deadline;
        if(!repo.list(SCHEDULING_ISSUES,user,"AND dedupe_key=?",key).isEmpty()) return;
        repo.jdbc().update("""
                INSERT INTO scheduling_issues (user_id, task_id, kind, dedupe_key, details)
                VALUES (?, ?, 'OVERDUE_TASK', ?, ?)
                ON DUPLICATE KEY UPDATE id = id
                """, user, task, key,
                json.valueToTree(values("title", title, "after", deadline)).toString());

    }
}
