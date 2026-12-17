"""Console-only evaluation on a frozen synthetic context and held-out English sentences."""

from collections import Counter
from datetime import timedelta
import json
from statistics import median
from time import perf_counter

from app.language import interpret
from app.schemas import Request
from .scenarios import DAY, NEXT, existing_session, request_data

CASES = [
    ("Unavailable from 18:30 until 20:15 next Tuesday", [
        {"kind":"commitment","date":NEXT,"start":1110,"end":1215}]),
    ("The next three days I'm busy between 7 PM and 8 PM", [
        {"kind":"commitment","date":DAY,"endDate":"2031-01-08","start":1140,"end":1200}]),
    ("Can't study Operating Systems on 2031-01-08", [
        {"kind":"commitment","subjectId":"s-os","date":"2031-01-08","start":0,"end":1440}]),
    ('Add assignment "Network worksheet" for IoT due 2031-01-08 at 6 pm, estimated one and a half hours', [
        {"kind":"assignment","title":"network worksheet","subjectId":"s-iot","date":"2031-01-08","start":1080,"duration":90}]),
    ('Add "Systems midterm" exam for OS next Monday', [
        {"kind":"exam","title":"systems midterm","subjectId":"s-os","date":"2031-01-13"}]),
    ("Extend the packet report deadline until the day after tomorrow at 19:30", [
        {"kind":"deadline","recordId":"packet","date":"2031-01-08","start":1170}]),
    ("Finished only half an hour of the morning IoT session today", [
        {"kind":"progress","recordId":"iot-am","outcome":"partial","duration":30}]),
    ("Missed the networking lab session today", [
        {"kind":"progress","recordId":"net-lab","outcome":"missed"}]),
    ("Please move the Python functions session to Saturday at 10 am", [
        {"kind":"move_session","recordId":"python","date":"2031-01-11","start":600}]),
    ("Set study availability to two hours every Wednesday", [
        {"kind":"recurring_availability","weekday":"WEDNESDAY","duration":120}]),
    ("I need an extra hour for Operating Systems", [
        {"kind":"subject_workload","subjectId":"s-os","requiredDays":3,"duration":60}]),
    ("Reduce OS preparation by one hour", [
        {"kind":"subject_workload","subjectId":"s-os","requiredDays":1,"duration":60}]),
    ("Set career practice to 40 mins per day", [
        {"kind":"career_preference","duration":40}]),
    ("I want to become a Network Engineer", [
        {"kind":"career_goal","title":"network engineer"}]),
    ("Please replan my week", [{"kind":"replan"}]),
    ("Cannot study IoT on Tuesday; add exam \"Systems oral\" for OS on Friday", [
        {"kind":"commitment","subjectId":"s-iot","date":NEXT},
        {"kind":"exam","subjectId":"s-os","date":"2031-01-10","title":"systems oral"}]),
    ("Please add an urgent assignment tomorrow evening", [{"kind":"assignment","date":NEXT,"priority":"High","clarify":True}]),
    ("I completed half of my IoT session today", [{"kind":"progress","recordId":None,"clarify":True}]),
    ("I'm unavailable on 1/8 from 10:00 to 12:00", [{"kind":"commitment","date":None,"clarify":True}]),
    ("Don't move my Python functions session to Friday", [{"actionable":False,"clarify":True}]),
    ("Missed the networking lab session today; completed the networking lab session today", [
        {"kind":"progress","actionable":False,"clarify":True},{"kind":"progress","actionable":False,"clarify":True}]),
    ("Translate this historical poem into Klingon", [None]),
]


def fixture(message):
    body=request_data(question=message)
    context=body["context"]
    context["subjects"]=[
        {"id":"s-os","title":"Operating Systems","code":"CS330","priority":"Normal","units":[],
         "requirement":{"days":2,"minutes":60,"target":"2031-02-01"}},
        {"id":"s-iot","title":"Internet of Things","code":"IoT","priority":"Normal","units":[]},
    ]
    context["tasks"]=[{"id":"packet","title":"Packet report","effort":60,"priority":"High","status":"To do",
                        "category":"Assignment","date":NEXT}]
    context["sessions"]=[
        {**existing_session("iot-am",subjectId="s-iot",start=540,end=600),"title":"Morning IoT session"},
        {**existing_session("iot-pm",subjectId="s-iot",start=720,end=780),"title":"Evening IoT session"},
        {**existing_session("net-lab",start=900,end=960),"title":"Networking lab session"},
        {**existing_session("python",day=NEXT),"title":"Python functions session"},
    ]
    return Request.model_validate(body)


HELD_OUT = [
    ("Unavailable between 06:45 and 08:00 on 2031-01-07", [
        {"kind":"commitment","date":NEXT,"start":405,"end":480}]),
    ("Can't prepare for OS on the day after tomorrow", [
        {"kind":"commitment","subjectId":"s-os","date":"2031-01-08"}]),
    ('Add assignment "Router summary" for IoT due Tuesday at 20:30 with 45 minutes', [
        {"kind":"assignment","subjectId":"s-iot","date":NEXT,"start":1230,"duration":45}]),
    ("Change the Packet report due date to Friday", [
        {"kind":"deadline","recordId":"packet","date":"2031-01-10"}]),
    ("I skipped the networking lab session today", [
        {"kind":"progress","recordId":"net-lab","outcome":"missed"}]),
    ("I finished only 25 minutes of my evening IoT session", [
        {"kind":"progress","recordId":"iot-pm","outcome":"partial","duration":25}]),
    ("Set my availability to ninety minutes every Thursday", [{"kind":"recurring_availability","weekday":"THURSDAY","duration":90}]),
    ("Change my target role to Data Scientist", [{"kind":"career_goal","title":"data scientist"}]),
    ("I need half an hour more for Operating Systems", [{"kind":"subject_workload","subjectId":"s-os","clarify":True}]),
    ("Please adjust my plan", [{"kind":"replan"}]),
    ("Never mark the evening IoT session completed", [{"actionable":False,"clarify":True}]),
    ("Poll the university website for next week's timetable", [None]),
]


def run(cases=CASES):
    intent=Counter()
    stats=Counter()
    times=[]
    failures=[]
    for number,(message, expected) in enumerate(cases,1):
        request=fixture(message)
        started=perf_counter()
        drafts=interpret(request)
        times.append((perf_counter()-started)*1000)
        rows=[draft.model_dump(mode="json",by_alias=True)|{"clarify":bool(draft.clarification)} if draft else None for draft in drafts]
        correct=len(rows)==len(expected)
        for index, target in enumerate(expected):
            result=rows[index] if index<len(rows) else None
            if target is None:
                stats["unsupported_total"]+=1
                stats["unsupported_correct"]+=result is None
                correct &= result is None
                continue
            result=result or {}
            if "kind" in target:
                intent["total"]+=1
                intent["correct"]+=result.get("kind")==target["kind"]
            for field, value in target.items():
                stats[field+"_total"]+=1
                stats[field+"_correct"]+=result.get(field)==value
                correct &= result.get(field)==value
                if field in {"recordId","subjectId","title"}:
                    stats["entity_expected"]+=value is not None
                    stats["entity_returned"]+=result.get(field) is not None
                    stats["entity_matching"]+=value is not None and result.get(field)==value
        stats["complete"]+=correct
        if not correct:
            failures.append({"case":number,"message":message,"actual":[{k:row.get(k) for k in sorted({key for item in expected if item for key in item})} if row else None for row in rows]})
    return {"cases":len(cases),"intent":dict(intent),"fields":dict(stats),"medianInterpretationMs":round(median(times),3),"failures":failures}


if __name__=="__main__":
    print(json.dumps({"regression":run(),"heldOut":run(HELD_OUT)},indent=2))

