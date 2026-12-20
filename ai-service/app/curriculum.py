"""Generate content once. Derive ordered, dated, assessable activities locally."""
import logging
import re
from datetime import date, timedelta
from hashlib import sha256

from pydantic import Field

from .llm import ServiceError
from .schemas import LearningActivity, Model, ProposedMilestone, Title

PROMPT = """Return JSON for an ordered course for direction. Personalize to known skills, education and available time.
Produce 7-8 distinct prerequisite-ordered phases, each with 3-4 distinct topics across two modules.
Begin at the student's current level, skip demonstrated basics. Cover the full role through applied projects,
testing and deployment where appropriate. Use industry-standard names, explicitly name required technologies.
Each topic needs 3-5 concrete subtopics in concepts, a distinct hands-on exercise creating an artifact and an
observable acceptance check. Keep phrases short (under 12 words), no URLs. Avoid unrelated prior goals.
For each topic list only essential earlier topic names in this phase under prerequisites. Copy names exactly.
Separate independent topics; use [] when no dependency exists. Use this exact shape: {"phases":[{"name":"phase name","topics":[{"module":"module name",
"name":"specific topic","concepts":["concept one","concept two","concept three"],
"prerequisites":[],"exercise":"imperative project task","check":"measurable test"}]}]}"""


class Topic(Model):
    prerequisites: list[Title] = Field(default_factory=list,max_length=5)
    module: Title
    name: Title
    concepts: list[Title] = Field(min_length=2, max_length=5)
    exercise: Title
    check: Title


class Phase(Model):
    name: Title
    topics: list[Topic] = Field(min_length=2, max_length=6)


class Course(Model):
    phases: list[Phase] = Field(min_length=6, max_length=10)


def reject(path):
    logging.getLogger(__name__).warning("course_validation field=%s", path)
    raise ServiceError(502, "invalid_provider_response", "Review the generated course content.")



# Each group lists accepted evidence for one essential competency.
WEB = ["REST|HTTP API", "auth|security|JWT", "test|JUnit|Jest", "deploy|Docker", "integration|integrate|full.stack|end.to.end"]
ML = ["Python", "NumPy|numerical", "Pandas|data manipulation", "statistic|variance",
      "probability|distribution", "linear algebra|matrix|vector", "preprocess|cleaning|scaling",
      "feature", "regression|classification|supervised learning", "cluster|unsupervised|PCA",
      "evaluation|metrics|accuracy|precision|validation", "scikit|sklearn|PyTorch|TensorFlow", "deploy|serving|inference"]
JAVA = [r"\bJava\b", "OOP|object.oriented|inheritance|polymorphism", "collections|ArrayList|HashMap",
        "exception|error handling", "SQL", "Spring Boot", "JPA|Hibernate|JDBC", "Git", "project|capstone|portfolio"]


def requirements(direction):
    role, _, stack = direction.casefold().partition(" | ")
    selected = [x.strip() for x in stack.split(",") if x.strip()]
    required = []
    if re.search(r"machine learning|artificial intelligence|\b(ai|ml|aiml)\b", role):
        required = ML.copy()
    elif re.search(r"\bme[rva]n\b", role):
        required = WEB + ["JavaScript|ES6", {"r":"React","a":"Angular","v":"Vue"}[re.search(r"me([rva])n",role)[1]],
                          "Node", "Express", "Mongo"]
    elif "full stack" in role or "full-stack" in role:
        ui = next((x for x in selected if x in {"react","angular","vue","next.js","svelte"}),None)
        required = WEB + [ui or "React|Angular|Vue|JavaScript|TypeScript|Next.js|HTML|Svelte"]
        if "java" in role and "javascript" not in role:
            required += JAVA
        elif "python" in role and not any(x in selected for x in ("django","fastapi")):
            required += ["Python", "Django|FastAPI"]
    if "django" in role or "django" in selected:
        required += ["Python","Django","OOP|class|object.oriented","routing|URL","view","model","ORM",
                     "migration","form|serializ","auth","database|SQL","test","deploy|Docker"]
    if "fastapi" in role or "fastapi" in selected:
        required += ["Python","FastAPI","Pydantic","async","route|endpoint","auth|JWT","SQL|database","test","deploy|Docker"]
    curated = bool(required)
    if not required:
        words = [w for w in re.findall(r"[\w+#]+", role) if w not in
                 {"the","a","an","and","in","developer","engineer","specialist","professional","senior","junior","custom"}]
        if words:
            required = ["|".join(map(re.escape, words))]
    return list(dict.fromkeys(required+[re.escape(x) for x in selected])), curated


def brief(direction):
    rules, curated = requirements(direction)
    if not curated:
        return " Propose competencies through phase names and include a testable portfolio project."
    if "Spring Boot" in rules:
        return (" Name all mandatory competencies in concepts, including Git, Java collections, exception handling,"
                " OOP, SQL joins, Spring Boot REST, JPA, authentication, integration testing, Docker deployment,"
                " and capstone project. Use exactly the frontend and database requested in direction.")
    return " Every required competency in the data must appear in topic names or concepts. Include a portfolio project."


def missing(course, goal):
    evidence = " ".join(" ".join([t.module, t.name, *t.concepts, t.exercise, t.check]) for p in course.phases for t in p.topics)
    if not requirements(goal)[1]:
        evidence += " " + " ".join(p.name for p in course.phases)
    gaps = [group for group in requirements(goal)[0] if not re.search(group, evidence, re.I)]
    for choices in (("django","fastapi"),("react","angular","vue")):
        chosen = [x for x in choices if re.search(r"\b"+x+r"\b", goal, re.I)]
        if chosen and any(re.search(r"\b"+x+r"\b",evidence,re.I) for x in choices if x not in chosen):
            gaps.append("conflicting framework")
    if re.search(r"\bme[rva]n\b",goal,re.I) and re.search(r"spring boot|hibernate|\bJPA\b",evidence,re.I):
        gaps.append("unrelated backend")
    return gaps


# Small assessed labs fill isolated competency gaps, never a missing domain or conflicting stack.
# Position is the preferred fraction of the ordered inventory where the lab becomes useful.
LABS = {
    JAVA[1]: (0, "OOP design", ["interfaces","composition","polymorphism"], "Refactor one class behind an interface", "Substitute two implementations without changing the caller"),
    JAVA[2]: (.12,"Java collections",["List","Set","Map","generics"],"Index unique records by identifier","Repeated identifiers do not increase the index size"),
    JAVA[3]: (.18,"Exception handling",["checked exceptions","try with resources","validation"],"Read a file with an invalid row","Report the row and close the stream"),
    JAVA[4]: (.28,"SQL joins",["primary key","foreign key","left join","indexes"],"Query customers with and without orders","Each customer appears with the correct order count"),
    JAVA[6]: (.45,"JPA persistence",["entity mapping","repositories","transaction rollback"],"Implement a transactional update across two entities","A failed second update rolls back both writes"),
    JAVA[7]: (0,"Git collaboration",["branches","commits","merge conflicts"],"Resolve conflicting changes in two branches","Both changes remain after the merge"),
    JAVA[8]: (1,"Portfolio capstone",["user stories","acceptance tests","release notes"],"Package a working end to end feature","A reviewer can reproduce the demo from the README"),
    WEB[0]: (.45,"REST contracts",["HTTP methods","status codes","JSON"],"Specify create and read operations","A created record is retrievable by its returned identifier"),
    WEB[1]: (.65,"Authentication and roles",["identity","sessions","permissions"],"Restrict a profile page to its owner","Test signed-out, owner and non-owner access"),
    WEB[2]: (.75,"Automated testing",["fixtures","assertions","boundary cases"],"Test validation with valid and invalid inputs","The suite detects a removed validation rule"),
    WEB[3]: (.95,"Docker deployment",["image","runtime configuration","health check"],"Run the project in a local container","A clean startup passes the health check"),
    WEB[4]: (.85,"Full stack integration",["API contract","client state","persistence"],"Submit a form and reload the saved record","A reload preserves valid edits and reports validation errors"),
    "mysql": (.3,"MySQL schema design",["constraints","InnoDB","EXPLAIN"],"Index a filtered MySQL query","Compare execution plans before and after indexing"),
}


def supplement(course, goal):
    gaps = missing(course,goal)
    if not gaps or len(gaps)>4 or not all(g in LABS for g in gaps):
        return course
    if not requirements(goal)[1]:
        return course
    revised = course.model_copy(deep=True)
    for gap in gaps:
        position,name,concepts,exercise,check = LABS[gap]
        index = round(position*(len(revised.phases)-1))
        phase = revised.phases[index]
        if len(phase.topics)>=6:
            return course
        topic = Topic(module="Supplementary lab",name=name,concepts=concepts,exercise=exercise,check=check)
        phase.topics.append(topic)
    return revised


def validate(course, goal, skills=()):
    advanced = {s["name"].strip().casefold() for s in skills if s["proficiency"]=="ADVANCED"}
    names, exercises = set(), set()
    content = course.model_dump_json().casefold()
    goal = goal.casefold()
    for i, phase in enumerate(course.phases):
        if phase.name.casefold() in names:
            reject(f"phases.{i}.name")
        names.add(phase.name.casefold())
        earlier = set()
        for j, t in enumerate(phase.topics):
            if not {v.casefold() for v in t.prerequisites} <= earlier:
                reject("topics.prerequisites")
            earlier.add(t.name.casefold())
            path = f"phases.{i}.topics.{j}"
            name = t.name.casefold()
            if any(name in {f"intro to {s}", f"introduction to {s}", f"{s} basics", f"{s} installation"} for s in advanced):
                reject(path + ".proficiency")
            if name in names or len(t.name) > 110 or len(t.exercise.split()) < 3 or len(t.check.split()) < 3:
                reject(path)
            if t.exercise.casefold() in exercises or len(set(map(str.casefold,t.concepts))) < 2:
                reject(path + ".exercise")
            names.add(name)
            exercises.add(t.exercise.casefold())
    if len(exercises) < 18 or re.search(r"https?://", content):
        reject("phases.coverage")
    if missing(course, goal):
        reject("phases.competencies")
    if "NumPy|numerical" in requirements(goal)[0] and re.search(r"spring boot|react\.js|java full stack|angularjs|css grid", content):
        reject("phases.unrelated")


def expand(course, payload, output):
    course = supplement(course,payload["direction"])
    validate(course, payload["direction"],payload.get("skills",[]))
    start, target = (date.fromisoformat(payload[k]) for k in ("earliestDate","targetDate"))
    capacity = payload["capacity"]
    total = sum(capacity)
    skills = {s["name"].lower():s["proficiency"] for s in payload.get("skills",[])}
    batches = []
    for p in course.phases:
        lessons = []
        terminal = {}
        for t in p.topics:
            first = len(lessons)
            key = sha256("|".join([payload["direction"],p.name,t.module,t.name]).casefold().encode()).hexdigest()[:24]
            base = dict(phase=p.name, module=t.module, topic=t.name, concepts=t.concepts)
            familiar = any(v in ("INTERMEDIATE","ADVANCED") and k in t.name.lower() for k,v in skills.items())
            project = bool(re.search(r"project|deploy|integrat|capstone|portfolio|pipeline",t.name+" "+t.exercise,re.I))
            groups = [t.concepts] if familiar else [t.concepts[i:i+2] for i in range(0,len(t.concepts),2)]
            for i, group in enumerate(groups):
                focus = " and ".join(group)
                lessons.append(LearningActivity(**base,activity_id=f"{key}-study-{i}", minutes=15 if familiar else 15*len(group),
                    title=t.name if not i else f"{t.name} · {i+1}: {group[0]}"[:160], subtopic=group[0],
                    objective=f"Explain how {focus} applies to {t.name}."[:160],
                    exercise=f"Annotate a worked example of {focus}."[:160],
                    outcome=f"Worked example of {t.name}", criteria=f"Predict the result after changing an input to {focus}."[:160]))
            lessons.append(LearningActivity(**base,activity_id=key+"-practice",minutes=90 if project else 30+15*(len(t.concepts)>3),
                title=("Project: " if project else "Practice: ")+t.name,subtopic=t.concepts[-1],
                objective=t.exercise,exercise=t.exercise,outcome=t.check,criteria=t.check))
            if project or len(t.concepts)>=4:
                lessons.append(LearningActivity(**base,activity_id=key+"-review",minutes=30 if project else 15,
                    title=f"Review: {t.name}",subtopic=t.concepts[-1],objective=t.check,
                    exercise=f"Retest with an unseen case. {t.check}"[:160],
                    outcome=f"Evidence for {t.name} and a corrected example",criteria=t.check))
            # The exercise uses all study groups. A review follows the exercise.
            lessons[first].requires = list(dict.fromkeys(terminal[n.casefold()] for n in t.prerequisites))
            for index in range(first+1,len(lessons)):
                lessons[index].requires = [lessons[index-1].activity_id]
            terminal[t.name.casefold()] = lessons[-1].activity_id
        batches.append(lessons)
    effort = [sum(x.minutes for x in batch) for batch in batches]
    required = sum(effort)
    if required > total:
        extra = (required-total)*7//max(1,payload.get("weeklyMinutes",sum(capacity[:7])))+1
        raise ServiceError(422,"roadmap_capacity",
            f"This path needs {required} minutes. {total} available. Extend by about {extra} days or increase career time.")
    milestones = []
    used = 0
    for i,(p, lessons) in enumerate(zip(course.phases,batches)):
        used += effort[i]
        boundary = min(total*used//required,used*5//4+sum(capacity[:2]))
        index, available = 0, capacity[0]
        while available < boundary:
            index += 1
            available += capacity[index]
        end = target if used == required else date.fromisoformat(payload["earliestDate"])+timedelta(days=index)
        prerequisites = [f"phase-{i}"] if i else []
        if i>1 and any(l.title.startswith("Project:") for l in lessons):
            prerequisites.append("phase-1")
        milestones.append(ProposedMilestone(id=f"phase-{i+1}", title=p.name,
            description=f"Apply {p.name} through worked examples and practical assessments."[:160],
            skills=list(dict.fromkeys(t.name[:80] for t in p.topics)), prerequisites=prerequisites,
            estimated_minutes=effort[i], earliest_date=start, latest_date=end, priority="Normal",
            criteria=[t.check for t in p.topics], lessons=lessons,
            explanation="Complete each practical check before moving to the next phase."))
        start = end
    curated = requirements(payload["direction"])[1]
    labs = [t.name for p in course.phases for t in p.topics if t.module=="Supplementary lab"]
    assumptions = ["Local competency labs added: "+", ".join(labs)] if labs else []
    return output(milestones=milestones, explanation="Work through the concepts, then demonstrate each skill in practice.",
                  assumptions=assumptions, warnings=[] if curated else ["Proposed competency outline. No curated coverage standard for this role."])
