package com.agyadvisor.planning;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Qualifier;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import org.springframework.beans.factory.annotation.Value;
import java.util.*;
import java.util.concurrent.*;
import static org.springframework.http.HttpStatus.*;
import static com.agyadvisor.planning.PlanningClient.*;

@RestController
@Profile("!ui")
@RequestMapping("/api/workspace/ai")
class PlanningJobs {
    record Input(@NotNull UUID key, @NotNull Kind kind, @Size(max=3000) String question,
                 LocalDate startDate, LocalDate endDate, @Size(max=30) List<@Pattern(regexp="[0-9]+") String> eventIds,
                 @Size(max=5000) List<@Pattern(regexp="[0-9]+") String> lockedSessionIds,
                 @Size(max=100) String careerFocus, @Size(max=12) List<@NotBlank @Size(max=100) String> customSkills) {
        Input(UUID key,Kind kind,String question,LocalDate startDate,LocalDate endDate,List<String> eventIds,List<String> lockedSessionIds) {
            this(key,kind,question,startDate,endDate,eventIds,lockedSessionIds,null,null);
        }
    }
    record Ticket(long id, boolean fresh) {}
    record Entry(long id, String kind, String status, String error, JsonNode input, JsonNode result, String decision) {}
    private final JdbcTemplate db;
    private final WorkspaceService workspace;
    private final PlanningClient client;
    private final PlanningApplication application;
    private final TransactionTemplate tx;
    private final ObjectMapper json;
    private final Executor pool;
    private final LocalDateTime scanSince;

    LocalDateTime scanSince() { return scanSince; }
    private final Set<Long> dispatched = ConcurrentHashMap.newKeySet();

    PlanningJobs(JdbcTemplate db, WorkspaceService workspace, PlanningClient client, PlanningApplication application,
                 TransactionTemplate tx, ObjectMapper json, @Qualifier("planningExecutor") Executor pool,
                 @Value("${app.planning.new-activity-only:false}") boolean newActivityOnly) {
        // Use the database clock and the same UTC session as request and approval timestamps.
        scanSince = newActivityOnly
                ? Objects.requireNonNull(db.queryForObject("SELECT UTC_TIMESTAMP(6)", LocalDateTime.class))
                : LocalDateTime.of(1970,1,1,0,0);
        this.pool=pool; this.db=db; this.workspace=workspace; this.client=client; this.application=application; this.tx=tx; this.json=json;
    }


    @PostMapping
    Ticket submit(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Input input) {
        return submitFor(Long.parseLong(jwt.getSubject()),input);
    }

    Ticket submitFor(long user,Input input) {
        return submitFor(user,input,false);
    }

    Ticket submitFor(long user,Input input,boolean rolling) {
        var ticket=tx.execute(status -> {
            lock(user);
            expire(user);
            var existing=db.queryForList("SELECT id FROM planning_requests WHERE user_id=? AND execution_ref=?",Long.class,user,input.key().toString());
            if (!existing.isEmpty()) return new Ticket(existing.get(0),false);
            if (count(user,"status IN ('QUEUED','RUNNING')")>0)
                throw new ResponseStatusException(CONFLICT,"Planning is already in progress. Use the status in the workspace header to view or stop it.");
            if (count(user,"created_at > CURRENT_TIMESTAMP - INTERVAL 1 HOUR")>=20)
                throw new ResponseStatusException(TOO_MANY_REQUESTS,"Hourly planning request limit reached");
            var context=workspace.context(user);
            var params=json.createObjectNode().put("strictWindows",true);
            if(rolling) params.put("rolling",true);
            if(input.careerFocus()!=null && !input.careerFocus().isBlank() && Set.of(Kind.JOURNEY,Kind.CAREER_ROADMAP).contains(input.kind())) {
                if (!PlanningApplication.careerDirection(context.student().career()).equalsIgnoreCase(input.careerFocus().strip()))
                    throw new ResponseStatusException(CONFLICT,"Save your new career goal before generating its roadmap.");
            }
            if(input.customSkills()!=null && !input.customSkills().isEmpty() && Set.of(Kind.JOURNEY,Kind.CAREER_ROADMAP).contains(input.kind()))
                params.set("customSkills",json.valueToTree(input.customSkills().stream().map(String::strip).toList()));
            if(input.endDate()!=null && (input.startDate()==null || input.endDate().isBefore(input.startDate()) || input.endDate().isAfter(input.startDate().plusDays(89))))
                throw new ResponseStatusException(BAD_REQUEST,"Choose a range of one to ninety days");
            if(input.startDate()!=null) params.put("startDate",input.startDate().toString());
            if(input.endDate()!=null) params.put("endDate",input.endDate().toString());
            if(input.question()!=null && !input.question().isBlank()) params.put("question",input.question().strip());
            if(input.lockedSessionIds()!=null) {
                var locks=input.lockedSessionIds().stream().distinct().sorted().toList();
                if(!context.sessions().stream().map(WorkspaceData.Session::id).toList().containsAll(locks))
                    throw new ResponseStatusException(BAD_REQUEST,"Unknown locked session");
                params.set("lockedSessionIds",json.valueToTree(locks));
            }
            if(input.kind()==Kind.JOURNEY && input.startDate()==null) {
                var today=LocalDate.now(java.time.ZoneId.of(context.student().timezone()));
                params.put("startDate",today.toString()).put("endDate",today.plusDays(13).toString());
            }
            if(input.kind()==Kind.INTERPRET && !params.has("question"))
                throw new ResponseStatusException(BAD_REQUEST,"Enter a scheduling change");
            if(input.kind()==Kind.ADVICE && input.startDate()==null && input.question()!=null && input.question().toLowerCase(Locale.ROOT).contains("tomorrow")) {
                var tomorrow=LocalDate.now(java.time.ZoneId.of(context.student().timezone())).plusDays(1);
                params.put("startDate",tomorrow.toString()).put("endDate",tomorrow.toString());
            }
            if(input.kind()==Kind.REPLAN) {
                if(input.startDate()==null) {
                    var today=LocalDate.now(java.time.ZoneId.of(context.student().timezone()));
                    params.put("startDate",today.toString()).put("endDate",today.plusDays(6).toString());
                }
                var ids=input.eventIds()==null?List.<String>of():input.eventIds().stream().distinct().sorted().toList();
                if(ids.isEmpty() || !context.openIssues().stream().map(WorkspaceData.Issue::id).toList().containsAll(ids))
                    throw new ResponseStatusException(CONFLICT,"Select current unresolved schedule signals");
                // Include the unresolved causes of a superseded proposal in the next combined analysis.
                var merged=new LinkedHashSet<>(ids);
                var older=db.queryForList("""
                    SELECT r.instructions FROM planning_requests r JOIN plan_proposals p ON p.request_id=r.id AND p.user_id=r.user_id
                    WHERE r.user_id=? AND r.kind='REPLAN' AND p.status='PENDING'
                    """,String.class,user);
                var open=context.openIssues().stream().map(WorkspaceData.Issue::id).collect(java.util.stream.Collectors.toSet());
                for(var prior:older) for(var event:parse(prior).path("parameters").path("eventIds"))
                    if(open.contains(event.asText()) && merged.size()<30) merged.add(event.asText());
                var careerIds=context.openIssues().stream().filter(issue->issue.kind().equals("CAREER_CHANGED") && ids.contains(issue.id()))
                        .map(WorkspaceData.Issue::id).sorted().toList();
                boolean hasExistingRoadmap=context.milestones().stream().anyMatch(milestone->"advisor".equals(milestone.origin()));
                params.set("eventIds",json.valueToTree(careerIds.isEmpty() || !hasExistingRoadmap?merged:careerIds));
                var prior=db.queryForList("""
                    SELECT r.id FROM planning_requests r JOIN plan_proposals p ON p.user_id=r.user_id AND p.request_id=r.id
                    WHERE r.user_id=? AND r.kind='REPLAN' AND p.status='PENDING'
                    AND JSON_UNQUOTE(JSON_EXTRACT(p.recommendations,'$.proposal.contextRevision'))=?
                    AND JSON_EXTRACT(r.instructions,'$.parameters')=CAST(? AS JSON) LIMIT 1
                    """,Long.class,user,context.revision(),params.toString());
                if(!prior.isEmpty()) return new Ticket(prior.get(0),false);
            }
            Long conversation=null;
            if(input.kind()==Kind.ADVICE) {
                if(input.question()==null || input.question().isBlank()) throw new ResponseStatusException(BAD_REQUEST,"Enter a question");
                var conversations=db.queryForList("SELECT id FROM advisor_conversations WHERE user_id=? AND archived_at IS NULL ORDER BY id DESC LIMIT 1",Long.class,user);
                if(conversations.isEmpty()) {
                    db.update("INSERT INTO advisor_conversations(user_id,title) VALUES(?,?)",user,"Academic advisor");
                    conversation=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
                } else conversation=conversations.get(0);
                var history=db.queryForList("SELECT role,LEFT(content,2400) AS content FROM advisor_messages WHERE user_id=? AND conversation_id=? ORDER BY id DESC LIMIT 6",user,conversation);
                Collections.reverse(history);
                params.set("history",json.valueToTree(history));
                if(input.question().toLowerCase(Locale.ROOT).contains("why")) params.set("recentMoves",recentMoves(user));
                db.update("INSERT INTO advisor_messages(user_id,conversation_id,role,content) VALUES(?,?,'STUDENT',?)",user,conversation,input.question());
            }
            var envelope=json.createObjectNode();
            envelope.set("parameters",params);
            db.update("INSERT INTO planning_requests(user_id,kind,instructions,execution_ref,conversation_id,trigger_issue_id) VALUES(?,?,?,?,?,?)",user,input.kind().name(),envelope.toString(),input.key().toString(),conversation,
                    input.kind()==Kind.REPLAN?Long.valueOf(params.path("eventIds").get(0).asText()):null);
            return new Ticket(db.queryForObject("SELECT LAST_INSERT_ID()",Long.class),true);
        });
        if(ticket.fresh()) dispatch(user,ticket.id(),input.kind(),input.key());
        return ticket;
    }

    private void dispatch(long user, long id, Kind kind, UUID key) {
        if (!dispatched.add(id)) return;
        try {
            pool.execute(() -> {
                try { run(user,id,kind,key); }
                finally { dispatched.remove(id); }
            });
        } catch (RejectedExecutionException full) {
            dispatched.remove(id);
            // The next recovery pass can pick up this persisted request.
        }
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay=10000)
    void recoverQueued() {
        db.update("""
                UPDATE planning_requests SET status='FAILED',execution_started_at=COALESCE(execution_started_at,UTC_TIMESTAMP(6)),execution_finished_at=UTC_TIMESTAMP(6),
                    error_code='Planning interrupted. Submit again.'
                WHERE created_at>=? AND status='RUNNING' AND (execution_started_at < TIMESTAMPADD(SECOND,-?,UTC_TIMESTAMP(6))
                    OR (execution_started_at IS NULL AND updated_at<CURRENT_TIMESTAMP - INTERVAL 15 MINUTE))
                """,scanSince,client.requestTimeoutSeconds()+60);
        var queued=db.query("""
                SELECT id,user_id,kind,execution_ref FROM planning_requests
                WHERE created_at>=? AND status='QUEUED' AND execution_ref IS NOT NULL AND JSON_VALID(instructions)
                AND created_at<CURRENT_TIMESTAMP - INTERVAL 5 SECOND ORDER BY id LIMIT 10
                """,(rs,index)->new Queued(rs.getLong(1),rs.getLong(2),rs.getString(3),rs.getString(4)),scanSince);
        for(var request:queued) {
            if(!request.key().matches("[0-9a-fA-F-]{36}")) continue;
            dispatch(request.user(),request.id(),Kind.valueOf(request.kind()),UUID.fromString(request.key()));
        }
    }

    private record Queued(long id,long user,String kind,String key) {}

    private static UUID serviceKey(long user, String key) {
        return UUID.nameUUIDFromBytes((user+":"+key).getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    private void run(long user,long id,Kind kind,UUID key) {
        try {
            if(db.update("UPDATE planning_requests SET status='RUNNING',execution_started_at=UTC_TIMESTAMP(6) WHERE user_id=? AND id=? AND status='QUEUED'",user,id)!=1) return;
            var params=parameters(user,id);
            var context=workspace.context(user);
            var request=serviceKey(user,key.toString());
            org.slf4j.LoggerFactory.getLogger(PlanningJobs.class).info("Planning job {} request {} kind {}",id,request,kind);
            var result=client.call(kind.path,new Payload(request,1,context,params,null));
            var proposal=result.path("proposal");
            if(proposal.isObject()) {
                var sources=new HashSet<String>();
                proposal.path("changes").forEach(change -> sources.add(change.path("sourceSessionId").asText()));
                var before=json.createObjectNode();
                for(var session:context.sessions()) if(sources.contains(session.id())) {
                    before.putObject(session.id()).put("title",session.title()).put("date",session.date().toString())
                            .put("start",session.start()).put("end",session.end());
                }
                ((ObjectNode)result).set("beforeSessions",before);
            }
            tx.executeWithoutResult(status->{
                lock(user);
                if (proposal.isObject()) checkRevision(workspace.context(user), proposal);
                else if(kind==Kind.REPLAN && !workspace.context(user).revision().equals(context.revision()))
                    throw new ResponseStatusException(CONFLICT,"Workspace changed while analyzing progress.");
                if(db.update("""
                    UPDATE planning_requests SET status='SUCCEEDED',execution_finished_at=UTC_TIMESTAMP(6),
                    instructions=JSON_SET(instructions,'$.result',CAST(? AS JSON)) WHERE user_id=? AND id=? AND status='RUNNING'
                    """,proposal.isObject()?"null":result.toString(),user,id)!=1) return;
                if(kind==Kind.REPLAN && db.queryForObject("""
                        SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
                        AND table_name='scheduling_issues' AND column_name='analyzed_at'
                        """,Integer.class)>0) {
                    db.update("""
                        UPDATE plan_proposals p JOIN planning_requests r ON r.id=p.request_id AND r.user_id=p.user_id
                        SET p.status='SUPERSEDED',p.decided_at=NULL
                        WHERE r.user_id=? AND r.kind='REPLAN' AND p.status='PENDING'
                          AND JSON_UNQUOTE(JSON_EXTRACT(p.recommendations,'$.proposal.contextRevision'))<>?
                        """,user,context.revision());
                    for(var event:params.path("eventIds"))
                        db.update("UPDATE scheduling_issues SET analyzed_at=UTC_TIMESTAMP(6) WHERE user_id=? AND id=?",user,event.asText());
                }
                if(result.path("advisor").hasNonNull("answer"))
                    db.update("INSERT INTO advisor_messages(user_id,conversation_id,role,content) SELECT user_id,conversation_id,'ADVISOR',? FROM planning_requests WHERE user_id=? AND id=?",
                            result.get("advisor").get("answer").asText(),user,id);
                if(!proposal.isMissingNode() && !proposal.isNull()) {
                    var type=proposal.path("type").asText();
                    var expected=switch(kind) {
                        case CAREER_ROADMAP -> "roadmap";
                        case STUDY_PLAN -> "study_plan";
                        case REPLAN -> "replan";
                        case JOURNEY -> "journey";
                        case INTERPRET -> "";
                        case ADVICE -> result.path("advisor").path("route").asText();
                    };
                    UUID.fromString(proposal.required("proposalId").asText());
                    if(!type.equals(expected) || !context.revision().equals(proposal.path("contextRevision").asText()) || proposal.path("contractVersion").asInt()!=1
                            || !result.path("verification").path("valid").asBoolean() || !Set.of("valid","partial").contains(result.path("outcome").asText()))
                        throw new IllegalArgumentException("Invalid planning proposal");
                    db.update("""
                        INSERT INTO plan_proposals(user_id,request_id,explanation,recommendations,constraint_results)
                        VALUES(?,?,?,?,?)
                        """,user,id,proposal.path("explanation").asText(),result.toString(),result.path("verification").path("warnings").toString());
                }
            });
        } catch(Exception e) {
            org.slf4j.LoggerFactory.getLogger(PlanningJobs.class).warn("Planning job {} failed ({})", id, e.getClass().getSimpleName());
            fail(user,id,e instanceof ResponseStatusException failure ? failure.getReason() : "Planning failed. Retry the request.");
        }
    }

    private long count(long user,String condition) {
        return db.queryForObject("SELECT COUNT(*) FROM planning_requests WHERE user_id=? AND "+condition,Long.class,user);
    }
    private void lock(long user) {
        if(db.queryForList("SELECT id FROM users WHERE id=? AND onboarded=1 FOR UPDATE",Long.class,user).isEmpty())
            throw new ResponseStatusException(FORBIDDEN,"Complete onboarding first");
    }
    private void fail(long user,long id,String reason) {
        db.update("""
            UPDATE planning_requests SET status='FAILED',execution_started_at=COALESCE(execution_started_at,UTC_TIMESTAMP(6)),
            execution_finished_at=UTC_TIMESTAMP(6),error_code=LEFT(?,80) WHERE user_id=? AND id=? AND status IN ('QUEUED','RUNNING')
            """,reason,user,id);
    }
    private void expire(long user) {
        // Polling must not acquire secondary-index write locks on healthy requests.
        // Approval holds the primary record while checking the proposal's owner FK.
        String stale = """
            user_id=? AND created_at>=? AND (
                (status='QUEUED' AND updated_at<CURRENT_TIMESTAMP - INTERVAL 15 MINUTE)
                OR (status='RUNNING' AND (execution_started_at < TIMESTAMPADD(SECOND,-?,UTC_TIMESTAMP(6))
                    OR (execution_started_at IS NULL AND updated_at<CURRENT_TIMESTAMP - INTERVAL 15 MINUTE)))
            )
            """;
        long seconds=client.requestTimeoutSeconds()+60;
        for(Long id:db.queryForList("SELECT id FROM planning_requests WHERE "+stale,Long.class,user,scanSince,seconds)) {
            db.update("""
                UPDATE planning_requests SET status='FAILED',execution_started_at=COALESCE(execution_started_at,UTC_TIMESTAMP(6)),
                execution_finished_at=UTC_TIMESTAMP(6),error_code='Planning interrupted. Submit again.'
                WHERE id=? AND
                """+stale,id,user,scanSince,seconds);
        }
    }
    private JsonNode parse(String text) {
        try { return json.readTree(text); }
        catch(Exception e) {throw new IllegalStateException("Invalid stored planning record");}
    }
    private JsonNode recentMoves(long user) {
        var list=json.createArrayNode();
        for(String payload:db.queryForList("""
                SELECT recommendations FROM plan_proposals WHERE user_id=? AND applied_at IS NOT NULL
                    AND recommendations IS NOT NULL ORDER BY applied_at DESC,id DESC LIMIT 12
                """,String.class,user)) {
            var result=parse(payload);
            for(var change:result.path("proposal").path("changes")) {
                if(!"MOVE".equals(change.path("operation").asText())) continue;
                var title=result.path("beforeSessions").path(change.path("sourceSessionId").asText()).path("title").asText();
                var explanation=change.path("explanation").asText();
                if(title.isBlank() || explanation.isBlank()) continue;
                list.addObject().put("title",title).put("explanation",explanation);
                if(list.size()==12) return list;
            }
        }
        return list;
    }

    private ObjectNode parameters(long user,long id) {
        return (ObjectNode)parse(db.queryForObject("SELECT instructions FROM planning_requests WHERE user_id=? AND id=?",String.class,user,id)).get("parameters");
    }

    @PostMapping("/{id}/stop")
    @ResponseStatus(NO_CONTENT)
    void stop(@AuthenticationPrincipal Jwt jwt, @PathVariable long id) {
        long user=Long.parseLong(jwt.getSubject());
        var keys=db.queryForList("SELECT execution_ref FROM planning_requests WHERE user_id=? AND id=? AND status='RUNNING'",String.class,user,id);
        fail(user,id,"Planning stopped. You can start a new request.");
        if(!keys.isEmpty()) client.stage(serviceKey(user,keys.get(0)),true);
    }

    record ActiveJob(long id, String kind, String status) {}

    record Activity(long id, String kind, String status, String error, String decision, java.time.Instant createdAt, java.time.Instant startedAt, java.time.Instant finishedAt, String stage) {}

    @GetMapping("/activity")
    List<Activity> activity(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue="9223372036854775807") long before) {
        long user = Long.parseLong(jwt.getSubject());
        return db.query("""
            SELECT r.id,r.kind,r.status,r.error_code,p.status,r.created_at,r.execution_started_at,r.execution_finished_at,r.execution_ref
            FROM planning_requests r LEFT JOIN plan_proposals p ON p.request_id=r.id AND p.user_id=r.user_id
            WHERE r.user_id=? AND r.id<? ORDER BY r.id DESC LIMIT 12
            """, (rs,n) -> new Activity(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getString(4),
                    rs.getString(5),rs.getTimestamp(6).toInstant(),
                    rs.getTimestamp(7)==null?null:rs.getTimestamp(7).toInstant(),
                    rs.getTimestamp(8)==null?null:rs.getTimestamp(8).toInstant(),
                    "RUNNING".equals(rs.getString(3)) && rs.getString(9)!=null ? client.stage(serviceKey(user,rs.getString(9)),false) : null),user,before);
    }

    @GetMapping("/active")
    List<ActiveJob> active(@AuthenticationPrincipal Jwt jwt) {
        long user = Long.parseLong(jwt.getSubject());
        expire(user);
        return db.query("""
            SELECT id, kind, status FROM planning_requests
            WHERE user_id=? AND status IN ('QUEUED','RUNNING') ORDER BY id DESC LIMIT 1
            """, (rs, row) -> new ActiveJob(rs.getLong(1), rs.getString(2), rs.getString(3)), user);
    }

    @GetMapping
    List<Entry> history(@AuthenticationPrincipal Jwt jwt,@RequestParam Kind kind,@RequestParam(defaultValue="20") int limit) {
        long user=Long.parseLong(jwt.getSubject());
        expire(user);
        return db.query("""
            SELECT r.id,r.kind,r.status,r.error_code,r.instructions,p.status decision,p.recommendations FROM planning_requests r
            LEFT JOIN plan_proposals p ON p.request_id=r.id AND p.user_id=r.user_id
            WHERE r.user_id=? AND r.kind=? AND JSON_VALID(r.instructions) ORDER BY r.id DESC LIMIT ?
            """,(rs,n)->{
                var envelope=parse(rs.getString(5));
                return new Entry(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getString(4),envelope.get("parameters"),rs.getString(7)==null?envelope.get("result"):parse(rs.getString(7)),rs.getString(6));
            },user,kind.name(),Math.min(20,Math.max(1,limit)));
    }

    record Timing(@NotBlank String sessionId,@NotNull java.time.OffsetDateTime startsAt) {}

    @PutMapping("/{id}/session")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    void editSession(@AuthenticationPrincipal Jwt jwt,@PathVariable long id,@Valid @RequestBody Timing edit) {
        long user=Long.parseLong(jwt.getSubject());
        var rows=db.queryForList("SELECT recommendations FROM plan_proposals WHERE user_id=? AND request_id=? AND status='PENDING'",String.class,user,id);
        if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"Pending proposal unavailable");
        var original=parse(rows.get(0));
        var result=(ObjectNode)original.deepCopy();
        var proposal=(ObjectNode)result.required("proposal");
        var context=workspace.context(user);
        checkRevision(context,proposal);
        boolean found=false;
        for(var change:proposal.required("changes")) {
            if(!edit.sessionId().equals(change.path("session").path("id").asText())) continue;
            var session=(ObjectNode)change.get("session");
            var start=edit.startsAt().atZoneSameInstant(java.time.ZoneId.of(context.student().timezone()));
            session.put("date",start.toLocalDate().toString());
            session.put("startsAt",start.toOffsetDateTime().toString());
            session.put("endsAt",start.plusMinutes(session.required("plannedMinutes").asInt()).toOffsetDateTime().toString());
            found=true;
        }
        if(!found) throw new ResponseStatusException(BAD_REQUEST,"Unknown proposed session");
        var verified=client.call("proposals/verify",new Payload(UUID.randomUUID(),1,context,parameters(user,id),proposal));
        var checks=verified.path("verification");
        if(!checks.path("valid").asBoolean()) throw new ResponseStatusException(CONFLICT,checks.path("violations").path(0).path("explanation").asText("Invalid adjustment"));
        result.set("verification",checks);
        tx.executeWithoutResult(status->{
            lock(user);
            checkRevision(workspace.context(user),proposal);
            if(db.update("UPDATE plan_proposals SET recommendations=?,constraint_results=? WHERE user_id=? AND request_id=? AND status='PENDING' AND recommendations=CAST(? AS JSON)",
                    result.toString(),checks.path("warnings").toString(),user,id,original.toString())!=1)
                throw new ResponseStatusException(CONFLICT,"Proposal changed. Refresh and retry.");
        });
    }

    @PostMapping("/{id}/{action}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    void decide(@AuthenticationPrincipal Jwt jwt,@PathVariable long id,@PathVariable String action) {
        long user=Long.parseLong(jwt.getSubject());
        if(!Set.of("approve","reject").contains(action)) throw new ResponseStatusException(BAD_REQUEST,"Invalid decision");
        var rows=db.queryForList("SELECT recommendations,status FROM plan_proposals WHERE user_id=? AND request_id=?",user,id);
        if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"Proposal unavailable");
        if(!"PENDING".equals(rows.get(0).get("status"))) throw new ResponseStatusException(CONFLICT,"Proposal already decided");
        var proposal=parse(rows.get(0).get("recommendations").toString()).get("proposal");
        boolean approve=action.equals("approve");
        if(approve) {
            var context=workspace.context(user);
            checkRevision(context,proposal);
            var verified=client.call("proposals/verify",new Payload(UUID.randomUUID(),1,context,parameters(user,id),proposal));
            if(!verified.path("verification").path("valid").asBoolean()) throw new ResponseStatusException(CONFLICT,"Proposal no longer passes verification");
        }
        tx.executeWithoutResult(status->{
            lock(user);
            if(db.update("""
                UPDATE plan_proposals SET status=?,decided_at=UTC_TIMESTAMP(6),applied_at=IF(?,UTC_TIMESTAMP(6),NULL)
                WHERE user_id=? AND request_id=? AND status='PENDING' AND recommendations=CAST(? AS JSON)
                """,approve?"APPROVED":"REJECTED",approve,user,id,rows.get(0).get("recommendations").toString())!=1) throw new ResponseStatusException(CONFLICT,"Proposal already decided");
            if(approve) {
                var context=workspace.context(user);
                checkRevision(context,proposal);
                application.apply(user,context,proposal);
            }
        });
    }
    private void checkRevision(WorkspaceData.PlanningContext context,JsonNode proposal) {
        if(!context.revision().equals(proposal.path("contextRevision").asText()))
            throw new ResponseStatusException(CONFLICT,"Your workspace changed. Generate a new proposal.");
    }
}
