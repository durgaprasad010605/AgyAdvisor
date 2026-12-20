import asyncio
import pytest
from app.config import Settings
from app.dependencies import Dependencies
from app.schemas import Request
from app.verification import verify
from app.workflow import Workflows
from .scenarios import DAY,NEXT,event,existing_session,request_data


def scenario(state="Missed"):
    raw=request_data(endDate=NEXT,eventIds=["i1"])
    c=raw["context"]
    c["tasks"]=[]
    c["student"]["availability"].update(days={"MONDAY":120,"TUESDAY":120},windows={},breakMinutes=0)
    labels=["Classes","Objects","Constructors","HTML"]
    edges=[[],["a"],["a","b","b"],[]]
    activities=[dict(activityId=k,title=labels[i],topic=labels[i],module="Java" if i<3 else "Frontend",
                     phase="Full Stack",subtopic=labels[i],exercise="Write a working example",objective="Explain the example",
                     outcome="A tested example",criteria="Pass two tests",minutes=30,concepts=["Syntax","Practice"],requires=edges[i])
                for i,k in enumerate("abcd")]
    c["milestones"]=[dict(id="m",status="Current",title="Full Stack",skills=["Java"],practice=labels,
                           lessons=activities,effort=120)]
    c["sessions"]=[existing_session(id=k,day="2031-01-05" if i==0 else NEXT,start=540+i*30,end=570+i*30,
                    title=labels[i],milestoneId="m",category="Career",source="advisor",
                    status=state if i==0 else "Scheduled",planningSource="milestone:m#"+k) for i,k in enumerate("abcd")]
    if state=="Completed":
        c["sessions"][0].update(complete=True,actualMinutes=12,partial=True,feedback={"known":["Syntax"]})
    c["openIssues"]=[event(sessionId="a",kind={"Missed":"MISSED_SESSION","Completed":"PARTIAL_SESSION"}.get(state,"SESSION_CANCELLED"))]
    return Request.model_validate(raw)


@pytest.mark.parametrize(("state","minutes"),[("Missed",30),("Completed",18),("Needs revision",30),("Deferred",30)])
def test_rebuilds_chain_but_preserves_independent_booking(state,minutes):
    request=scenario(state)
    result=asyncio.run(Workflows(None,Settings()).run("replan",request))
    assert result.verification.valid, result
    changes=result.proposal.changes
    assert {c.source_session_id for c in changes if c.operation=="CANCEL"}=={"b","c"}
    additions=[c.session for c in changes if c.operation=="ADD"]
    assert [s.activity_id for s in additions]==sorted(s.activity_id for s in additions)
    assert [sum(s.planned_minutes for s in additions if s.activity_id==k) for k in "abcd"]==[minutes,30,30,0]
    if state=="Completed":
        assert "Syntax" in additions[0].explanation
    if state=="Needs revision":
        assert "simpler example" in additions[0].explanation
    changed=result.proposal.model_copy(deep=True)
    changed.changes=[c for c in changed.changes if not c.session or c.session.activity_id!="a"]
    issues=verify(request,changed).violations
    assert any(v.rule=="activity_dependency" for v in issues)


@pytest.mark.parametrize("edges", [["a"],["z"],["c"]])
def test_missing_self_and_cyclic_edges_are_rejected(edges):
    req=scenario()
    req.context.milestones[0].lessons[0].requires=edges
    assert Dependencies(req.context).invalid
    result=asyncio.run(Workflows(None,Settings()).run("replan",req))
    assert not result.proposal


def test_unconfirmed_locked_and_manual_bookings_are_not_released():
    req=scenario()
    req.parameters.locked_session_ids=["b"]
    req.context.sessions[2].source="manual"
    assert not Dependencies(req.context).release(req)
    req.context.open_issues=[]
    assert not Dependencies(req.context).disrupted(req)


def test_academic_dependencies_and_recommendations():
    raw=request_data(endDate=NEXT)
    raw["context"]["subjects"][0]["units"]=[dict(id="u",title="SQL",topics=[
        dict(id="a",title="Keys",complete=False),
        dict(id="b",title="Joins",complete=False,details=dict(minutes=30,requires=["a"])),
        dict(id="c",title="Indexes",complete=False,details=dict(minutes=30,recommended=["a"]))])]
    graph=Dependencies(Request.model_validate(raw).context)
    assert not graph.invalid
    assert graph.descendants({("s7","a")})=={("s7","b")}


def test_syllabus_removal_preserves_independent_and_completed_sessions():
    raw=request_data(endDate=NEXT,eventIds=["i1"])
    c=raw["context"]
    c["tasks"]=[]
    c["subjects"][0]["units"]=[dict(id="u",title="SQL",topics=[dict(id="a",title="Keys",complete=False)])]
    c["openIssues"]=[event(kind="SUBJECT_REQUIREMENTS",details={"title":"SQL","after":"7"})]
    c["sessions"]=[existing_session(id=k,day=NEXT,subjectId="7",source="advisor",planningSource="topic:"+k,
                    start=540+i*30,end=570+i*30,status="Completed" if k=="c" else "Scheduled",complete=k=="c")
                   for i,k in enumerate("abc")]
    req=Request.model_validate(raw)
    result=asyncio.run(Workflows(None,Settings()).run("replan",req))
    assert result.verification.valid
    assert [(change.operation,change.source_session_id) for change in result.proposal.changes]==[("CANCEL","b")]


def test_shared_study_suggests_reuse_without_double_credit():
    from app.schemas import Unit
    req=scenario()
    req.context.subjects[0].units=[Unit.model_validate(dict(id="u",title="Programming",topics=[
        dict(id="t",title="Classes",complete=True,details=dict(minutes=30,subtopics=["Syntax","Practice"]))]))]
    graph=Dependencies(req.context)
    assert graph.confirmed["s7","t"]==30 and graph.confirmed["mm","a"]==0
    result=asyncio.run(Workflows(None,Settings()).run("replan",req))
    additions=[c.session for c in result.proposal.changes if c.session and c.session.activity_id=="a"]
    assert "Databases" in additions[0].explanation
    assert sum(s.planned_minutes for s in additions)==30
    req.context.subjects[0].units[0].topics[0].details.subtopics=["Other"]
    assert not Dependencies(req.context).shared
