package com.agyadvisor;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.net.*;
import java.net.http.*;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "RUN_MYSQL_WORKFLOW", matches = "true")
class MySqlWorkflowTest {
    private static final String PASSWORD = "AdvisingTest123!";
    private static final String NEW_PASSWORD = "NewAdvising123!";
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void verifiesPersistenceAndStudentIsolationAcrossRestarts() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String name = "workflow_" + suffix;
        boolean live="true".equals(System.getenv("RUN_LIVE_COURSE"));
        boolean testJourney="true".equals(System.getenv("RUN_AI_RESTART"));
        try (var server = start()) {
            var student = new Client(server);
            assertEquals(401, student.call("GET", "/me", null, false).statusCode());
            assertEquals(403, student.call("POST", "/auth/register", registration(name), false).statusCode());
            assertEquals(201, student.call("POST", "/auth/register", registration(name), true).statusCode());
            var db = server.getBean(JdbcTemplate.class);
            var hash = db.queryForObject("SELECT password_hash FROM users WHERE username = ?", String.class, name);
            assertNotEquals(PASSWORD, hash);
            assertTrue(hash.startsWith("{pbkdf2-sha256-v1}"));
            assertTrue(server.getBean(PasswordEncoder.class).matches(PASSWORD, hash));
            assertEquals(409, student.call("POST", "/auth/register", registration(name), true).statusCode());
            assertEquals(409, student.call("POST", "/me/onboarding/complete", null, true).statusCode());
            assertEquals(200, student.call("PUT", "/me/academic", """
                {"university":"Workflow University","college":"Workflow College","degree":"B.Tech","branch":"Computer Science","year":4,"semester":7,"graduationYear":2027}
                """, true).statusCode());
            assertEquals(1, student.get("/me/onboarding").path("step").asInt());
            assertEquals(200, student.call("PUT", "/me/career", live ? """
                {"interests":["Web Development"],"primary":"Web Development","role":"Java Full Stack Developer | React, Spring Boot, MySQL"}
                """ : """
                {"interests":["Backend Developer"],"primary":"Backend Developer"}
                """, true).statusCode());
            assertEquals(200, student.call("PUT", "/me/skills", """
                {"items":[{"name":"Java","category":"Programming","proficiency":"INTERMEDIATE","status":"EXISTING"}],"languages":"Java","experience":"Coursework","improvements":"SQL"}
                """, true).statusCode());
            assertEquals(200, student.call("PUT", "/me/availability", live ? """
                {"days":{"MONDAY":150,"TUESDAY":150,"WEDNESDAY":150,"THURSDAY":150,"FRIDAY":150,"SATURDAY":150},
                "preferredTime":"EVENING","sessionMinutes":45,"academicShare":50}
                """ : """
                {"days":{"MONDAY":90,"WEDNESDAY":45},"preferredTime":"FLEXIBLE","sessionMinutes":30,"academicShare":60}
                """, true).statusCode());
            assertEquals(200, student.call("PUT", "/me/goals", """
                {"shortTerm":"Complete coursework","longTerm":"Become a developer","timeline":"After graduation","learning":"Projects","requirements":""}
                """, true).statusCode());
            assertTrue(student.read(student.call("POST", "/me/onboarding/complete", null, true)).path("onboarded").asBoolean());
            assertEquals(5, db.queryForObject("""
                SELECT COUNT(*) FROM student_profile_sections p JOIN users u ON u.id = p.user_id WHERE u.username = ?
                """, Integer.class, name));
            assertEquals(200, student.call("PUT", "/me", """
                {"name":"Updated Student","email":"%s@example.net","phone":"+919876543210","username":"%s"}
                """.formatted(name, name), true).statusCode());
            assertEquals(200, student.call("PUT", "/me/settings", """
                {"theme":"DARK","timezone":"Asia/Kolkata"}
                """, true).statusCode());
            assertEquals(204, student.call("PUT", "/me/password", """
                {"currentPassword":"%s","password":"%s","confirmPassword":"%s"}
                """.formatted(PASSWORD, NEW_PASSWORD, NEW_PASSWORD), true).statusCode());
            var other = new Client(server);
            assertEquals(201, other.call("POST", "/auth/register", registration("other_" + suffix), true).statusCode());
            assertTrue(other.get("/me/profile?username=" + name).path("academic").isNull());
            assertEquals(401, other.call("POST", "/auth/login", login(name, PASSWORD), true).statusCode());
            var oldSession = student.sessionValue();
            assertEquals(204, student.call("POST", "/auth/logout", null, true).statusCode());
            student.restoreSession(oldSession);
            assertEquals(401, student.call("GET", "/me", null, false).statusCode());
            var returning = new Client(server);
            assertEquals(200, returning.call("POST", "/auth/login", login(name, NEW_PASSWORD), true).statusCode());
            assertEquals("Updated Student", returning.get("/me").path("name").asText());
            if(testJourney) approveJourney(returning,db);
        }

        try (var server = start()) {
            var returning = new Client(server);
            assertEquals(200, returning.call("POST", "/auth/login", login(name, NEW_PASSWORD), true).statusCode());
            assertEquals("Updated Student", returning.get("/me").path("name").asText());
            var profile = returning.get("/me/profile");
            assertTrue(profile.path("onboarded").asBoolean());
            assertEquals("Workflow University", profile.path("academic").path("university").asText());
            assertEquals("DARK", profile.path("settings").path("theme").asText());
            if(testJourney) {
                var workspace=returning.get("/workspace");
                assertFalse(workspace.path("milestones").isEmpty());
                assertFalse(workspace.path("events").isEmpty());
                assertTrue(workspace.path("sessions").findValuesAsText("status").contains("Completed"));
                awaitReplanning(returning);
                assertTrue(workspace.path("sessions").findValuesAsText("source").contains("advisor"));
                assertEquals("APPROVED",returning.get("/workspace/ai?kind=JOURNEY").path(0).path("decision").asText());
                if("true".equals(System.getenv("RUN_STAGE4_TRANSITION"))) verifyCareerTransition(returning,workspace);
                if("true".equals(System.getenv("RUN_STAGE41_LOCAL"))) verifyLocalLanguage(returning);
            }
        }
    }

    private void verifyLocalLanguage(Client client) throws Exception {
        var subject=client.get("/workspace").path("subjects").get(0);
        var title=subject.path("title").asText();
        var request=json.createObjectNode().put("key",UUID.randomUUID().toString()).put("kind","ADVICE")
                .put("question","I cannot study "+title+" tomorrow and need an extra hour for "+title);
        long id=client.read(client.call("POST","/workspace/ai",request.toString(),true)).path("id").asLong();
        var deadline=java.time.Instant.now().plusSeconds(20);
        JsonNode entry=null;
        do {
            for(var job:client.get("/workspace/ai?kind=ADVICE")) {
                if(job.path("id").asLong()==id && job.path("status").asText().equals("SUCCEEDED")) entry=job;
            }
            if(entry!=null) break;
            Thread.sleep(200);
        } while(java.time.Instant.now().isBefore(deadline));
        assertNotNull(entry,"The real local advisor should interpret both changes");
        var result=entry.path("result");
        assertEquals(0,result.path("execution").path("llmCalls").asInt(-1));
        var drafts=result.path("interpretations");
        assertEquals(2,drafts.size(),result.toString());
        var block=drafts.get(0);
        assertEquals(subject.path("id").asText(),block.path("subjectId").asText());
        assertEquals("subject_workload",drafts.get(1).path("kind").asText());
        assertEquals(4,drafts.get(1).path("requiredDays").asInt());
        var day=block.path("date").asText();
        var confirmation=json.createObjectNode().put("title","Fixture local restriction")
                .put("subjectId",subject.path("id").asText()).put("startDate",day).put("endDate",day)
                .put("start",block.path("start").asInt()).put("end",block.path("end").asInt());
        var saved=client.read(client.call("POST","/workspace/journey/commitment",confirmation.toString(),true));
        assertTrue(saved.path("events").findValuesAsText("description").contains("Subject study restriction"));
        assertTrue(saved.path("issues").findValuesAsText("kind").contains("COMMITMENT_ADDED"));
    }

    private void verifyCareerTransition(Client client,JsonNode workspace) throws Exception {
        var first=((com.fasterxml.jackson.databind.node.ObjectNode)workspace.path("milestones").get(0)).deepCopy();
        first.put("status","Completed");
        var milestoneId=first.path("id").asText();
        var done=client.call("PUT","/workspace/milestones/"+milestoneId,first.toString(),true);
        assertEquals(200,done.statusCode(),done.body());
        var profile=client.call("PUT","/me/career","""
                {"interests":["Backend Developer"],"primary":"Backend Developer","role":"Java Full Stack Developer"}
                """,true);
        assertEquals(200,profile.statusCode(),profile.body());
        var deadline=java.time.Instant.now().plusSeconds(35);
        JsonNode proposal=null;
        do {
            for(var entry:client.get("/workspace/ai?kind=REPLAN")) {
                if(entry.path("result").path("impact").path("action").asText().equals("career_transition")) {
                    proposal=entry;
                    break;
                }
            }
            if(proposal!=null) break;
            Thread.sleep(250);
        } while(java.time.Instant.now().isBefore(deadline));
        assertNotNull(proposal,"Confirmed career change should trigger a transition automatically");
        assertEquals(0,proposal.path("result").path("execution").path("llmCalls").asInt(-1));
        assertTrue(proposal.path("result").path("verification").path("valid").asBoolean());
        assertTrue(proposal.path("result").path("impact").path("retainedMilestones").toString().contains(first.path("title").asText()));
        var approval=client.call("POST","/workspace/ai/"+proposal.path("id").asLong()+"/approve",null,true);
        assertEquals(204,approval.statusCode(),approval.body());
        var updated=client.get("/workspace");
        assertTrue(updated.path("milestones").findValuesAsText("id").contains(milestoneId));
        assertTrue(updated.path("milestones").findValuesAsText("title").contains("Build an accessible responsive interface"));
    }

    private void awaitReplanning(Client client) throws Exception {
        boolean live="true".equals(System.getenv("RUN_LIVE_COURSE"));
        var deadline=java.time.Instant.now().plusSeconds(live ? 200 : 30);
        JsonNode request;
        do {
            request=client.get("/workspace/ai?kind=REPLAN").path(0);
            if("SUCCEEDED".equals(request.path("status").asText())) break;
            if("FAILED".equals(request.path("status").asText())) fail(request.toString());
            Thread.sleep(250);
        } while(java.time.Instant.now().isBefore(deadline));
        assertEquals("SUCCEEDED",request.path("status").asText(),request.toString());
        assertEquals("unchanged",request.path("result").path("outcome").asText(),request.toString());
    }

    private void approveJourney(Client client,JdbcTemplate db) throws Exception {
        var day=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata"));
        boolean live="true".equals(System.getenv("RUN_LIVE_COURSE"));
        var setup=client.read(client.call("POST","/workspace/journey",live ? """
                {"key":"%s","subjects":[{"subject":{"title":"Databases","priority":"High","units":[
                  {"title":"Query design","topics":[{"title":"Joins"},{"title":"Indexes"},{"title":"Transactions"}]}],
                 "requirement":{"days":3,"minutes":30,"target":"%s"}}},{"subject":{"title":"Networks","priority":"Normal","units":[],
                 "requirement":{"days":2,"minutes":45,"target":"%s"}}}]}
                """.formatted(UUID.randomUUID(),day.plusDays(14),day.plusDays(20)) : """
                {"key":"%s","subjects":[{"subject":{"title":"Restart test subject","priority":"High","units":[],
                 "requirement":{"days":2,"minutes":30,"target":"%s"}}}]}
                """.formatted(UUID.randomUUID(),day.plusDays(28)),true));
        long id=setup.path("ticket").path("id").asLong();
        assertTrue(id>0,setup.toString());
        var deadline=java.time.Instant.now().plusSeconds(live ? 200 : 30);
        JsonNode entry;
        do {
            entry=client.get("/workspace/ai?kind=JOURNEY").path(0);
            if(entry.path("status").asText().equals("FAILED")) fail(entry.toString());
            if(entry.path("decision").asText().equals("PENDING")) break;
            Thread.sleep(250);
        } while(java.time.Instant.now().isBefore(deadline));
        assertEquals("PENDING",entry.path("decision").asText(),entry.toString());
        var approval=client.call("POST","/workspace/ai/"+id+"/approve",null,true);
        assertEquals(204,approval.statusCode(),approval.body());
        var workspace=client.get("/workspace");
        if(live) {
            assertTrue(workspace.path("milestones").size()>=6);
            assertTrue(workspace.path("milestones").findValuesAsText("activityId").size()>=36);
            assertTrue(workspace.path("sessions").findValuesAsText("planningSource").stream()
                    .anyMatch(value->value.startsWith("subject:") && value.contains("#")));
            assertTrue(workspace.path("sessions").findValuesAsText("planningSource").stream()
                    .anyMatch(value->value.startsWith("milestone:") && value.contains("#")));
            assertTrue(workspace.path("sessions").findValuesAsText("category").containsAll(java.util.List.of("Academic","Career")));
            assertTrue(entry.at("/result/verification/valid").asBoolean());
        }
        String session=workspace.path("sessions").path(0).path("id").asText();
        db.update("UPDATE study_sessions SET starts_at=UTC_TIMESTAMP()-INTERVAL 2 HOUR, ends_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR WHERE id=?",session);
        assertEquals(200,client.call("POST","/workspace/journey/check-in/"+session,"{\"outcome\":\"completed\"}",true).statusCode());
        assertEquals(200,client.call("POST","/workspace/events","""
                {"title":"Future appointment","date":"%s","start":1080,"end":1200,"endsNextDay":false,"category":"Other"}
                """.formatted(day.plusDays(20)),true).statusCode());
    }

    @Test
    @EnabledIfEnvironmentVariable(named="RUN_STAGE5",matches="true")
    void reconcilesPrerequisitesAcrossRestart() throws Exception {
        var day=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata"));
        var name="stage5_"+UUID.randomUUID().toString().substring(0,8);
        long user;
        String root,academic;
        try(var server=start()) {
            var db=server.getBean(JdbcTemplate.class);
            var c=new Client(server);
            assertEquals(201,c.call("POST","/auth/register",registration(name),true).statusCode());
            user=db.queryForObject("SELECT id FROM users WHERE username=?",Long.class,name);
            c.read(c.call("PUT","/me/academic","""
                {"university":"Test University","college":"Engineering","degree":"B.Tech","branch":"Computer Science","year":3,"semester":5}
                """,true));
            c.read(c.call("PUT","/me/career","""
                {"interests":["Web Development"],"primary":"Web Development","role":"Java Full Stack Developer"}
                """,true));
            c.read(c.call("PUT","/me/skills","""
                {"items":[],"startingFromScratch":true,"languages":"","experience":"","improvements":""}
                """,true));
            c.read(c.call("PUT","/me/availability","""
                {"days":{"MONDAY":120,"TUESDAY":120,"WEDNESDAY":120,"THURSDAY":120,"FRIDAY":120,"SATURDAY":120,"SUNDAY":120},
                 "preferredTime":"MORNING","sessionMinutes":30,"breakMinutes":0,"academicShare":50}
                """,true));
            c.read(c.call("PUT","/me/goals","""
                {"shortTerm":"Pass exams","longTerm":"Develop software","timeline":"After graduation","learning":"Projects","requirements":""}
                """,true));
            c.read(c.call("POST","/me/onboarding/complete",null,true));
            // Seed only a synthetic inventory. The normal workflow must solve, verify and approve every booking.
            db.update("INSERT INTO career_goals(user_id,title) VALUES(?,'Web Development')",user);
            db.update("INSERT INTO career_roadmaps(user_id,goal_id,title,origin) SELECT ?,MAX(id),'Java Full Stack Developer','ADVISOR' FROM career_goals WHERE user_id=?",user,user);
            var lessons=json.createArrayNode();
            var titles=java.util.List.of("Java classes","Constructors","Inheritance","Accessible HTML");
            for(int i=0;i<titles.size();i++) {
                var l=lessons.addObject().put("activityId","java-"+i).put("title",titles.get(i)).put("minutes",30)
                        .put("phase","Java Full Stack").put("module",i==3?"Frontend":"Java OOP").put("topic",titles.get(i))
                        .put("subtopic",titles.get(i)).put("exercise","Build a working example").put("objective","Apply "+titles.get(i))
                        .put("criteria","Pass two test cases").put("outcome","Tested example");
                l.putArray("concepts").add(titles.get(i)).add("Practice");
                if(i==1||i==2) l.putArray("requires").add("java-"+(i-1));
            }
            db.update("""
                INSERT INTO roadmap_milestones(user_id,roadmap_id,position,title,estimated_minutes,status,practice_activities,due_date)
                SELECT ?,MAX(id),1,'Java Full Stack',120,'CURRENT',?,? FROM career_roadmaps WHERE user_id=?
                """,user,lessons.toString(),day.plusDays(12),user);
            c.read(c.call("POST","/workspace/journey","""
                {"key":"%s","subjects":[{"subject":{"title":"Database Systems","priority":"High","units":[
                {"title":"SQL","topics":[{"title":"Joins"},{"title":"Indexes"}]}],
                "requirement":{"days":2,"minutes":30,"target":"%s"}},"exam":"%s"}]}
                """.formatted(UUID.randomUUID(),day.plusDays(5),day.plusDays(6)),true));
            approvePending(c,"JOURNEY");
            root=sessionId(c,"Java classes");
            academic=sessionId(c,"Joins");
            age(db,user,root,2,8);
            age(db,user,academic,2,9);
        }
        try(var server=start()) {
            var db=server.getBean(JdbcTemplate.class);
            var c=new Client(server);
            c.read(c.call("POST","/auth/login",login(name,PASSWORD),true));
            for(int i=0;i<70;i++) {
                if(db.queryForObject("SELECT COUNT(*) FROM study_sessions WHERE user_id=? AND status='SCHEDULED' AND unconfirmed_at IS NOT NULL",Integer.class,user)==2) break;
                Thread.sleep(500);
            }
            assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM study_sessions WHERE user_id=? AND status='SCHEDULED' AND unconfirmed_at IS NOT NULL",Integer.class,user));
            var independent=sessionId(c,"Accessible HTML");
            c.read(c.call("POST","/workspace/journey/check-in/"+root,"{\"outcome\":\"missed\"}",true));
            c.read(c.call("POST","/workspace/journey/check-in/"+academic,"{\"outcome\":\"outside\"}",true));
            var revision=approvePending(c,"REPLAN");
            assertEquals(2,revision.at("/result/impact/blockedActivities").size());
            assertEquals(independent,sessionId(c,"Accessible HTML"));
            assertEquals("COMPLETED",db.queryForObject("SELECT status FROM study_sessions WHERE user_id=? AND id=?",String.class,user,academic));
            var retry=sessionId(c,"Java classes");
            age(db,user,retry,1,8);
            c.read(c.call("POST","/workspace/journey/check-in/"+retry,"""
                {"outcome":"partial","minutes":12,"known":["Java classes"]}
                """,true));
            c.read(c.call("POST","/workspace/tasks","""
                {"title":"Urgent lab","priority":"High","category":"Assignment","effort":30,"status":"To do","date":"%s"}
                """.formatted(day.plusDays(2)),true));
            var combined=approvePending(c,"REPLAN");
            assertTrue(combined.at("/result/proposal/eventIds").size()>=2);
            assertTrue(combined.at("/result/proposal/changes").findValuesAsText("title").contains("Urgent lab"));
            var remaining=sessionId(c,"Java classes");
            assertEquals(18,db.queryForObject("SELECT TIMESTAMPDIFF(MINUTE,starts_at,ends_at) FROM study_sessions WHERE user_id=? AND id=?",Integer.class,user,remaining));
            assertFalse(session(c,"Constructors").path("blockedBy").isEmpty());
            age(db,user,remaining,1,12);
            c.read(c.call("POST","/workspace/journey/check-in/"+remaining,"{\"outcome\":\"completed\"}",true));
            assertTrue(session(c,"Constructors").path("blockedBy").isEmpty());
            assertFalse(session(c,"Inheritance").path("blockedBy").isEmpty());
            assertEquals(independent,sessionId(c,"Accessible HTML"));
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM study_sessions WHERE user_id=? AND actual_minutes=12 AND JSON_LENGTH(learning_feedback,'$.known')=1",Integer.class,user));
        }
    }

    private void age(JdbcTemplate db,long user,String id,int days,int hour) {
        var time=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).minusDays(days).atTime(hour,0).minusMinutes(330);
        assertEquals(1,db.update("""
            UPDATE study_sessions SET ends_at=TIMESTAMPADD(MINUTE,TIMESTAMPDIFF(MINUTE,starts_at,ends_at),?),starts_at=?
            WHERE user_id=? AND id=? AND status='SCHEDULED'
            """,time,time,user,id));
    }

    private JsonNode session(Client c,String title) throws Exception {
        for(var s:c.get("/workspace").path("sessions")) if(title.equals(s.path("title").asText()) && "Scheduled".equals(s.path("status").asText())) return s;
        throw new AssertionError("Missing "+title);
    }

    private String sessionId(Client c,String title) throws Exception { return session(c,title).path("id").asText(); }

    private JsonNode approvePending(Client c,String kind) throws Exception {
        JsonNode item=null;
        for(int i=0;i<150;i++) {
            item=c.get("/workspace/ai?kind="+kind).path(0);
            if("FAILED".equals(item.path("status").asText())) fail(item.path("error").asText());
            if("PENDING".equals(item.path("decision").asText())) {
                assertTrue(item.at("/result/verification/valid").asBoolean());
                var saved=c.call("POST","/workspace/ai/"+item.path("id").asText()+"/approve",null,true);
                assertEquals(204,saved.statusCode(),saved.body());
                return item;
            }
            Thread.sleep(400);
        }
        throw new AssertionError("No pending "+kind+" "+item.path("result").path("outcome")+" "+item.path("result").path("warnings"));
    }

    private ServletWebServerApplicationContext start() {
        return (ServletWebServerApplicationContext) new SpringApplicationBuilder(AgyAdvisorApplication.class)
                .run("--spring.profiles.active=application", "--server.port=0", "--app.secure-cookies=false", "--debug=false");
    }

    private static String registration(String username) {
        return """
            {"name":"Workflow Student","phone":"+919876543210","email":"%s@example.net","username":"%s","password":"%s","confirmPassword":"%s"}
            """.formatted(username, username, PASSWORD, PASSWORD);
    }

    private static String login(String username, String password) {
        return """
            {"identifier":"%s","password":"%s"}
            """.formatted(username, password);
    }

    private class Client {
        private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
        private final HttpClient http = HttpClient.newBuilder().cookieHandler(cookies).build();
        private final String base;

        Client(ServletWebServerApplicationContext server) {
            base = "http://127.0.0.1:" + server.getWebServer().getPort() + "/api";
        }

        HttpResponse<String> call(String method, String route, String body, boolean csrf) throws Exception {
            var request = HttpRequest.newBuilder(URI.create(base + route))
                    .header("Content-Type", "application/json")
                    .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
            if (csrf) request.header("X-XSRF-TOKEN", get("/auth/csrf").path("token").asText());
            return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }

        JsonNode get(String route) throws Exception {
            return read(call("GET", route, null, false));
        }

        JsonNode read(HttpResponse<String> response) throws Exception {
            assertEquals(200, response.statusCode(), response.body());
            return json.readTree(response.body());
        }

        String sessionValue() {
            return cookies.getCookieStore().getCookies().stream()
                    .filter(cookie -> cookie.getName().equals("agy_session")).findFirst().orElseThrow().getValue();
        }

        void restoreSession(String value) {
            var cookie = new HttpCookie("agy_session", value);
            cookie.setVersion(0);
            cookie.setPath("/api");
            cookies.getCookieStore().add(URI.create(base), cookie);
        }
    }
}
