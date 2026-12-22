package com.agyadvisor.planning;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.io.IOException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.Executor;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.*;

@RestController
@Profile("!ui")
@RequestMapping("/api/workspace/syllabus")
class SyllabusController {
    record Job(UUID id,String status,Instant created,String stage,String error,JsonNode result) {}
    private final JdbcTemplate db;
    private final PlanningClient client;
    private final Executor pool;
    private final ObjectMapper json;
    private final TransactionTemplate tx;
    private final WorkspaceService workspace;
    private final PlanningJobs jobs;
    private final int limit;
    private final java.util.concurrent.Semaphore slots=new java.util.concurrent.Semaphore(2);

    SyllabusController(JdbcTemplate db, PlanningClient client, @Qualifier("planningExecutor") Executor pool,
                       ObjectMapper json, TransactionTemplate tx, WorkspaceService workspace, PlanningJobs jobs,
                       @Value("${SYLLABUS_MAX_BYTES:12582912}") int limit) {
        this.db=db; this.client=client; this.pool=pool; this.json=json; this.tx=tx;
        this.workspace=workspace; this.jobs=jobs; this.limit=Math.min(32*1024*1024,limit);
    }

    private void ready() {
        if(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='syllabus_imports'",Integer.class)==0)
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Apply database/stage_4_3.sql in MySQL Workbench to import PDFs.");
    }

    @PostMapping(consumes="application/pdf")
    @ResponseStatus(ACCEPTED)
    Map<String,UUID> upload(@AuthenticationPrincipal Jwt jwt,HttpServletRequest request,@RequestParam(defaultValue="false") boolean assist) throws Exception {
        ready();
        long user=Long.parseLong(jwt.getSubject());
        if(!slots.tryAcquire()) throw new ResponseStatusException(TOO_MANY_REQUESTS,"PDF reader busy. Try shortly.");
        boolean submitted=false;
        try {
            if(request.getContentLengthLong()>limit) throw new ResponseStatusException(PAYLOAD_TOO_LARGE,"Choose a smaller PDF.");
            var pdf=request.getInputStream().readNBytes(limit+1);
            if(pdf.length>limit) throw new ResponseStatusException(PAYLOAD_TOO_LARGE,"Choose a smaller PDF.");
            if(pdf.length<8 || !Arrays.equals(Arrays.copyOf(pdf,5),new byte[]{37,80,68,70,45}))
                throw new ResponseStatusException(BAD_REQUEST,"This is not a PDF.");
            var hash=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(pdf));
            UUID key=UUID.randomUUID();
            var id=tx.execute(status->{
                db.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE",Long.class,user);
                expire(user);
                var existing=db.queryForList("""
                    SELECT id FROM syllabus_imports WHERE user_id=? AND fingerprint=? AND status IN ('READING','REVIEW','SAVED')
                    AND (status='READING' OR JSON_EXTRACT(result,'$.parserVersion')=2)
                    ORDER BY created_at DESC LIMIT 1
                    """,String.class,user,hash);
                if(!existing.isEmpty()) return UUID.fromString(existing.get(0));
                db.update("INSERT INTO syllabus_imports(id,user_id,fingerprint,status) VALUES(?,?,?,'READING')",key.toString(),user,hash);
                return key;
            });
            if(key.equals(id)) {
                try {
                    pool.execute(()->{
                        try {
                            if(!"READING".equals(db.queryForObject("SELECT status FROM syllabus_imports WHERE id=? AND user_id=?",String.class,key.toString(),user))) return;
                            JsonNode result=client.extract(key,pdf,assist);
                            if(!hash.equals(result.path("fingerprint").asText()) || !result.path("subjects").isArray()) throw new IOException();
                            db.update("UPDATE syllabus_imports SET result=?,status='REVIEW' WHERE id=? AND user_id=? AND status='READING'",
                                    result.toString(),key.toString(),user);
                        } catch(Exception e) {
                            fail(user,key,e instanceof ResponseStatusException failure?failure.getReason():"PDF extraction interrupted. Upload the document again.");
                        } finally { slots.release(); }
                    });
                    submitted=true;
                } catch(RuntimeException e) {
                    fail(user,key,"PDF reader busy. Try again.");
                    throw new ResponseStatusException(SERVICE_UNAVAILABLE,"PDF reader busy.");
                }
            }
            return Map.of("id",id);
        } finally { if(!submitted) slots.release(); }
    }

    private void fail(long user,UUID id,String message) {
        db.update("UPDATE syllabus_imports SET status='FAILED',error_message=LEFT(?,240) WHERE user_id=? AND id=? AND status='READING'",message,user,id.toString());
    }

    private void expire(long user) {
        db.update("""
            UPDATE syllabus_imports SET status='FAILED',error_message='Import interrupted. Please re-upload.'
            WHERE user_id=? AND status='READING' AND created_at<CURRENT_TIMESTAMP-INTERVAL 3 MINUTE
            """,user);
    }

    @GetMapping("/{id}")
    Job read(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id) {
        long user=Long.parseLong(jwt.getSubject());
        ready();
        expire(user);
        var job=db.query("SELECT status,created_at,error_message,result FROM syllabus_imports WHERE user_id=? AND id=?",
                (rs,n)->new Job(id,rs.getString(1),rs.getTimestamp(2).toInstant(),null,rs.getString(3),
                        rs.getString(4)==null?null:parse(rs.getString(4))),user,id.toString())
                .stream().findFirst().orElseThrow(()->new ResponseStatusException(NOT_FOUND));
        return "READING".equals(job.status())?new Job(id,"READING",job.created(),client.stage(id,false),null,null):job;
    }

    private JsonNode parse(String raw) {
        try { return json.readTree(raw); } catch(IOException e) { throw new IllegalStateException("Invalid saved syllabus"); }
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(NO_CONTENT)
    void cancel(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id) {
        if(db.update("UPDATE syllabus_imports SET status='CANCELLED',result=NULL WHERE user_id=? AND id=? AND status IN ('READING','REVIEW')",
                Long.parseLong(jwt.getSubject()),id.toString())==1) client.stage(id,true);
    }

    @PostMapping("/{id}/confirm")
    JourneyController.Initialization confirm(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id,
                                             @RequestParam(defaultValue="false") boolean deferPlanning,
                                             @Valid @RequestBody JourneyController.Setup setup) {
        long user=Long.parseLong(jwt.getSubject());
        tx.executeWithoutResult(status->{
            db.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE",Long.class,user);
            var rows=db.queryForList("SELECT result FROM syllabus_imports WHERE user_id=? AND id=? AND status IN ('REVIEW','SAVED') FOR UPDATE",String.class,user,id.toString());
            if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"Review an available import first.");
            var result=parse(rows.get(0));
            var sources=new HashSet<String>();
            for(var s:result.path("subjects")) for(var u:s.path("units")) for(var t:u.path("topics"))
                sources.add(t.path("page").asInt()+":"+t.path("original").asText());
            var ids=new HashSet<String>();
            for(var item:setup.subjects()) {
                var subject=item.subject();
                if(subject.id()!=null && !subject.id().isBlank() && !ids.add(subject.id()))
                    throw new ResponseStatusException(BAD_REQUEST,"A subject was selected twice.");
                if(subject.units().isEmpty()) throw new ResponseStatusException(BAD_REQUEST,"Add at least one unit.");
                for(var unit:subject.units()) {
                    if(unit.topics().isEmpty()) throw new ResponseStatusException(BAD_REQUEST,"Add topics to each unit.");
                    var titles=new HashSet<String>();
                    for(var topic:unit.topics()) {
                        if(!titles.add(topic.title().strip().toLowerCase(java.util.Locale.ROOT)))
                            throw new ResponseStatusException(BAD_REQUEST,"A topic was repeated in this unit.");
                        var d=topic.details();
                        if(d==null || !result.path("fingerprint").asText().equals(d.fingerprint())
                            || (d.page()!=null && !sources.contains(d.page()+":"+d.original())))
                            throw new ResponseStatusException(BAD_REQUEST,"Check the source of each topic.");
                    }
                }
            }
            workspace.setup(user,setup.subjects());
            db.update("UPDATE syllabus_imports SET status='SAVED' WHERE user_id=? AND id=?",user,id.toString());
        });
        if (deferPlanning) return new JourneyController.Initialization(null,null);
        try {
            return new JourneyController.Initialization(jobs.submitFor(user,new PlanningJobs.Input(setup.key(),
                    PlanningClient.Kind.JOURNEY,null,null,null,null,null)),null);
        } catch(ResponseStatusException e) {
            return new JourneyController.Initialization(null,"Syllabus saved. "+e.getReason());
        }
    }
}
