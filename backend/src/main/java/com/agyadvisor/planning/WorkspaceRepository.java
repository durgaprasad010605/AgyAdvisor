package com.agyadvisor.planning;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Statement;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static org.springframework.http.HttpStatus.NOT_FOUND;

@Profile("!ui")
@Repository
class WorkspaceRepository {
    enum Table {
        SUBJECTS, SYLLABUS_UNITS, SYLLABUS_TOPICS, TASKS, STUDY_SESSIONS, EXAMINATIONS, CALENDAR_EVENTS,
        ROADMAP_MILESTONES, STUDENT_SKILLS, CAREER_GOALS, CAREER_ROADMAPS, DAILY_STUDY_PLANS, SCHEDULING_ISSUES;

        String sql() { return name().toLowerCase(java.util.Locale.ROOT); }
    }

    private final JdbcTemplate jdbc;

    WorkspaceRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    JdbcTemplate jdbc() { return jdbc; }

    boolean hasColumn(String table, String column) {
        return Integer.valueOf(1).equals(jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
                AND table_name=? AND column_name=?
                """,Integer.class,table,column));
    }
    boolean schemaReady() {
        Integer marker = jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = 'scheduling_issues' AND column_name = 'dedupe_key'
                """, Integer.class);
        return marker != null && marker == 1;
    }

    List<Map<String, Object>> list(Table table, long user, String clause, Object... arguments) {
        return jdbc.queryForList("SELECT * FROM " + table.sql() + " WHERE user_id = ? " + clause,
                Stream.concat(Stream.of(user), Arrays.stream(arguments)).toArray());
    }

    Map<String, Object> owned(Table table, long user, long id, String condition) {
        return list(table, user, "AND id = ? " + condition, id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Workspace record was not found"));
    }

    long insert(Table table, long user, Map<String, Object> values) {
        var columns = String.join(", ", values.keySet());
        var markers = values.keySet().stream().map(key -> "?").collect(Collectors.joining(", "));
        var args = Stream.concat(Stream.of(user), values.values().stream()).toArray();
        var keys = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            var statement = connection.prepareStatement(
                    "INSERT INTO " + table.sql() + " (user_id, " + columns + ") VALUES (?, " + markers + ")",
                    Statement.RETURN_GENERATED_KEYS);
            for (int i = 0; i < args.length; i++) statement.setObject(i + 1, args[i]);
            return statement;
        }, keys);
        return keys.getKey().longValue();
    }

    void update(Table table, long user, long id, Map<String, Object> values) {
        var assignments = values.keySet().stream().map(column -> column + " = ?").collect(Collectors.joining(", "));
        var args = Stream.concat(values.values().stream(), Stream.of(user, id)).toArray();
        jdbc.update("UPDATE " + table.sql() + " SET " + assignments + " WHERE user_id = ? AND id = ?", args);
    }
}
