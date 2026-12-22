"""Local PDF reader. Run PDFium and OCR in a short-lived process without credentials."""
from contextlib import closing
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from collections import Counter

UNIT = re.compile(r"^(?:unit|module|chapter|block)\s*[-:.\u2013\u2014]?\s*(\d+|[IVXLCDM]+)\b\s*[-:.\s]*(.*)", re.I)
COURSE = re.compile(r"^(?:course|subject|paper)\s*(?:name|title)?\s*[:\-]\s*(.+)", re.I)
CODE = re.compile(r"^(?:(?:course|subject|paper)\s*code\s*[:\-]?\s*)?([A-Z]{2,6}[- ]?\d{2,5}[A-Z0-9]{0,4}|\d{2}[A-Z]{1,5}\d{2,5}[A-Z]?)\b[ :\-–]*(.*)",re.I)
STOP = re.compile(r"^(?:text\s*books?|reference(?: books?|s)?|bibliography|course (?:objectives?|outcomes?)|learning outcomes?|suggested readings?|recommended books?|web resources|assessment pattern)\b",re.I)
TERM = re.compile(r"^(?:semester\s*[:\-]?\s*(\d+|[ivx]+)|(\d+|[ivx]+)(?:st|nd|rd|th)?\s*(?:sem|semester))\b",re.I)
NUM = "I II III IV V VI VII VIII IX X XI XII".split()



def regulation_rows(rows):
    """Read B.Tech semester and course tables, retaining page-local source text."""
    result = []
    i = 0
    while i < len(rows):
        row = rows[i]
        i += 1
        if re.match(r"^B\.Tech.*Regulation$", row, re.I) or row.isdigit():
            continue
        term = re.fullmatch(r"(IV|I{1,3}) B\.Tech (II?) Semester", row, re.I)
        if term:
            result.append(f"Semester {2 * NUM.index(term[1].upper()) + len(term[2])}")
            continue
        code = CODE.match(row)
        if code and code[1][0].isdigit():
            parts = [re.sub(r"\s+L T P C$", "", code[2])]
            while i < len(rows) and rows[i].isupper() and not UNIT.match(rows[i]) and rows[i] != "L T P C":
                parts.append(rows[i])
                i += 1
            result.append(code[1] + " " + " ".join(parts).strip())
            continue
        if not UNIT.match(row):
            # Keep stop markers and explicitly labelled headings for the general parser.
            if STOP.match(row) or COURSE.match(row) or CODE.match(row) or TERM.match(row):
                result.append(row)
            continue
        heading = re.sub(r"\s+\d+ Hrs?\.?$", "", row, flags=re.I)
        if i < len(rows) and re.search(r"Lecture:\s*\d+ Hrs?", rows[i], re.I):
            heading = heading.rstrip(":") + " " + re.split("Lecture:", rows[i], flags=re.I)[0].strip()
            i += 1
        # A trailing delimiter keeps commas in table headings out of the topic list.
        result.append(heading.rstrip(":") + ":")
        body = []
        while i < len(rows) and not (UNIT.match(rows[i]) or STOP.match(rows[i]) or CODE.match(rows[i])):
            body.append(rows[i])
            i += 1
        result.extend(re.split(r"(?<=\.)\s*(?=[A-Z])|(?<=\))\s+(?=[A-Z])", " ".join(body)))
    return result


def parse(pages):
    common = Counter()
    lines = []
    for page in pages:
        rows = [" ".join(row.split()) for row in page.splitlines() if row.strip()]
        if rows and re.match(r"^B\.Tech.*Regulation$", rows[0], re.I):
            rows = rows[1:]
            if any(re.match(r"^\d{2}[A-Z]\d{5}[A-Z]?\b", row, re.I) or UNIT.match(row) for row in rows):
                rows = regulation_rows(rows)
        common.update(set(rows[:1]+rows[-1:]))
        lines.append(rows)
    subjects, warnings, uncertain = [], [], []
    subject = unit = None
    semester = code = title = ""
    skip = False
    credits = None
    header_page = None
    overflow = False
    source_pages = [" ".join(text.split()) for text in pages]
    for page, rows in enumerate(lines,1):
        if not pages[page-1].strip():
            warnings.append(f"Page {page} has no readable text. Review the original.")
        for index, row in enumerate(rows):
            raw = row.strip(" |•·")
            if not raw or re.fullmatch(r"(?:Page\s*)?\d+(?:\s*(?:of|/)\s*\d+)?",raw,re.I):
                continue
            term = TERM.match(raw)
            if term:
                value = (term[1] or term[2]).upper()
                new = str(NUM.index(value)+1) if value in NUM else value
                if new != semester:
                    if header_page and not subject:
                        warnings.append(f"Page {header_page} has a course heading without units.")
                    subject = unit = None
                    semester, title, code = new, "", ""
                    skip, credits, header_page = False, None, None
                continue
            # Two-digit chapter and unit labels also match the shape of some course codes.
            heading = UNIT.match(raw)
            header = None if heading or re.match(r"^(?:hours?|credits?|week|lecture|topic|page)\b",raw,re.I) else CODE.match(raw)
            named = COURSE.match(raw)
            if header or named:
                if header:
                    new_code, new_title = header.groups()
                    if subject and subject["code"] == new_code and (not new_title or subject["title"].casefold() == new_title.casefold()):
                        continue
                    if header_page and not subject and code and code != new_code:
                        warnings.append(f"Page {header_page} has a course heading without units.")
                    code, title = new_code, re.sub(r"^(?:course|subject)\s*(?:name|title)?\s*[:\-]\s*","",new_title,flags=re.I)
                else:
                    name = named[1]
                    if subject and name == subject["title"]:
                        continue
                    if subject:
                        code = ""
                    title = name
                subject = unit = None
                header_page = page
                credits = None
                skip = False
                continue
            credit = re.match(r"^credits?\s*[:=-]?\s*(\d+(?:\.\d+)?)\b",raw,re.I)
            if credit:
                credits = credit[1]
                if subject:
                    subject["credits"] = credits
                continue
            if STOP.match(raw):
                skip = True
                unit = None
                continue
            if heading:
                skip = False
                if subject is None:
                    subject = dict(title=title[:160],code=code[:24],semester=semester,units=[],page=header_page or page,credits=credits)
                    subjects.append(subject)
                    if not title:
                        warnings.append(f"Page {page} needs a subject title.")
                label, rest = heading.groups()
                if any(u["number"]==label for u in subject["units"]):
                    warnings.append(f"Page {page} repeats unit {label}. Check the boundary.")
                prefix, sep, suffix = rest.partition(":")
                if not sep and re.search(r"[,;•]",rest):
                    prefix, suffix = "",rest
                if subject["units"]:
                    def ordinal(n):
                        return NUM.index(n.upper())+1 if n.upper() in NUM else int(n) if n.isdigit() else 0
                    if ordinal(label)!=ordinal(subject["units"][-1]["number"])+1:
                        warnings.append(f"Unit numbering changes on page {page}. Check missing or out-of-order units.")
                unit = dict(title=("Unit "+label+" "+prefix).strip()[:160], number=label,
                            page=page, original=raw, topics=[])
                subject["units"].append(unit)
                raw = suffix.strip()
                if not raw:
                    continue
            elif index in (0,len(rows)-1) and common[row]>=max(2,len(lines)*.6) and unit is None:
                continue
            if skip:
                continue
            if unit is None:
                if not title and (code or raw.isupper()) and len(raw)<161:
                    title=raw
                if len(uncertain)<80:
                    uncertain.append(dict(page=page,text=raw[:250]))
                if len(uncertain)>=80 or len(raw)>250:
                    overflow = True
                continue
            if re.match(r"^(?:credits?|hours?|duration|L\s*T\s*P|total hours)\b",raw,re.I):
                continue
            raw=re.sub(r"^(?:topics?\s*:|\d+(?:\.\d+)*[.)]\s+)","",raw,flags=re.I)
            for part in re.split(r"\s*(?:[;•|]|,(?![^()]*\)))\s*",raw):
                part=part.strip(" \t.-")
                if not part:
                    continue
                if len(part)>160:
                    warnings.append(f"Page {page} contains a long passage. Split it before confirming.")
                if any(t["title"].casefold()==part.casefold() for t in unit["topics"]):
                    warnings.append(f"Page {page} repeats a topic within a unit.")
                    continue
                children = re.search(r"\(([^()]+)\)$",part)
                subtopics = [x.strip() for x in children[1].split(",") if x.strip()] if children else []
                unit["topics"].append(dict(title=part,original=part,page=page,subtopics=subtopics[:12]))
    if header_page and subject is None:
        warnings.insert(0,f"Page {header_page} has a course heading without units.")
    seen=set()
    for subject in subjects:
        key=(subject["semester"],(subject["title"] or subject["code"]).casefold())
        if key in seen:
            warnings.append(f"Possible duplicate subject on page {subject['page']}.")
        seen.add(key)
        subject["endPage"] = max([subject["page"],*[u["page"] for u in subject["units"]],
                                  *[t["page"] for u in subject["units"] for t in u["topics"]]])
        for unit in subject["units"]:
            if not unit["topics"]:
                warnings.append(f"Page {unit['page']} has a unit without topics.")
            for t in unit["topics"]:
                if t["original"] not in source_pages[t["page"]-1]:
                    raise ValueError("A topic could not be verified against its source page.")
    if overflow:
        warnings.insert(0,"The unassigned text preview is limited. Review missing headings in the PDF.")
    if not subjects:
        warnings.append("No reliable unit headings found. Review text or enter the syllabus manually.")
    return dict(subjects=subjects,warnings=warnings[:80],unassigned=uncertain)


def read_page(page):
    with closing(page.get_textpage()) as text:
        if text.count_chars()>65000:
            raise ValueError("Page text exceeds the extraction limit.")
        raw=text.get_text_bounded()
        w,h=page.get_size()
        # Split only when both columns contain unit headings and no glyph spans the gutter.
        if raw and w>0 and h>0:
            left=text.get_text_bounded(0,0,w*.49,h)
            right=text.get_text_bounded(w*.51,0,w,h)
            if (all(any(UNIT.match(line.strip()) for line in s.splitlines()) for s in (left,right))
                    and not text.get_text_bounded(w*.49,h*.1,w*.51,h*.9).strip()):
                raw=left+"\n"+right
        if len(re.sub(r"\W","",raw))>=16:
            return raw,None
    exe=shutil.which("tesseract") or os.path.join(os.environ.get("ProgramFiles",""),"Tesseract-OCR","tesseract.exe")
    if not os.path.isfile(exe):
        return raw,"Scanned or sparse text. Install Tesseract OCR or type missing topics."
    if min(w,h)<=0 or max(w,h)>10000:
        return raw,"Unsupported page size for OCR."
    import io
    data=io.BytesIO()
    with closing(page.render(scale=min(3,2600/max(w,h)))) as bmp:
        bmp.to_pil().save(data,"PNG")
    try:
        ocr=subprocess.run([exe,"stdin","stdout","-l","eng"],input=data.getvalue(),capture_output=True,timeout=15)
    except (OSError,subprocess.TimeoutExpired):
        return raw,"OCR unavailable or timed out."
    return ocr.stdout.decode("utf8","replace").strip() or raw,"OCR text needs manual verification."


def extract(data,limit,emit):
    import pypdfium2 as pdf
    if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-4096:]:
        raise ValueError("Choose a valid PDF with a complete file signature.")
    try:
        document=pdf.PdfDocument(data)
    except pdf.PdfiumError as exc:
        if "password" in str(exc).lower():
            raise ValueError("Remove PDF password protection before uploading.") from None
        raise ValueError("The PDF is damaged or unsupported.") from None
    pages,notes=[],[]
    with document:
        if not 1<=len(document)<=limit:
            raise ValueError(f"Choose a PDF with 1 to {limit} pages.")
        for i in range(len(document)):
            emit({"stage":"Reading pages","page":i+1,"pages":len(document)})
            with closing(document[i]) as page:
                raw,note=read_page(page)
            pages.append(raw)
            if note:
                notes.append(f"Page {i+1}. {note}")
            if sum(map(len,pages))>1200000:
                raise ValueError("Select a smaller semester section.")
    emit({"stage":"Identifying subjects and extracting units"})
    result=parse(pages)
    emit({"stage":"Checking topic sources"})
    result.update(parserVersion=2,pages=len(pages),fingerprint=hashlib.sha256(data).hexdigest())
    result["warnings"]=notes+result["warnings"]
    if len(json.dumps(result))>4000000:
        raise ValueError("Review a smaller selection of pages.")
    return result


if __name__=="__main__":
    def send(value):
        print(json.dumps(value,ensure_ascii=True),flush=True)
    try:
        send({"stage":"Review","result":extract(sys.stdin.buffer.read(),int(sys.argv[1]),send)})
    except ValueError as error:
        send({"stage":"Failed","error":str(error)})
    except Exception:
        send({"stage":"Failed","error":"Could not read this PDF. Try exporting a text PDF."})
