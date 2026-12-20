package com.agyadvisor;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@EnabledIfEnvironmentVariable(named = "RUN_WORKSPACE_MYSQL", matches = "true")
@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@Transactional
class WorkspaceMySqlTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean JdbcTemplate db;
    @Autowired EntityManager entities;

    @Test
    void readsOnlyTheAuthenticatedWorkspaceWithExistingSchema() throws Exception {
        call(null, "GET", "", null, 401);
        var first = register();
        call(first.cookie(), "GET", "", null, 403);
        onboard(first);
        var second = register();
        onboard(second);
        db.update("INSERT INTO subjects (user_id, title) SELECT id, 'Database foundations' FROM users WHERE username = ?", first.username());
        assertEquals("Database foundations", call(first.cookie(), "GET", "", null, 200).path("subjects").path(0).path("title").asText());
        assertTrue(call(second.cookie(), "GET", "", null, 200).path("subjects").isEmpty());
        var context = call(first.cookie(), "GET", "/context", null, 200);
        assertEquals(1, context.path("version").asInt());
        assertFalse(context.path("student").has("email"));
        assertEquals(1, context.path("subjects").size());
        assertTrue(context.path("generatedAt").isTextual());
        assertTrue(context.path("revision").asText().matches("[0-9a-f]{64}"));
        assertEquals(context.path("revision"), call(first.cookie(), "GET", "/context", null, 200).path("revision"));
        assertNotEquals(context.path("studentId"), call(second.cookie(), "GET", "/context", null, 200).path("studentId"));
        if (!schemaReady()) call(first.cookie(), "POST", "/subjects", SUBJECT, 503);
    }

    @Test
    void persistsWorkspaceChangesWithOwnerAndScheduleValidation() throws Exception {
        assumeTrue(schemaReady(), "The Stage 1.3.4 schema must be applied manually");
        var first = register();
        onboard(first);
        var second = register();
        onboard(second);
        var saved = call(first.cookie(), "POST", "/subjects", SUBJECT, 200);
        String subject = saved.path("subjects").path(0).path("id").asText();
        assertEquals(100, saved.path("summary").path("syllabusPercentage").asInt());
        call(second.cookie(), "PUT", "/subjects/" + subject, SUBJECT, 404);
        var editable = (com.fasterxml.jackson.databind.node.ObjectNode) saved.path("subjects").path(0).deepCopy();
        editable.put("title", "Database systems");
        assertEquals("Database systems", call(first.cookie(), "PUT", "/subjects/" + subject, editable.toString(), 200)
                .path("subjects").path(0).path("title").asText());
        call(first.cookie(), "PUT", "/subjects/" + subject, editable.toString(), 409);
        var revision = call(first.cookie(), "GET", "/context", null, 200).path("revision");
        String taskJson = """
                {"title":"Join exercise","subjectId":"%s","priority":"High","status":"To do","category":"Assignment","date":"2031-01-07","effort":40}
                """.formatted(subject);
        var task = call(first.cookie(), "POST", "/tasks", taskJson, 200).path("tasks").path(0).path("id").asText();
        var updated = call(first.cookie(), "PUT", "/tasks/" + task, taskJson.replace("2031-01-07", "2031-01-08"), 200);
        assertEquals("DEADLINE_CHANGED", updated.path("issues").path(0).path("kind").asText());
        assertNotEquals(revision, call(first.cookie(), "GET", "/context", null, 200).path("revision"));
        call(first.cookie(), "PUT", "/tasks/" + task, taskJson.replace("To do", "Completed"), 200);
        String slot = """
                {"title":"Practice joins","taskId":"%s","date":"2031-01-06","start":600,"end":645,"category":"Assignment","status":"Scheduled"}
                """.formatted(task);
        var session = call(first.cookie(), "POST", "/sessions", slot, 200).path("sessions").path(0).path("id").asText();
        call(second.cookie(), "PUT", "/sessions/" + session, slot, 404);
        call(first.cookie(), "POST", "/sessions", slot, 409);
        call(first.cookie(), "POST", "/sessions", slot.replace("645", "585"), 400);
        call(first.cookie(), "POST", "/sessions", slot.replace("2031-01-06", "2031-01-07"), 400);
        call(first.cookie(), "POST", "/sessions", slot.replace("600", "780").replace("645", "825"), 409);
        var completed = call(first.cookie(), "PUT", "/sessions/" + session,
                slot.replace("\"status\":\"Scheduled\"", "\"status\":\"Completed\",\"actualMinutes\":37"), 200)
                .path("sessions").path(0);
        assertEquals(37, completed.path("actualMinutes").asInt());
        String completionDate = completed.path("completedOn").asText();
        var day = call(first.cookie(), "GET", "/analytics?from=" + completionDate + "&through=" + completionDate, null, 200)
                .path("days").path(0);
        assertEquals(37, day.path("actual").asInt());
        assertEquals(1, day.path("completedTasks").asInt());
        var missed = call(first.cookie(), "PUT", "/sessions/" + session, slot.replace("Scheduled", "Missed"), 200);
        assertEquals("MISSED_SESSION", missed.path("issues").path(0).path("kind").asText());
        var exam = call(first.cookie(), "POST", "/events", """
                {"title":"Database exam","date":"2031-01-10","category":"Exam"}
                """, 200).path("events").path(0).path("id").asText();
        call(second.cookie(), "DELETE", "/events/" + exam, null, 404);
        var done = call(first.cookie(), "POST", "/milestones", """
                {"title":"SQL practice","skills":["SQL"],"effort":45,"date":"2031-01-11","status":"Completed"}
                """, 200);
        assertEquals("SQL", done.path("milestones").path(0).path("skills").path(0).asText());
        assertEquals(100, done.path("summary").path("milestonePercentage").asInt());
        call(second.cookie(), "DELETE", "/milestones/" + done.path("milestones").path(0).path("id").asText(), null, 404);
        call(second.cookie(), "POST", "/issues/" + missed.path("issues").path(0).path("id").asText() + "/acknowledge", null, 404);
        call(second.cookie(), "DELETE", "/tasks/" + task, null, 404);
        assertEquals(task, call(first.cookie(), "DELETE", "/subjects/" + subject, null, 200).path("tasks").path(0).path("id").asText());
    }

    @org.springframework.test.context.bean.override.mockito.MockitoBean(name="planningExecutor")
    java.util.concurrent.ExecutorService executor;

    @Test
    @EnabledIfEnvironmentVariable(named="RUN_AI_INTEGRATION", matches="true")
    void generatesVerifiesAndAppliesThroughPython() throws Exception {
        // Execute on the rollback-only test transaction; production dispatches on its bounded executor.
        org.mockito.Mockito.doAnswer(call -> { ((Runnable)call.getArgument(0)).run(); return null; })
                .when(executor).execute(org.mockito.ArgumentMatchers.any());
        var first=register();
        onboard(first);
        var other=register();
        onboard(other);
        profile(first.cookie(),"/career","""
                {"interests":["Software Development"],"primary":"Software Development","role":"Developer"}
                """);
        var day=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).plusDays(1)
                .with(java.time.temporal.TemporalAdjusters.nextOrSame(java.time.DayOfWeek.MONDAY));
        call(first.cookie(),"POST","/tasks","""
                {"title":"Integration assignment","priority":"High","status":"To do","category":"Assignment","date":"%s","effort":40}
                """.formatted(day),200);
        var input=json.createObjectNode().put("key",UUID.randomUUID().toString()).put("kind","STUDY_PLAN")
                .put("startDate",day.toString()).put("endDate",day.toString());
        long id=call(first.cookie(),"POST","/ai",input.toString(),200).get("id").asLong();
        assertEquals(id,call(first.cookie(),"POST","/ai",input.toString(),200).get("id").asLong());
        var entry=call(first.cookie(),"GET","/ai?kind=STUDY_PLAN",null,200).get(0);
        assertEquals("PENDING",entry.path("decision").asText(),entry.toString());
        assertTrue(call(other.cookie(),"GET","/ai?kind=STUDY_PLAN",null,200).isEmpty());
        call(other.cookie(),"POST","/ai/"+id+"/approve",null,404);
        // The solver can now place a short final remainder immediately after the first block.
        var blocks=entry.path("result").path("proposal").path("changes");
        var proposed=blocks.get(blocks.size()-1).get("session");
        var start=java.time.OffsetDateTime.parse(proposed.get("startsAt").asText());
        var timing=json.createObjectNode().put("sessionId",proposed.get("id").asText());
        timing.put("startsAt",start.minusDays(2).toString());
        call(first.cookie(),"PUT","/ai/"+id+"/session",timing.toString(),409);
        timing.put("startsAt",start.plusMinutes(15).toString());
        call(first.cookie(),"PUT","/ai/"+id+"/session",timing.toString(),204);
        call(first.cookie(),"POST","/ai/"+id+"/approve",null,204);
        call(first.cookie(),"POST","/ai/"+id+"/approve",null,409);
        assertFalse(call(first.cookie(),"GET","",null,200).get("sessions").isEmpty());
        int scheduled=0;
        for(var change:entry.path("result").path("proposal").path("changes")) scheduled+=change.get("session").get("plannedMinutes").asInt();
        assertTrue(scheduled>0 && scheduled<=40);
        assertEquals(scheduled,call(first.cookie(),"GET","/analytics?from="+day+"&through="+day,null,200)
                .get("days").get(0).get("planned").asInt());
        var before=call(first.cookie(),"GET","",null,200);
        var missed=(com.fasterxml.jackson.databind.node.ObjectNode)before.get("sessions").get(0).deepCopy();
        missed.put("status","Missed");
        var changed=call(first.cookie(),"PUT","/sessions/"+missed.get("id").asText(),missed.toString(),200);
        var signals=input.putArray("eventIds");
        for(var issue:changed.path("issues")) if(issue.path("resolvedAt").asText("").isBlank()) signals.add(issue.get("id").asText());
        input.put("kind","REPLAN").put("key",UUID.randomUUID().toString());
        long replan=call(first.cookie(),"POST","/ai",input.toString(),200).get("id").asLong();
        var revised=call(first.cookie(),"GET","/ai?kind=REPLAN",null,200).get(0);
        assertEquals("PENDING",revised.path("decision").asText(),revised.toString());
        input.put("key",UUID.randomUUID().toString());
        assertEquals(replan,call(first.cookie(),"POST","/ai",input.toString(),200).get("id").asLong());
        call(first.cookie(),"POST","/ai/"+replan+"/approve",null,204);
        assertTrue(call(first.cookie(),"GET","",null,200).path("sessions").findValuesAsText("status").contains("Missed"));
        input.remove("eventIds");
        input.put("kind","ADVICE").put("key",UUID.randomUUID().toString()).put("question","Which assignment should I prioritize?");
        call(first.cookie(),"POST","/ai",input.toString(),200);
        assertTrue(call(first.cookie(),"GET","/ai?kind=ADVICE",null,200).get(0).path("result").path("advisor").path("answer").asText().contains("Integration assignment"));
        input.put("kind","CAREER_ROADMAP").put("key",UUID.randomUUID().toString());
        long roadmap=call(first.cookie(),"POST","/ai",input.toString(),200).get("id").asLong();
        assertEquals("PENDING",call(first.cookie(),"GET","/ai?kind=CAREER_ROADMAP",null,200).get(0).path("decision").asText());
        profile(first.cookie(),"/availability","""
                {"days":{"MONDAY":120},"preferredTime":"MORNING","sessionMinutes":30,"academicShare":60,"windows":{"MONDAY":[{"start":540,"end":720}]}}
                """);
        call(first.cookie(),"POST","/ai/"+roadmap+"/approve",null,409);
        input.put("key",UUID.randomUUID().toString());
        roadmap=call(first.cookie(),"POST","/ai",input.toString(),200).get("id").asLong();
        call(first.cookie(),"POST","/ai/"+roadmap+"/approve",null,204);
        var milestones=call(first.cookie(),"GET","",null,200).get("milestones");
        assertEquals(2,milestones.size());
        assertEquals(milestones.get(0).get("id"),milestones.get(1).get("prerequisites").get(0));
        db.update("INSERT INTO planning_requests(user_id,kind,instructions,status,updated_at) SELECT id,'ADVICE','{}','RUNNING',CURRENT_TIMESTAMP - INTERVAL 1 HOUR FROM users WHERE username=?",first.username());
        assertEquals("FAILED",call(first.cookie(),"GET","/ai?kind=ADVICE",null,200).get(0).get("status").asText());
        profile(other.cookie(),"/career","""
                {"interests":["Software Development"],"primary":"Software Development","role":"Developer"}
                """);
        input.put("key",UUID.randomUUID().toString());
        long interrupted=call(other.cookie(),"POST","/ai",input.toString(),200).get("id").asLong();
        var wroteMilestones = new java.util.concurrent.atomic.AtomicBoolean();
        org.mockito.Mockito.doAnswer(invocation -> {
            wroteMilestones.set(true);
            throw new org.springframework.dao.DataIntegrityViolationException("Injected edge write failure");
        }).when(db).update(org.mockito.ArgumentMatchers.startsWith("INSERT INTO milestone_prerequisites("),
                org.mockito.ArgumentMatchers.anyLong(),org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(),org.mockito.ArgumentMatchers.anyLong());
        call(other.cookie(),"POST","/ai/"+interrupted+"/approve",null,500);
        assertTrue(wroteMilestones.get());
        // The participating application transaction must mark the shared test transaction rollback-only.
        assertTrue(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive());
        var holder=(org.springframework.orm.jpa.EntityManagerHolder)org.springframework.transaction.support.TransactionSynchronizationManager.getResource(entities.getEntityManagerFactory());
        assertNotNull(holder);
        assertTrue(holder.getEntityManager().getTransaction().getRollbackOnly());
        org.springframework.test.context.transaction.TestTransaction.end();
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM plan_proposals WHERE request_id=?",Integer.class,interrupted));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM users WHERE username=?",Integer.class,other.username()));
    }

    @Test
    @EnabledIfEnvironmentVariable(named="RUN_AI_OUTAGE",matches="true")
    void unavailablePythonLeavesTheWorkspaceEditable() throws Exception {
        org.mockito.Mockito.doAnswer(call -> { ((Runnable)call.getArgument(0)).run(); return null; })
                .when(executor).execute(org.mockito.ArgumentMatchers.any());
        var student=register();
        onboard(student);
        var input=json.createObjectNode().put("kind","ADVICE").put("key",UUID.randomUUID().toString()).put("question","Review my schedule");
        call(student.cookie(),"POST","/ai",input.toString(),200);
        var job=call(student.cookie(),"GET","/ai?kind=ADVICE",null,200).get(0);
        assertEquals("FAILED",job.get("status").asText());
        assertTrue(job.get("error").asText().contains("unavailable"));
        assertEquals(1,call(student.cookie(),"POST","/subjects",SUBJECT,200).get("subjects").size());
    }

    @Test
    void recordsChangedAcademicPrioritiesAfterTheWorkbenchUpdate() throws Exception {
        assumeTrue(Boolean.TRUE.equals(db.queryForObject("""
                SELECT LOCATE('ACADEMIC_PRIORITIES_CHANGED',COLUMN_TYPE)>0 FROM information_schema.columns
                WHERE table_schema=DATABASE() AND table_name='scheduling_issues' AND column_name='kind'
                """,Boolean.class)));
        var student=register();
        onboard(student);
        profile(student.cookie(),"/goals","""
                {"priorities":["PLACEMENT","SKILL_DEVELOPMENT"],"focus":"CAREER"}
                """);
        var issues=call(student.cookie(),"GET","/context",null,200).get("openIssues");
        assertEquals("ACADEMIC_PRIORITIES_CHANGED",issues.get(0).get("kind").asText());
    }

@Test
    @EnabledIfEnvironmentVariable(named="RUN_AI_INTEGRATION",matches="true")
    void initializesJourneyAndRecordsPartialCheckIn() throws Exception {
        assumeTrue(Boolean.TRUE.equals(db.queryForObject("""
                SELECT COUNT(*)=1 FROM information_schema.columns
                WHERE table_schema=DATABASE() AND table_name='subjects' AND column_name='study_requirement'
                """,Boolean.class)),"Apply Stage 3.1 in Workbench");
        org.mockito.Mockito.doAnswer(call -> { ((Runnable)call.getArgument(0)).run(); return null; })
                .when(executor).execute(org.mockito.ArgumentMatchers.any());
        var student=register();
        onboard(student);
        var other=register();
        onboard(other);
        profile(student.cookie(),"/career","""
                {"interests":["Software Development"],"primary":"Software Development","role":"Software Developer"}
                """);
        var today=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata"));
        var body="""
                {"key":"%s","subjects":[
                  {"subject":{"title":"Integration algorithms","priority":"High","units":[],
                    "requirement":{"days":1,"minutes":30,"target":"%s"}}},
                  {"subject":{"title":"Integration databases","priority":"Normal","units":[],
                    "requirement":{"days":1,"minutes":30,"target":"%s"}}}]}
                """.formatted(UUID.randomUUID(),today.plusDays(28),today.plusDays(28));
        long request=call(student.cookie(),"POST","/journey",body,200).path("ticket").path("id").asLong();
        assertTrue(request>0);
        var journey=call(student.cookie(),"GET","/ai?kind=JOURNEY",null,200).get(0);
        assertEquals("PENDING",journey.path("decision").asText(),journey.toString());
        assertEquals(0,journey.path("result").path("execution").path("llmCalls").asInt(-1));
        if(Boolean.TRUE.equals(db.queryForObject("""
                SELECT COUNT(*)=1 FROM information_schema.tables WHERE table_schema=DATABASE()
                AND table_name='planning_notification_reads'
                """,Boolean.class))) {
            var updates=call(student.cookie(),"GET","/notifications",null,200);
            var notice=updates.get(0).get("key").asText();
            assertFalse(updates.get(0).get("read").asBoolean());
            assertTrue(call(other.cookie(),"GET","/notifications",null,200).isEmpty());
            call(other.cookie(),"POST","/notifications/"+notice+"/read",null,404);
            call(student.cookie(),"POST","/notifications/"+notice+"/read",null,204);
            assertTrue(call(student.cookie(),"GET","/notifications",null,200).get(0).get("read").asBoolean());
        }
        assertTrue(call(other.cookie(),"GET","/ai?kind=JOURNEY",null,200).isEmpty());
        call(other.cookie(),"POST","/ai/"+request+"/approve",null,404);
        call(student.cookie(),"POST","/ai/"+request+"/approve",null,204);
        var snapshot=call(student.cookie(),"GET","",null,200);
        assertEquals(2,snapshot.path("subjects").size());
        assertTrue(snapshot.path("sessions").findValuesAsText("category").contains("Career"));
        assertFalse(snapshot.path("milestones").isEmpty());
        var session=snapshot.path("sessions").get(0).path("id").asText();
        db.update("UPDATE study_sessions SET starts_at=UTC_TIMESTAMP()-INTERVAL 2 HOUR, ends_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR WHERE id=?",session);
        var feedback="{\"outcome\":\"partial\",\"minutes\":30}";
        call(other.cookie(),"POST","/journey/check-in/"+session,feedback,404);
        call(student.cookie(),"POST","/journey/check-in/"+session,feedback,200);
        call(student.cookie(),"POST","/journey/check-in/"+session,feedback,200);
        assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM scheduling_issues WHERE session_id=? AND kind='PARTIAL_SESSION'",Integer.class,session));
        assertEquals(30,db.queryForObject("SELECT actual_minutes FROM study_sessions WHERE id=?",Integer.class,session));
    }

    private static final String SUBJECT = """
            {"title":"Databases","code":"DB-101","semester":"2","priority":"Normal","type":"Theory",
             "units":[{"title":"Queries","topics":[{"title":"Joins","complete":true}]}]}
            """;

    private record Client(String username, Cookie cookie) {}

    private Client register() throws Exception {
        String name = "stage4_" + UUID.randomUUID().toString().substring(0, 8);
        var result = mvc.perform(request(HttpMethod.POST, "/api/auth/register").with(csrf()).contentType("application/json").content("""
                {"name":"Workspace test","username":"%s","email":"%s@example.test","phone":"+919876543210",
                 "password":"Verification123!","confirmPassword":"Verification123!"}
                """.formatted(name, name))).andExpect(status().isCreated()).andReturn();
        return new Client(name, result.getResponse().getCookie("agy_session"));
    }

    private void onboard(Client client) throws Exception {
        var cookie = client.cookie();
        profile(cookie, "/academic", """
                {"university":"Verification University","college":"Verification College","degree":"B.Tech","branch":"Computing","year":1,"semester":2}
                """);
        profile(cookie, "/career", """
                {"interests":["Not decided yet"],"primary":"Not decided yet"}
                """);
        profile(cookie, "/skills", """
                {"items":[],"languages":"","experience":"","improvements":"","startingFromScratch":true}
                """);
        profile(cookie, "/availability", """
                {"days":{"MONDAY":90},"preferredTime":"MORNING","sessionMinutes":30,"academicShare":60,"windows":{"MONDAY":[{"start":540,"end":720}]}}
                """);
        profile(cookie, "/goals", """
                {"priorities":["ACADEMIC_PERFORMANCE"],"focus":"ACADEMIC"}
                """);
        mvc.perform(request(HttpMethod.POST, "/api/me/onboarding/complete").with(csrf()).cookie(cookie)).andExpect(status().isOk());
        entities.flush();
    }

    private void profile(Cookie cookie, String path, String body) throws Exception {
        mvc.perform(request(HttpMethod.PUT, "/api/me" + path).with(csrf()).cookie(cookie)
                .contentType("application/json").content(body)).andExpect(status().isOk());
    }

    private boolean schemaReady() {
        return Integer.valueOf(1).equals(db.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = 'scheduling_issues' AND column_name = 'dedupe_key'
                """, Integer.class));
    }

    private JsonNode call(Cookie cookie, String method, String path, String body, int expected) throws Exception {
        var builder = request(HttpMethod.valueOf(method), "/api/workspace" + path).with(csrf());
        if (cookie != null) builder.cookie(cookie);
        if (body != null) builder.contentType("application/json").content(body);
        return json.readTree(mvc.perform(builder).andExpect(status().is(expected)).andReturn().getResponse().getContentAsByteArray());
    }
}
