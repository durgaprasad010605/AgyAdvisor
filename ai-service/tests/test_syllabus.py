import pytest
from app.syllabus import extract


def pdf(*pages):
    objects = ["<< /Type /Catalog /Pages 2 0 R >>",
               "<< /Type /Pages /Kids ["+" ".join(f"{4+i*2} 0 R" for i in range(len(pages)))+f"] /Count {len(pages)} >>",
               "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    for i, page in enumerate(pages):
        body = "BT /F1 12 Tf 40 750 Td 20 TL "+" ".join(f"({row}) Tj T*" for row in page.splitlines())+" ET"
        objects.extend(["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >>"
                        f" /Contents {5+i*2} 0 R >>", f"<< /Length {len(body)} >>\nstream\n{body}\nendstream"])
    data = "%PDF-1.4\n"
    offsets = ["0000000000 65535 f "]
    for i, value in enumerate(objects, 1):
        offsets.append(f"{len(data):010} 00000 n ")
        data += f"{i} 0 obj\n{value}\nendobj\n"
    return (data+f"xref\n0 {len(offsets)}\n"+"\n".join(offsets)+
            f"\ntrailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{len(data)}\n%%EOF\n").encode()


def course(i):
    return f"CS{100+i} Computing {i}\nUnit I: Basics\nVariables, Expressions, Operators\nUnit II: Collections\nLists; Sets\nReferences\nIgnore this"


@pytest.mark.parametrize("size", [1,6,48])
def test_regulation(size):
    pages = [f"Semester {i//6+1}\n"+course(i) for i in range(size)]
    result = extract(pdf(*pages), 60, lambda _: None)
    assert len(result["subjects"]) == size
    for i, subject in enumerate(result["subjects"]):
        assert subject["semester"] == str(i//6+1)
        assert len(subject["units"]) == 2
        topics = [t for u in subject["units"] for t in u["topics"]]
        assert len(topics) == 5
        assert all(t["title"] == t["original"] and t["title"] in pages[t["page"]-1] for t in topics)


def test_revision_scan_and_limits():
    def read(*pages):
        return extract(pdf(*pages), 1, lambda _: None)
    assert read("")["warnings"]
    before = read(course(1))
    assert before["fingerprint"] == read(course(1))["fingerprint"]
    assert before["fingerprint"] != read(course(1).replace("Sets","Maps"))["fingerprint"]
    assert read(course(1).replace("Sets","Lists"))["warnings"]
    with pytest.raises(ValueError):
        read("a","b")
    with pytest.raises(ValueError):
        extract(b"not pdf", 2, lambda _: None)


def test_actual_image_only_pdf_without_ocr(monkeypatch):
    from io import BytesIO
    from PIL import Image, ImageDraw
    import app.syllabus as reader
    monkeypatch.setattr(reader.shutil,"which",lambda _:None)
    monkeypatch.setenv("ProgramFiles","missing-ocr-directory")
    image = Image.new("RGB",(500,600),"white")
    ImageDraw.Draw(image).text((20,20),"CS101 Computing Unit I Variables",fill="black")
    stream = BytesIO()
    image.save(stream,format="PDF")
    result = extract(stream.getvalue(),2,lambda _:None)
    assert not result["subjects"]
    assert any("Tesseract" in warning for warning in result["warnings"])


def test_regulation_shared_code_and_wrapped_titles():
    from app.syllabus import parse
    header = "B.Tech - CSE R23 Regulation\n"
    result = parse([
        header + "III B.Tech I Semester\n23A05503 COMPILERS L T P C\nUnit-I: Parsing 12 Hrs\nParse\ntrees, Grammars",
        header + "23A05503\nQUANTUM TECHNOLOGIES\nAND APPLICATIONS\nL T P C\nUNIT \u2013 I 9 Hrs\nQubits, Measurement",
        header + "Unit 2: Computing\nSuperposition\nTextbooks:\nIgnore"])
    first, second = result["subjects"]
    assert not result["warnings"]
    assert first["code"] == second["code"] == "23A05503"
    assert first["semester"] == second["semester"] == "5"
    assert second["title"] == "QUANTUM TECHNOLOGIES AND APPLICATIONS"
    assert [t["title"] for t in first["units"][0]["topics"]] == ["Parse trees", "Grammars"]
    assert [u["page"] for u in second["units"]] == [2, 3]


def test_page_boundaries_and_two_digit_unit_numbers():
    from app.syllabus import parse
    result = parse(["CS301 Databases\nCredits: 4",
                    "Unit 09: Keys\nConstraints\nModule 10: Queries\nJoins\nReferences\nIgnore",
                    "Semester IV\nCS402 Networks\nUnit 1: Routing\nPaths\nCS403 Missing"])
    first,second = result["subjects"]
    assert (first["page"],first["endPage"],first["credits"]) == (1,2,"4")
    assert [u["number"] for u in first["units"]] == ["09","10"]
    assert second["credits"] is None
    assert any("without units" in warning for warning in result["warnings"])


def test_isolated_reader():
    import asyncio
    from app.pdf_worker import read_document
    assert asyncio.run(read_document(pdf(course(0)), {}))["subjects"][0]["code"] == "CS100"


def test_combined_topic_slices_and_credit():
    from tests.scenarios import request_data, Request, existing_session, NEXT
    from app.scheduling import subject_workload
    data = request_data(endDate=NEXT)
    c = data["context"]
    c["subjects"][0].update(units=[dict(id="u", title="Queries", topics=[
        dict(id=str(i), title=title, complete=False, details=dict(minutes=30))
        for i,title in enumerate(["Joins","Indexes","Transactions"])])],
        requirement=dict(days=1,minutes=60,target=NEXT))
    def run():
        return subject_workload(Request.model_validate(data).context)
    work, reports = run()
    assert work[0].activity_ids == ("0","1")
    assert reports[0]["shortfallMinutes"] == 30
    c["sessions"] = [
        existing_session(status="Completed",subjectId="7",category="Academic",actualMinutes=20,planningSource="subject:7#0"),
        existing_session("s2",start=570,end=600,subjectId="7",category="Academic",planningSource="subject:7#1")]
    makeup, _ = run()
    assert makeup[0].activity_ids == ("0",)
    assert makeup[0].lesson_minutes == (10,)


def test_unscheduled_topics_distinguish_missing_time_from_missing_days():
    import asyncio
    from app.config import Settings
    from app.workflow import Workflows
    from tests.scenarios import request_data, Request, NEXT
    data = request_data(endDate=NEXT)
    data["context"]["tasks"] = []
    data["context"]["subjects"][0].update(
        units=[dict(id="u",title="Database queries",topics=[
            dict(id=str(i),title=name,complete=False,details=dict(minutes=45))
            for i,name in enumerate(["Joins","Indexes","Transactions"])])],
        requirement=dict(days=1,minutes=90,target=NEXT))
    result = asyncio.run(Workflows(None,Settings()).run("study_plan",Request.model_validate(data)))
    assert result.outcome == "infeasible"
    assert any("Joins (45 min)" in warning and "Indexes (45 min)" in warning for warning in result.warnings)
    assert any("Add 1 study day at 90" in warning and "Transactions" in warning for warning in result.warnings)


@pytest.mark.parametrize("goal",["MERN Stack","Python Full Stack | Django, Vue, MySQL","AI Engineer","Technical Writer"])
def test_competency_evidence_and_estimates(goal):
    from app.curriculum import requirements, missing, expand
    from app.workflow import RoadmapDraft
    from app.llm import ServiceError
    from tests.test_providers import course
    plan = course()
    assert missing(plan,goal)
    groups,curated = requirements(goal)
    assert curated == (goal!="Technical Writer")
    for t,rule in zip([t for p in plan.phases for t in p.topics],groups):
        t.concepts += [rule.split("|")[0].replace("\\","")]
    assert not missing(plan,goal)
    payload = dict(direction=goal,earliestDate="2031-01-06",targetDate="2031-04-05",capacity=[90]*90)
    proposal = expand(plan,payload,RoadmapDraft)
    assert all(sum(l.minutes for l in m.lessons)==m.estimated_minutes for m in proposal.milestones)
    with pytest.raises(ServiceError) as failure:
        expand(plan,dict(payload,capacity=[15]),RoadmapDraft)
    assert failure.value.code=="roadmap_capacity"


def test_assisted_layout_accepts_source_indices_only():
    import asyncio
    from app.pdf_worker import assist_review, Layout
    from unittest.mock import AsyncMock
    from app.syllabus import parse
    data = parse(["Theory of computation\nAutomata\nRegular languages"])
    manager = AsyncMock()
    manager.generate.return_value = Layout(subject=0,units=[dict(heading=1,topics=[10])])
    asyncio.run(assist_review(data,manager))
    assert not data["subjects"]
    manager.generate.return_value = Layout(subject=0,units=[dict(heading=1,topics=[2])])
    asyncio.run(assist_review(data,manager))
    assert data["subjects"][0]["units"][0]["topics"][0]["original"]=="Regular languages"


def test_subtopics_and_sequence_check():
    result=extract(pdf("CS101 Storage\nCredits: 3\nUnit I: Basics\nTrees (AVL, B-tree)\nUnit III: Keys\nIndexes"),1,lambda _:None)
    assert result["subjects"][0]["credits"]=="3"
    assert result["subjects"][0]["units"][0]["topics"][0]["subtopics"]==["AVL","B-tree"]
    assert any("order" in w for w in result["warnings"])


def test_supplement_is_bounded_and_respects_selected_stack():
    from app.curriculum import requirements, missing, supplement, validate
    from tests.test_providers import course
    goal="Java Full Stack Developer | Angular, Spring Boot, MySQL"
    plan=course()
    assert supplement(plan, goal) is plan
    topics=[t for p in plan.phases for t in p.topics]
    for topic,rule in zip(topics,requirements(goal)[0]):
        if rule not in {"Git","collections|ArrayList|HashMap","exception|error handling"}:
            topic.concepts.append(rule.split("|")[0].replace("\\b",""))
    assert len(missing(plan,goal))==3
    enriched=supplement(plan,goal)
    validate(enriched,goal)
    assert len(missing(plan,goal))==3
    assert not missing(enriched,goal)
    topics[0].concepts.append("React")
    assert supplement(plan,goal) is plan
