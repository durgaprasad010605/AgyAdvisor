package com.agyadvisor.planning;

import java.util.*;
import static com.agyadvisor.planning.WorkspaceData.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

/** Execution uses confirmed credit only. Bookings never satisfy prerequisites here. */
final class LearningGraph {
    private record Node(String title,int minutes,boolean done,Set<String> parents) {}

    static void validate(Subject subject) {
        var seen=new HashSet<String>();
        for(var unit:subject.units()) for(var t:unit.topics()) {
            if(t.details()!=null) {
                check(t.id(),t.details().requires(),seen);
                check(t.id(),t.details().recommended(),seen);
            }
            if(t.id()!=null && !t.id().isBlank() && !seen.add(t.id()))
                throw new ResponseStatusException(BAD_REQUEST,"Duplicate topic identifier.");
        }
    }

    private static void check(String id,List<String> references,Set<String> seen) {
        if(references==null) return;
        for(String ref:references) if(!seen.contains(ref) || ref.equals(id) || !ref.matches("[1-9][0-9]*"))
            throw new ResponseStatusException(BAD_REQUEST,"Choose an earlier saved topic in this subject as the prerequisite.");
    }

    private static String key(Session s) {
        if(s.activity().isEmpty()) return "";
        return (s.milestoneId()!=null && !s.milestoneId().isEmpty() ? "m"+s.milestoneId() : "s"+s.subjectId())+"#"+s.activity();
    }

    static List<Session> gate(List<Subject> subjects,List<Milestone> milestones,List<Session> sessions) {
        var nodes=new LinkedHashMap<String,Node>();
        for(var s:subjects) for(var unit:s.units()) for(var t:unit.topics()) {
            var parents=new LinkedHashSet<String>();
            if(t.details()!=null && t.details().requires()!=null)
                for(String ref:t.details().requires()) parents.add("s"+s.id()+"#"+ref);
            nodes.put("s"+s.id()+"#"+t.id(),new Node(t.title(),t.details()==null?30:t.details().minutes(),t.complete(),parents));
        }
        for(var m:milestones) {
            String prefix="m"+m.id();
            var parents=new LinkedHashSet<String>();
            if(m.prerequisites()!=null) for(String id:m.prerequisites()) parents.add("m"+id);
            nodes.put(prefix,new Node(m.title(),Integer.MAX_VALUE,"Completed".equals(m.status()),parents));
            var previous=new HashMap<String,String>();
            if(m.lessons()!=null) for(var l:m.lessons()) {
                String id=l.path("activityId").asText("");
                if(id.isEmpty()) continue;
                var deps=new LinkedHashSet<>(parents);
                l.path("requires").forEach(v->deps.add(prefix+"#"+v.asText()));
                String prior=previous.put(l.path("topic").asText(),prefix+"#"+id);
                if(prior!=null) deps.add(prior);
                nodes.put(prefix+"#"+id,new Node(l.path("title").asText(),l.path("minutes").asInt(),"Completed".equals(m.status()),deps));
            }
        }
        var credit=new HashMap<String,Integer>();
        for(var s:sessions) if(s.complete()) credit.merge(key(s),s.credit(),Integer::sum);
        var satisfied=new HashSet<String>();
        for(var entry:nodes.entrySet()) {
            var n=entry.getValue();
            if(n.done() || credit.getOrDefault(entry.getKey(),0)>=n.minutes() && satisfied.containsAll(n.parents()))
                satisfied.add(entry.getKey());
        }
        return sessions.stream().map(s->{
            if(s.complete() || "Cancelled".equals(s.status()) || "Missed".equals(s.status())) return s;
            var node=nodes.get(key(s));
            if(node==null && s.milestoneId()!=null) node=nodes.get("m"+s.milestoneId());
            if(node==null) return s;
            return s.gated(node.parents().stream().filter(id->!satisfied.contains(id))
                    .map(id->nodes.containsKey(id)?nodes.get(id).title():"Removed prerequisite").toList());
        }).toList();
    }
}
