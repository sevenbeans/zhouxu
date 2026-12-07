"""验证"会议是开始时刻型"这一轮修复。

用户原话：输入"明天晚上8点腾讯会议汇报5002"，
系统把 20:00 填进了"截止时间"，而且粘贴流程里没有估算时长的字段。

根因：只有笔试、面试被当成"要人到场"的事件，会议被当成截止型。
修法：把会议、宣讲、答辩、组会等纳入开始时刻型，
识别、时间解析、字段显隐、冲突判定、导出全部跟着走同一套逻辑。
"""

import asyncio, base64, json, os, subprocess, sys, time

sys.path.insert(0, "/tmp/zhouxu_qa")
from cdp import CDP, connect, http_json
from dateutil import day_iso
from serve import start_server

OUT = "/Users/macbookpro/Documents/Codex/2026-11-11/ru-gu/work/qa"
BASE = "http://127.0.0.1:4173/?v=20261125-8"
ROOT = "/Users/macbookpro/Documents/Codex/2026-11-11/ru-gu/mvp"
D1 = day_iso(1)
os.makedirs(OUT, exist_ok=True)

results = []


def check(name, value, expect):
    if expect is None:
        ok = value is None
    elif isinstance(expect, bool):
        ok = bool(value) is expect
    elif isinstance(expect, list):
        ok = value == expect
    elif isinstance(expect, (str, int)):
        ok = value == expect
    else:
        ok = expect in value
    results.append({"check": name, "ok": bool(ok), "value": value, "expect": expect})
    print(("PASS " if ok else "FAIL ") + name, "->", json.dumps(value, ensure_ascii=False))


CAPTURE = """
(() => {
  document.querySelector('#openCapture').click();
  document.querySelector('[data-capture-mode="text"]').click();
  document.querySelector('#rawTextInput').value = %s;
  document.querySelector('#saveCapture').click();
  return true;
})()
"""


async def main():
    srv, base = start_server(ROOT)
    BASE = base + "?v=20261125-8"
    chrome = subprocess.Popen([
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars",
        "--user-data-dir=/tmp/zhouxu_qa/profile_meeting", "--remote-debugging-port=9352",
        "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(40):
            try:
                http_json("http://127.0.0.1:9352/json/version")
                break
            except Exception:
                time.sleep(0.5)
        page = [t for t in http_json("http://127.0.0.1:9352/json/list") if t["type"] == "page"][0]
        ws = await connect(page["webSocketDebuggerUrl"])
        cdp = CDP(ws)
        await cdp.call("Page.enable")
        await cdp.call("Runtime.enable")
        await cdp.call("Log.enable")
        await cdp.call("Emulation.setDeviceMetricsOverride", width=390, height=844,
                       deviceScaleFactor=2, mobile=True)

        async def ev(expr):
            expr = expr.replace("__D1__", D1)
            r = await cdp.call("Runtime.evaluate", expression=expr,
                                returnByValue=True, awaitPromise=True)
            if r.get("exceptionDetails"):
                return {"__error": str(r["exceptionDetails"])[:300]}
            return r["result"].get("value")

        async def shot(name):
            s = await cdp.call("Page.captureScreenshot", format="png")
            with open(os.path.join(OUT, name), "wb") as f:
                f.write(base64.b64decode(s["data"]))

        await cdp.call("Page.navigate", url=BASE)
        await asyncio.sleep(2.5)
        # 每次从干净状态开始：上一轮跑剩的 localStorage 会混进来
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(2.0)
        await ev("localStorage.clear(); location.reload();")
        await asyncio.sleep(2.5)

        # ---------- 1. 用户原句走一遍粘贴流程 ----------
        await ev(CAPTURE % json.dumps("明天晚上8点腾讯会议汇报5002"))
        await asyncio.sleep(2)
        r = await ev("""
        (() => {
          const f = document.querySelector('#reviewForm');
          const task = state.tasks[0];
          return {
            status: task.status,
            time: task.time,
            title: task.title,
            context: task.context,
            dateLabel: document.querySelector('#reviewDeadlineLabel').innerText,
            timeLabel: document.querySelector('#reviewTimeLabel').innerText,
            durationHidden: f.querySelector('#reviewDurationField').classList.contains('hidden'),
            durationLabel: document.querySelector('#reviewDurationLabel').innerText,
            endHidden: f.querySelector('#reviewEndTimeField').classList.contains('hidden'),
            occupancy: document.querySelector('#reviewOccupancy').innerText,
            extraOpen: f.querySelector('.review-extra').open
          };
        })()
        """)
        check("1a 识别成会议", r["status"], "meeting")
        check("1b 时刻是 20:00", r["time"], "20:00")
        check("1c 标题去掉房间号", r["title"], "腾讯会议汇报")
        check("1d 房间号进补充说明", ("5002" in r["context"]), True)
        check("1e 日期字段变成开始日期", r["dateLabel"], "开始日期")
        check("1f 时间字段变成开始时间", r["timeLabel"], "开始时间")
        check("1g 估算时长字段出现", r["durationHidden"], False)
        check("1h 时长字段写明是会议", ("会议" in r["durationLabel"]), True)
        check("1i 结束时间字段出现", r["endHidden"], False)
        check("1j 有推算依据时展开折叠区", r["extraOpen"], True)
        check("1k 冲突怎么算给出时段", ("20:00–21:00" in r["occupancy"]), True)
        await shot("meeting_review_phone.png")

        # ---------- 2. 会议照样参与冲突判定 ----------
        r = await ev("""
        (() => {
          const base = {dateState:'explicit', urgency:'medium', needsReview:false,
            sourceType:'manual', sourceText:'x', sourceUrl:'', sourceImage:'',
            context:'', selectedForConflict:false, action:'做点事'};
          const mk = (o) => Object.assign({status:'todo'}, base, o);
          const rows = [];
          rows.push(mk({id:'m-meet', title:'腾讯会议汇报', category:'internship', status:'meeting',
            deadline:'__D1__', time:'20:00'}));
          rows.push(mk({id:'m-ddl', title:'交实验报告', category:'school', status:'coursework',
            deadline:'__D1__', time:'20:30'}));
          localStorage.setItem('zhouxu-mvp-v2', JSON.stringify(rows));
          location.reload();
          return true;
        })()
        """)
        await asyncio.sleep(2.5)
        r = await ev("""
        (() => {
          document.querySelector('[data-view="conflicts"]').click();
          return {text: document.querySelector('#conflictContent').innerText,
                  count: document.querySelector('#conflictCount').textContent};
        })()
        """)
        check("2a 会议时段内的截止算冲突", ("腾讯会议汇报" in r["text"]) and ("交实验报告" in r["text"]), True)
        check("2b 冲突计数为 1", r["count"], "1")

        # ---------- 3. 时间解析的老问题一并修掉 ----------
        cases = [
            ("周四下午2点半产品经理面试", "14:30", "产品经理面试"),
            ("下周一交数据结构实验报告，截止3点", "15:00", "交数据结构实验报告"),
            ("明天晚上8点腾讯会议汇报5002", "20:00", "腾讯会议汇报5002"),
            ("12月3日晚上8点组会", "20:00", "组会"),
        ]
        for raw_text, want_time, want_title in cases:
            r = await ev("""
            (() => {
              const raw = %s;
              const t = window.ZhouxuParser.parseTimeExpression(raw);
              return {time: t ? t.time : null, title: window.ZhouxuParser.extractTitle(raw)};
            })()
            """ % json.dumps(raw_text))
            check("3 解析 " + raw_text, [r["time"], r["title"]], [want_time, want_title])

        r = await ev("window.ZhouxuParser.parseTimeExpression('明天上午9点半面试')")
        check("3x 上午9点半", r["time"], "09:30")
        r = await ev("window.ZhouxuParser.parseTimeExpression('截止3点')")
        check("3y 无上下午按下午并说明", [r["time"], r["assumed"]], ["15:00", "按下午理解"])
        r = await ev("window.ZhouxuParser.parseTimeExpression('明天14:30面试')")
        check("3z 冒号写法保留分钟", r["time"], "14:30")

        # ---------- 4. 考试也是"人必须到场"，登记的是开始时刻 ----------
        # 用户原话：写"下周二3点期末考"，系统把 15:00 当成了截止时刻。
        # 根因：「考试」只在分类词表里，不在进度词表里，进度落到"待提交"。
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(2.0)
        await ev(CAPTURE % json.dumps("下周二3点期末考"))
        await asyncio.sleep(2)
        r = await ev("""
        (() => {
          const f = document.querySelector('#reviewForm');
          const task = state.tasks[0];
          return {
            status: task.status,
            category: task.category,
            time: task.time,
            title: task.title,
            dateLabel: document.querySelector('#reviewDeadlineLabel').innerText,
            timeLabel: document.querySelector('#reviewTimeLabel').innerText,
            durationLabel: document.querySelector('#reviewDurationLabel').innerText,
            endHidden: f.querySelector('#reviewEndTimeField').classList.contains('hidden'),
            occupancy: document.querySelector('#reviewOccupancy').innerText,
            action: task.action
          };
        })()
        """)
        check("4a 期末考识别成考试", r["status"], "test")
        check("4b 分类是学校", r["category"], "school")
        check("4c 时刻是 15:00", r["time"], "15:00")
        check("4d 字段变成开始日期", r["dateLabel"], "开始日期")
        check("4e 字段变成开始时间", r["timeLabel"], "开始时间")
        check("4f 时长标签写明是考试", ("考试" in r["durationLabel"]), True)
        check("4g 结束时间字段出现", r["endHidden"], False)
        check("4h 冲突按占用时段算", ("15:00" in r["occupancy"]) and ("17:00" in r["occupancy"]), True)
        check("4i 下一步不是核对截止", ("考试" in r["action"]), True)

        # 作业仍然是截止型，不能被"考试"带跑
        r = await ev("""
        (() => {
          const t = window.ZhouxuParser.inferTask('下周二3点交数据结构课程作业');
          return {status: t.status, category: t.category};
        })()
        """)
        check("4j 作业仍是待提交", [r["status"], r["category"]], ["coursework", "school"])
        r = await ev("""
        (() => {
          const t = window.ZhouxuParser.inferTask('下周二3点省考笔试');
          return {status: t.status, category: t.category};
        })()
        """)
        check("4k 省考笔试仍是笔试", [r["status"], r["category"]], ["exam", "civil"])

        # ---------- 5. 紧跟时刻的编号不能被当成分钟 ----------
        # 用户原话：输入"下周三3点5001期末考"，5001 是课号，却被识别成 3:50 开考。
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(2.0)
        await ev(CAPTURE % json.dumps("下周三3点5001期末考"))
        await asyncio.sleep(2)
        r = await ev("""
        (() => {
          const task = state.tasks[0];
          return {
            time: task.time,
            title: task.title,
            context: task.context,
            status: task.status,
            timeLabel: document.querySelector('#reviewTimeLabel').innerText,
            occupancy: document.querySelector('#reviewOccupancy').innerText
          };
        })()
        """)
        check("5a 课号不被当成分钟", r["time"], "15:00")
        check("5b 课号从标题里拿掉", r["title"], "期末考")
        check("5c 课号进补充说明", ("5001" in r["context"]), True)
        check("5d 补充说明不谎称会议号", ("会议号" not in r["context"]), True)
        check("5e 仍然是考试", r["status"], "test")
        check("5f 占用时段从 15:00 起", ("15:00" in r["occupancy"]), True)

        # 两位分钟照旧要认得出来
        for raw, want in [
            ("下周三3点50期末考", "15:50"),
            ("下周三3点05期末考", "15:05"),
            ("下周三3点5分期末考", "15:05"),
            ("下周三3点半期末考", "15:30"),
            ("下周三15:30期末考", "15:30"),
        ]:
            r = await ev("window.ZhouxuParser.parseTimeExpression(%s)" % json.dumps(raw))
            check("5g 分钟照旧 " + raw, r["time"], want)

        # 今晚/明晚这类没有"上/下"字的说法也要按晚上算
        for raw, want in [
            ("今晚8点组会", "20:00"),
            ("明晚8点腾讯会议汇报5002", "20:00"),
            ("今早8点面试", "08:00"),
            ("明天晚上8点腾讯会议汇报5002", "20:00"),
        ]:
            r = await ev("window.ZhouxuParser.parseTimeExpression(%s)" % json.dumps(raw))
            check("5h 上下午 " + raw, r["time"], want)

        r = await ev("window.ZhouxuParser.extractRoomNumber('明晚8点腾讯会议汇报5002')")
        check("5i 会议号照旧", r, "5002")

        errors = []
        for e in cdp.events:
            if e.get("method") == "Runtime.exceptionThrown":
                errors.append("exception")
            if e.get("method") == "Log.entryAdded" and e["params"]["entry"].get("level") == "error":
                errors.append("log: " + str(e["params"]["entry"].get("text")))

        with open(os.path.join(OUT, "meeting_report.json"), "w", encoding="utf-8") as f:
            json.dump({"checks": results, "errors": errors}, f, ensure_ascii=False, indent=2)
        print("\n=== 控制台错误 ===")
        print("\n".join(errors) if errors else "无")
        failed = [r for r in results if not r["ok"]]
        print("\n通过 %d/%d" % (len(results) - len(failed), len(results)))
        for r in failed:
            print("未通过:", r["check"], "->", json.dumps(r["value"], ensure_ascii=False))
    finally:
        chrome.terminate()
        srv.terminate()


asyncio.run(main())
