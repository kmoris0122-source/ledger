#!/usr/bin/env python3
"""신한 문자·토스 알림을 장부로 보내는 아이폰 단축어 2개를 만들어요. (맥에서 실행, iOS 27 이상용)

    python3 tools/make_shortcuts.py            # 맥: 새 열쇠를 만들고 서명한 파일 2개를 ~/Downloads/장부단축어 에 둠
    python3 tools/make_shortcuts.py --check    # 어디서나: 가짜 열쇠로 모양만 점검, 파일을 남기지 않음

- 열쇠는 이 맥에서 새로 만들고 화면에 찍지 않아요. 단축어 파일 안에만 들어가요.
- 서버에 열쇠를 등록하는 SQL(해시만 있음)은 클립보드와 같은 폴더의 "열쇠 등록.txt"에 넣어요. Supabase SQL Editor에 붙여 넣고 Run.
- 서명은 people-who-know-me로만 해요. anyone은 파일 사본(열쇠 포함)이 Apple로 가요.
"""
import hashlib, os, plistlib, re, secrets, shutil, subprocess, sys, tempfile, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OBJ = "\ufffc"
CONTAINS, NOT_CONTAINS = 99, 999
NAMES = {"sms": "장부 신한 문자", "noti": "장부 결제 알림"}


def new_id():
    return str(uuid.uuid4()).upper()


def text(*parts):
    """글자와 변수를 섞은 칸. 변수 자리는 U+FFFC 한 글자, 위치는 UTF-16 단위."""
    s, at, pos = "", {}, 0
    for p in parts:
        if isinstance(p, dict):
            at["{%d, 1}" % pos] = p
            s, pos = s + OBJ, pos + 1
        else:
            s, pos = s + p, pos + len(p.encode("utf-16-le")) // 2
    v = {"string": s}
    if at:
        v["attachmentsByRange"] = at
    return {"Value": v, "WFSerializationType": "WFTextTokenString"}


def trigger_value(trigger, prop=None):
    v = {"Type": "TriggerOutput", "TriggerIdentifier": trigger}
    if prop:
        v["Aggrandizements"] = [{"Type": "WFPropertyVariableAggrandizement", "PropertyName": prop}]
    return v


def output(uid, name):
    return {"Type": "ActionOutput", "OutputUUID": uid, "OutputName": name}


def action(name, params, uid=None):
    if uid:
        params = dict(params, UUID=uid)
    return {"WFWorkflowActionIdentifier": "is.workflow.actions." + name, "WFWorkflowActionParameters": params}


def fields(items):
    return {"Value": {"WFDictionaryFieldValueItems": [
        {"WFItemType": 0, "WFKey": text(k), "WFValue": v if isinstance(v, dict) else text(v)} for k, v in items]},
        "WFSerializationType": "WFDictionaryFieldValue"}


def when(value, cond, word, inside):
    g = new_id()
    start = {"GroupingIdentifier": g, "WFControlFlowMode": 0, "WFCondition": cond, "WFConditionalActionString": word,
             "WFInput": {"Type": "Variable", "Variable": {"Value": value, "WFSerializationType": "WFTextTokenAttachment"}}}
    return [action("conditional", start), *inside,
            action("conditional", {"GroupingIdentifier": g, "WFControlFlowMode": 2}, new_id())]


def shortcut(kind, key, url, pub):
    if kind == "sms":
        trig, title, body, word = "WFMessageTrigger", "", trigger_value("WFMessageTrigger"), "신한"
        params = {"WFMessageConditions": {"WFSerializationType": "WFContentPredicateTableTemplate", "Value": {
            "WFContentPredicateBoundedDate": False, "WFActionParameterFilterPrefix": 1,
            "WFActionParameterFilterTemplates": []}}}
    else:
        trig, word = "WFNotificationTrigger", "원"
        title, body = text(trigger_value(trig, "Title")), trigger_value(trig, "Body")
        params = {"SelectedApps": []}  # 앱은 폰에서 고름 (토스, 신한 슈퍼SOL)
    b, r = new_id(), new_id()
    post = action("downloadurl", {
        "WFURL": url + "/rest/v1/rpc/card_ingest", "WFHTTPMethod": "POST", "ShowHeaders": True,
        "WFHTTPHeaders": fields([("apikey", pub), ("Content-Type", "application/json")]),
        "WFHTTPBodyType": "JSON",
        "WFJSONValues": fields([("k", key), ("title", title), ("body", text(output(b, "텍스트")))])}, r)
    rt = new_id()
    warn = action("notification", {"WFNotificationActionTitle": "장부에 적지 못했어요",
                                   "WFNotificationActionBody": text("이 결제는 직접 적어 주세요. ", output(rt, "텍스트")),
                                   "WFNotificationActionSound": False})
    # 신한이 아닌 문자, 금액이 없는 알림은 밖으로 보내지 않음
    acts = [action("gettext", {"WFTextActionText": text(body)}, b),
            *when(output(b, "텍스트"), CONTAINS, word, [
                post, action("gettext", {"WFTextActionText": text(output(r, "URL의 콘텐츠"))}, rt),
                *when(output(rt, "텍스트"), NOT_CONTAINS, "status", [warn])])]
    return {"WFWorkflowClientVersion": "5113.0.1.1.1", "WFWorkflowMinimumClientVersion": 900,
            "WFWorkflowMinimumClientVersionString": "900",
            "WFWorkflowIcon": {"WFWorkflowIconStartColor": 463140863, "WFWorkflowIconGlyphNumber": 59511},
            "WFWorkflowImportQuestions": [], "WFWorkflowTypes": [], "WFWorkflowInputContentItemClasses": [],
            "WFWorkflowHasOutputFallback": False, "WFWorkflowHasShortcutInputVariables": False,
            "WFQuickActionSurfaces": [], "WFWorkflowActions": acts,
            "WFWorkflowTriggers": [{"WFTriggerIdentifier": trig, "WFTriggerUUID": new_id(),
                                    "WFTriggerSerializedParameters": params}]}


def server():
    html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    return (re.search(r'SUPA_URL\s*=\s*"([^"]+)"', html).group(1).rstrip("/"),
            re.search(r'SUPA_KEY\s*=\s*"(sb_publishable_[^"]+)"', html).group(1))


def main():
    url, pub = server()
    if "--check" in sys.argv:
        for kind in NAMES:
            plistlib.loads(plistlib.dumps(shortcut(kind, "test-key", url, pub), fmt=plistlib.FMT_BINARY))
        print("단축어 2개 모양 점검 통과")
        return
    if not shutil.which("shortcuts"):
        sys.exit("맥에서 실행해 주세요 (shortcuts 명령이 필요해요).")
    key = secrets.token_hex(24)
    out = os.path.expanduser("~/Downloads/장부단축어")
    os.makedirs(out, mode=0o700, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for kind, name in NAMES.items():
            raw = os.path.join(tmp, name + ".shortcut")
            with open(raw, "wb") as f:
                plistlib.dump(shortcut(kind, key, url, pub), f, fmt=plistlib.FMT_BINARY)
            done = os.path.join(out, name + ".shortcut")
            subprocess.run(["shortcuts", "sign", "--mode", "people-who-know-me", "--input", raw, "--output", done], check=True)
            os.chmod(done, 0o600)
    h = hashlib.sha256(key.encode()).hexdigest()
    # 이미 등록된 내 열쇠의 주인을 그대로 씀. 주인이 둘 이상이면 넣지 않음
    sql = ("insert into public.ingest_keys(key_hash, owner)\n"
           f"select '{h}', min(owner::text)::uuid from public.ingest_keys having count(distinct owner) = 1\n"
           "returning '등록 완료' as 결과;")
    # 클립보드는 금방 바뀌니 파일로도 둠
    reg = os.path.join(out, "열쇠 등록.txt")
    with open(reg, "w", encoding="utf-8") as f:
        f.write(sql + "\n")
    os.chmod(reg, 0o600)
    subprocess.run(["pbcopy"], input=sql.encode(), check=True)
    print("단축어 2개:", out)
    print("열쇠 등록 SQL은 클립보드와 '열쇠 등록.txt'에 있어요. Supabase SQL Editor에 붙여 넣고 Run을 누르세요.")


if __name__ == "__main__":
    main()
