from datetime import timedelta
from difflib import SequenceMatcher
from graphlib import TopologicalSorter
import re

from .schemas import Milestone, ProposedMilestone
from .scheduling import commitments

# (id, skill, objective, minutes)
JAVA = ("java", "Java", "Build a typed Java application with collections and tests", 180)
SQL = ("sql", "SQL", "Design a relational schema and validate representative SQL queries", 150)
API = ("spring", "Spring Boot", "Build a validated Spring Boot API backed by SQL", 240)
WEB = ("web", "HTML and CSS", "Build an accessible responsive interface", 150)
REACT = ("react", "React", "Build a React view with typed data loading and error states", 210)
PYTHON = ("python", "Python", "Build a typed Python program with tests and error handling", 150)
DATA = ("data", "Data Analysis", "Clean a small dataset and explain the result with a reproducible chart", 180)
ML = ("ml", "Machine Learning", "Train and compare a baseline model with held-out validation", 240)
CLOUD = ("cloud", "Cloud Fundamentals", "Plan a least-privilege deployment with documented costs and recovery", 180)
CI = ("ci", "CI/CD", "Create a build pipeline with tests and rollback instructions", 240)
GENERIC = [
    ("programming", "Programming", "Build a small command-line application", 60),
    ("testing", "Automated testing", "Test the application", 60),
    ("delivery", "Git", "Package and demonstrate the application", 60),
]
CURRICULA = {
    "software development": GENERIC,
    "java developer": [JAVA, SQL, API],
    "java full stack developer": [JAVA, SQL, API, WEB, REACT,
        ("integration", "Full Stack Integration", "Connect a typed client to the Java API", 180)],
    "python developer": [PYTHON, ("python-api", "FastAPI", "Build and test a small Python API", 210), SQL],
    "frontend developer": [WEB, ("js", "TypeScript", "Validate interactive UI inputs and asynchronous requests", 180), REACT],
    "backend developer": [JAVA, SQL, API],
    "full stack developer": [WEB, REACT, SQL, ("fullstack", "API Integration", "Integrate a client, API and database", 210)],
    "data analyst": [SQL, DATA, ("dashboard", "Visualization", "Build a dashboard with documented metrics", 150)],
    "data scientist": [PYTHON, DATA, ("statistics", "Statistics", "Explain uncertainty with reproducible statistical analysis", 180), ML],
    "machine learning engineer": [
        PYTHON,
        ("numpy", "NumPy and Pandas", "Transform tabular data and verify each transformation", 210),
        ("math", "Linear Algebra", "Compute projections and interpret matrix operations used in models", 210),
        ("statistics", "Probability and Statistics", "Estimate uncertainty and explain a sampling result", 210),
        ("data", "Data Analysis", "Clean and explore a dataset without leaking validation information", 210),
        ML,
        ("clustering", "Unsupervised Learning", "Compare clustering approaches and report stability", 210),
        ("ml-serving", "Model Serving", "Deploy a reproducible model and check prediction drift", 240),
        ("ml-project", "ML Portfolio", "Publish a reproducible project with error analysis and limitations", 300),
    ],
    "ai engineer": [PYTHON, ML, ("ai-eval", "AI Evaluation", "Measure quality and failure modes on a synthetic evaluation set", 240)],
    "cloud engineer": [CLOUD, ("iac", "Infrastructure as Code", "Describe and validate a reproducible deployment", 210), CI],
    "devops engineer": [("linux", "Linux", "Diagnose a local service and document recovery", 150), CI, CLOUD],
    "cybersecurity analyst": [
        ("inventory", "Asset Inventory", "Build a defensive asset and permissions inventory", 150),
        ("logs", "Security Monitoring", "Classify simulated security alerts from supplied logs", 180),
        ("response", "Incident Response", "Document containment and recovery for a tabletop incident", 180)],
    "software testing engineer": [("test-design", "Test Design", "Derive boundary and acceptance test cases", 120),
        ("test-auto", "Test Automation", "Automate regression checks for an existing feature", 180), CI],
    "android developer": [("kotlin", "Kotlin", "Build and test a Kotlin data model", 150),
        ("android", "Android", "Build an accessible Android screen and preserve state", 210),
        ("android-data", "Android Persistence", "Persist and verify data across activity recreation", 180)],
    "database developer": [SQL, ("indexes", "Database Performance", "Compare query plans before and after adding indexes", 180),
        ("integrity", "Data Integrity", "Verify transaction and foreign-key behavior on synthetic data", 180)],
    "business analyst": [("discovery", "Requirements Analysis", "Elicit and prioritize requirements for a sample workflow", 120),
        ("process", "Process Modeling", "Model the current and proposed workflow with acceptance criteria", 150),
        ("validation", "Acceptance Testing", "Trace each acceptance test back to a requirement", 150)],
    "data engineer": [PYTHON, SQL, ("pipelines", "Data Pipelines", "Build an idempotent local data pipeline with quality checks", 240)],
    "network engineer": [("addressing", "IP Addressing", "Plan and validate a synthetic subnet layout", 150),
        ("routing", "Routing", "Explain packet paths and diagnose a simulated routing fault", 180),
        ("netops", "Network Operations", "Document availability checks and recovery procedures", 180)],
    "database administrator": [SQL, ("backup", "Database Recovery", "Restore a disposable test database and verify its integrity", 210),
        ("monitor", "Database Monitoring", "Measure capacity and prepare a maintenance checklist", 180)],
    "ui/ux designer": [("ux-research", "User Research", "Summarize usability observations for a sample workflow", 120),
        ("design", "Interaction Design", "Prototype an accessible student task flow", 180),
        ("study", "Usability Testing", "Test the prototype and document evidence-based revisions", 180)],
    "it support engineer": [("triage", "Troubleshooting", "Triage sample support tickets from symptoms and evidence", 120),
        ("network", "Networking", "Diagnose a local connectivity problem and record the checks", 150),
        ("runbook", "Support Documentation", "Write a reproducible recovery and escalation runbook", 150)],
}
ALIASES = {"artificial intelligence and machine learning": "machine learning engineer",
           "ai and ml": "machine learning engineer", "ai/ml": "machine learning engineer",
           "ai and machine learning": "machine learning engineer","software developer": "software development", "software engineer": "software development",
           "full-stack developer": "full stack developer", "java backend developer": "backend developer",
           "java full-stack developer": "java full stack developer", "test engineer": "software testing engineer",
           "dba": "database administrator", "ux designer": "ui/ux designer", "ui designer": "ui/ux designer",
           "data pipeline engineer": "data engineer", "qa engineer": "software testing engineer"}


def role_key(value):
    return " ".join(value.lower().strip().replace("–","-").split())


def match_role(value):
    key = role_key(value)
    return ALIASES.get(key,key) if ALIASES.get(key,key) in CURRICULA else None


def related_roles(value):
    query = set(re.findall(r"[a-z]+",role_key(value))) - {"engineer","developer","specialist","junior","senior","and"}
    if not query:
        return []
    ranked = []
    for role, curriculum in CURRICULA.items():
        name = set(re.findall(r"[a-z]+",role))
        skills = set(re.findall(r"[a-z]+"," ".join(item[1].lower() for item in curriculum)))
        score = 3 * len(query & name) + len(query & skills)
        if not score and SequenceMatcher(None, role, role_key(value)).ratio() >= 0.84:
            score = 1
        if score:
            ranked.append((score,role))
    return [role.title() for _,role in sorted(ranked,key=lambda item:(-item[0],item[1]))[:3]]


SKILL_DEPENDENCIES = {"spring":{"java","sql"}, "react":{"web","js"}, "client":{"web"}, "integration":{"spring","react","client"},
                      "ml-serving":{"ml"}, "ai-eval":{"ml"}, "ml":{"python","statistics"}, "pipelines":{"python","sql"}}


def custom_curriculum(skills):
    entries = {entry[0]:entry for curriculum in CURRICULA.values() for entry in curriculum}
    keys = {entry[1].casefold():key for key,entry in entries.items()}
    unknown = [skill for skill in skills if skill.casefold() not in keys]
    if unknown:
        return None,unknown
    selected = {keys[skill.casefold()] for skill in skills}
    while True:
        required = {parent for key in selected for parent in SKILL_DEPENDENCIES.get(key,())} & entries.keys()
        if required <= selected:
            break
        selected.update(required)
    if len(selected)>15:
        return None,["Reduce the number of requested skills"]
    order = TopologicalSorter({key:sorted(SKILL_DEPENDENCIES.get(key,set()) & selected) for key in sorted(selected)})
    return [entries[key] for key in order.static_order()],[]


def learning_order(curriculum):
    # Core foundations and integration have explicit edges. For other role-specific activities keep the curated order.
    known = SKILL_DEPENDENCIES
    keys = {row[0] for row in curriculum}
    dependencies = {}
    previous = None
    for key, *_ in curriculum:
        requirements = known.get(key)
        dependencies[key] = (requirements & keys) if requirements else ({previous} if previous else set())
        previous = key
    order = tuple(TopologicalSorter({key: sorted(value) for key,value in dependencies.items()}).static_order())
    return order, dependencies


def career_direction(career):
    if not career:
        return ""
    if isinstance(career, dict):
        return next((career.get(key) for key in ("role", "goal", "primary") if career.get(key)), "")
    return career.role or career.goal or career.primary or ""


def transition_trigger(request):
    if not any(item.origin == "advisor" for item in request.context.milestones):
        return False
    current = career_direction(request.context.student.career).strip().casefold()
    latest = max((event for event in request.context.open_issues if event.kind == "CAREER_CHANGED"
                  and event.id in request.parameters.event_ids and not event.resolved_at), key=lambda event: event.created_at, default=None)
    if not latest or not isinstance(latest.details.after, dict):
        return False
    previous = career_direction(latest.details.before).strip().casefold()
    updated = career_direction(latest.details.after).strip().casefold()
    return bool(updated and updated == current and updated != previous)


PRACTICE = {
    "java": ["Compare JDK, JRE and JVM, then compile and run a class.", "Model student records with data types and encapsulation.",
             "Use generics and collections to group records, and streams to summarize them.", "Handle invalid input with exceptions and test recovery paths."],
    "sql": ["Model students and assessments with primary and foreign keys.", "Write joins and grouped reports and verify missing-row behavior.",
            "Use a transaction to update related records and test rollback."],
    "spring": ["Inject a service into a REST controller and test the boundary.", "Persist validated requests with Spring Data JPA.",
               "Protect endpoints by role and verify unauthorized requests.", "Test the API against representative database records."],
    "web": ["Build a semantic form with accessible labels and focus states.", "Lay out the form at mobile and desktop sizes using CSS.",
            "Validate client-side inputs with JavaScript and display accessible feedback."],
    "react": ["Build a component that loads records and handles failures.", "Validate a controlled form and exercise loading and empty states.",
              "Test the form and verify keyboard interaction."],
    "integration": ["Connect the browser client to a Java endpoint and verify signed-in flows.", "Run integration tests and document deployment settings.",
                    "Deploy a private demonstration and record a rollback procedure."],
    "python": ["Parse typed records with functions and collections.", "Handle invalid values and write regression tests.", "Package a repeatable data preparation script."],
    "numpy": ["Compare vectorized NumPy operations with a loop.", "Join and aggregate Pandas records with missing values.", "Write checks for shapes, types, and duplicate rows."],
    "math": ["Use NumPy to compute dot products and vector projections.", "Interpret feature matrices and transformations in a small dataset."],
    "statistics": ["Simulate sampling variability and report a confidence interval.", "Compare metrics under class imbalance and explain uncertainty."],
    "data": ["Profile missing values and build exploratory plots.", "Split training and validation data before fitting preprocessing.", "Build a feature transformer and document leakage checks."],
    "ml": ["Train a scikit-learn baseline and a tree model using the same split.", "Compare cross-validation scores and tune one hyperparameter.",
           "Inspect a confusion matrix and document representative errors."],
    "clustering": ["Scale features and compare k-means with a density-based model.", "Evaluate cluster stability and describe limits of interpretation."],
    "ml-serving": ["Persist a trained pipeline and reproduce predictions in a service.", "Validate input features and compare prediction distributions on sample data."],
    "ml-project": ["Record the dataset assumptions and reproducible experiment steps.", "Present metrics, failure cases and deployment tradeoffs in a portfolio review."],
}


def role_curriculum(direction):
    """Apply supported preferences without changing the student's saved direction."""
    role, _, stack = direction.partition(" | ")
    base = match_role(role)
    if not stack:
        return CURRICULA.get(base)
    if base != "java full stack developer":
        return None
    tools = {item.strip().casefold() for item in stack.split(",") if item.strip()}
    clients = tools & {"react", "angular", "vue"}
    databases = tools & {"mysql", "postgresql", "mongodb"}
    if len(clients) > 1 or len(databases) > 1 or tools - clients - databases - {"java", "spring boot", "typescript"}:
        return None  # Let the provider handle custom tools instead of silently dropping them.
    frontend = next(iter(clients), "react").title()
    database = {"mysql":"MySQL", "postgresql":"PostgreSQL", "mongodb":"MongoDB"}.get(next(iter(databases), ""))
    rows = {row[0]: row for row in CURRICULA[base]}
    if database:
        if database == "MongoDB":
            rows["sql"] = ("sql", "MongoDB", "Compare SQL tables with MongoDB documents and query an indexed collection", 180)
            rows["spring"] = ("spring", "Spring Boot", "Build a Spring Boot REST API with Spring Data MongoDB", 240)
        else:
            rows["sql"] = ("sql", database, f"Design a {database} schema and validate SQL joins and transactions", 150)
            rows["spring"] = ("spring", "Spring Boot", f"Persist a Spring Boot REST API in {database} using JPA", 240)
    if frontend != "React" or "typescript" in tools:
        language = " with TypeScript" if "typescript" in tools else ""
        rows["react"] = ("client", frontend, f"Create a {frontend} view{language} that handles loading and API errors", 210)
    return list(rows.values())


def curated_roadmap(direction, request, today, target, transition=False, curriculum=None):
    if curriculum is None:
        curriculum = role_curriculum(direction)
    if not curriculum:
        return None
    skills = request.context.student.skills
    advanced = {skill.name.casefold() for skill in skills.items if skill.proficiency == "ADVANCED"} if skills else set()
    previous = {item.title.casefold(): item for item in request.context.milestones
                if item.status == "Completed" or transition and item.origin == "advisor"}
    span = (target - today).days + 1
    milestones = []
    retained = set()
    dependency_ids = {}
    order, dependencies = learning_order(curriculum)
    entries = {row[0]:row for row in curriculum}
    for index, key in enumerate(order):
        _, skill, title, effort = entries[key]
        prerequisite = [dependency_ids[parent] for parent in sorted(dependencies[key]) if dependency_ids.get(parent)]
        existing = previous.get(title.casefold())
        if existing and skill.casefold() in {name.casefold() for name in existing.skills}:
            retained.add(existing.id)
            dependency_ids[key] = None if existing.status == "Completed" else existing.id
            continue
        first = today + timedelta(days=index * span // len(curriculum))
        last = today + timedelta(days=max(index * span // len(curriculum), (index + 1) * span // len(curriculum) - 1))
        assess = skill.casefold() in advanced
        activities = PRACTICE.get(key, [title, "Validate the result and record findings."])
        if key in {"sql", "spring"} and "MongoDB" in title:
            activities = [title, "Test document validation and verify the stored values."]
        milestone = ProposedMilestone(id=f"curated-{key}", title=title, description=title, skills=[skill],
            estimated_minutes=max(30, effort // 2) if assess else effort, earliest_date=first, latest_date=last,
            priority="Normal", prerequisites=prerequisite,
            activities=activities,
            criteria=["Demonstrate the stated objective and record one reproducible check."],
            explanation="Assessment estimate for a self-reported advanced skill." if assess else "Curated learning effort estimate.")
        milestones.append(milestone)
        dependency_ids[key] = milestone.id
    return milestones, retained


def retirement_candidates(request, retained):
    context = request.context
    active = {slot.id for slot in commitments(context) if slot.start >= context.generated_at}
    protected = {session.milestone_id for session in context.sessions
                 if session.milestone_id and (session.status == "In progress" or
                     session.id in active and session.status == "Scheduled" and
                     (session.task_id or session.source == "manual" or session.id in request.parameters.locked_session_ids))}
    candidates = {item.id for item in context.milestones if item.origin == "advisor" and item.status != "Completed"}
    keep = set(retained) | protected | ({item.id for item in context.milestones} - candidates)
    while True:
        dependencies = {required for item in context.milestones if item.id in keep for required in item.prerequisites}
        if dependencies <= keep:
            return candidates - keep
        keep.update(dependencies)


def transition_cancellations(request, retired):
    active = {slot.id for slot in commitments(request.context) if slot.start >= request.context.generated_at}
    return {session.id for session in request.context.sessions if session.milestone_id in retired and session.id in active
            and session.status == "Scheduled" and not session.complete and session.source == "advisor"
            and session.id not in request.parameters.locked_session_ids}


def journey_context(request, proposed, retired=()):
    milestones = [Milestone(id=item.id, title=item.title, objective=item.description, skills=item.skills,
                            effort=item.estimated_minutes, status="Upcoming", date=item.latest_date,
                            criteria=item.criteria, lessons=item.lessons, practice=item.activities, prerequisites=item.prerequisites, earliest=item.earliest_date)
                  for item in proposed]
    return request.model_copy(update={"context": request.context.model_copy(update={
        "milestones": [*(item for item in request.context.milestones if item.id not in retired), *milestones]})})

