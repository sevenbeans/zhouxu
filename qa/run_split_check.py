"""验证"一句话拆成多件事"。

背景：用户粘一整段招聘/课程通知时，里面常常塞着两件事
（"下周一14:30腾讯产品经理面试，下周一15:00交数据结构课程作业"）。
早先版本整句只生成一条事项，于是日期、时刻、分类全取第一个，
另一件事直接丢了。

覆盖：
1. 两段都带日期 → 拆成两条待确认
2. 两条各自解析出日期、时刻、分类、进度
3. 日期表达不残留在标题里
4. 只有一段带日期时不拆（"交作业，附上实验报告"仍是一条）
5. 两段都带日期时，冲突判定依然成立（面试时段吃掉作业截止时刻）
"""

import asyncio, base64, json, os, subprocess, sys, time

sys.path.insert(0, "/tmp/zhouxu_qa")
from cdp import CDP, connect, http_json
from dateutil import next_week_weekday_iso
from serve import start_server

OUT = "/Users/macbookpro/Documents/Codex/2026-11-11/ru-gu/work/qa"
ROOT = "/Users/macbookpro/Documents/Codex/2026-11-11/ru-gu/mvp"
os.makedirs(OUT, exist_ok=True)

results = []


def check(name, value, expect):
    if isinstance(expect, bool):
        ok = bool(value) is expect
    elif isinstance(expect, list):
        ok = value == expect
    elif isinstance(expect, (str, int)):
        ok = value == expect
    else:
        ok = expect in value
    results.append({"check": name, "ok": bool(ok), "value": value, "expect": expect})
    print(("PASS " if ok else "FAIL ") + name, "->", json.dumps(value, ensure_ascii=False))


PASTE = """
(() => {
  document.querySelector('#openCapture').click();
  document.querySelector('[data-capture-mode="text"]').click();
  document.querySelector('#rawTextInput').value = '%s';
  document.querySelector('#saveCapture').click();
  return true;
})()
"""

READ_PENDING = """
(() => {
  const tasks = JSON.parse(localStorage.getItem('zhouxu-mvp-v2') || '[]');
  // 只看这次粘贴出来的（示例数据里也有待确认事项，会混进来）
  const pending = tasks.filter(t => t.needsReview && t.sourceType === 'text');
  return {
    count: pending.length,
    toast: document.querySelector('#toast').textContent,
    titles: pending.map(t => t.title),
    deadlines: pending.map(t => t.deadline),
    times: pending.map(t => t.time),
    categories: pending.map(t => t.category),
    statuses: pending.map(t => t.status),
    sources: pending.map(t => t.sourceText),
  };
})()
"""

CONFIRM_ALL = """
(() => {
  // 直接改应用自己的 state 再重绘：只改 localStorage 的话，
  // 页面内存里的 state 还是未确认状态，冲突页看不到
  state.tasks.filter(t => t.sourceType === 'text').forEach(t => {
    t.needsReview = false;
  });
  save();
  renderAll();
  return true;
})()
"""

READ_CONFLICT = """
(() => {
  document.querySelector('[data-view="conflicts"]').click();
  const text = document.querySelector('#conflictContent').innerText;
  return {
    text: text.replace(/\\s+/g, ' '),
    hasHard: text.includes('组时间冲突需要处理'),
    hasHint: text.includes('落在') || text.includes('15:00'),
  };
})()
"""


async def main():
    srv, base = start_server(ROOT)
    BASE = base + "?v=20261201-2"
    chrome = subprocess.Popen([
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars",
        "--user-data-dir=/tmp/zhouxu_qa/profile_split", "--remote-debugging-port=9356",
        "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(40):
            try:
                http_json("http://127.0.0.1:9356/json/version")
                break
            except Exception:
                time.sleep(0.5)
        page = [t for t in http_json("http://127.0.0.1:9356/json/list") if t["type"] == "page"][0]
        ws = await connect(page["webSocketDebuggerUrl"])
        cdp = CDP(ws)
        await cdp.call("Page.enable")
        await cdp.call("Runtime.enable")
        await cdp.call("Log.enable")

        async def ev(expr):
            r = await cdp.call("Runtime.evaluate", expression=expr,
                                returnByValue=True, awaitPromise=True)
            if r.get("exceptionDetails"):
                return {"__error": str(r["exceptionDetails"])[:300]}
            return r["result"].get("value")

        await cdp.call("Page.navigate", url=BASE)
        await asyncio.sleep(2.5)
        # 每次从干净状态开始：上一轮跑剩的 localStorage 会混进来
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(2.0)
        # 示例数据里自带一组笔试冲突，会盖住我们粘贴出来的冲突，先清掉
        await ev("clearLocalData(); true")
        await asyncio.sleep(1.0)

        # ---------- 1. 一句话两件事 ----------
        await ev(PASTE % "下周一14:30腾讯产品经理面试，下周一15:00交数据结构课程作业")
        await asyncio.sleep(1.5)
        r = await ev(READ_PENDING)
        check("1a 一句话拆成两条待确认", r["count"], 2)
        check("1b 提示说识别出几件事", ("识别出 2 件事" in (r["toast"] or "")), True)
        check("1c 两条标题都对", r["titles"],
              ["腾讯产品经理面试", "交数据结构课程作业"])
        check("1d 两条日期都推算到下周一", r["deadlines"],
              [next_week_weekday_iso("一"), next_week_weekday_iso("一")])
        check("1e 两条时刻各自认出来", r["times"], ["14:30", "15:00"])
        check("1f 分类自动分开", r["categories"], ["recruiting", "school"])
        check("1g 进度自动分开", r["statuses"], ["interview", "coursework"])
        check("1h 原文按句拆开留着", r["sources"], [
            "下周一14:30腾讯产品经理面试",
            "下周一15:00交数据结构课程作业",
        ])

        # ---------- 2. 只有一段带日期时不拆 ----------
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(1.5)
        await ev(PASTE % "交作业，附上实验报告")
        await asyncio.sleep(1.5)
        r = await ev(READ_PENDING)
        check("2a 只有一段带日期时不拆", r["count"], 1)
        check("2b 标题保留原文整句", (r["titles"][0] or "").startswith("交作业"), True)

        # ---------- 3. 拆开后冲突判定仍然成立 ----------
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(1.5)
        # 重新加载后应用会再灌一次示例数据，示例里自带笔试冲突，先清掉
        await ev("clearLocalData(); true")
        await asyncio.sleep(0.8)
        await ev(PASTE % "下周一14:30腾讯产品经理面试，下周一15:00交数据结构课程作业")
        await asyncio.sleep(1.5)
        await ev(CONFIRM_ALL)
        await asyncio.sleep(2.0)
        r = await ev(READ_CONFLICT)
        check("3a 作业截止落在面试时段里判为冲突", r["hasHard"], True)
        print("DEBUG_CONFLICT_TEXT", r["text"][:300])
        check("3b 冲突页写清是哪一刻落进去", ("15:00" in r["text"]), True)

        # ---------- 4. 中文时刻同样能拆成两件事 ----------
        await ev("localStorage.clear(); location.reload(); true")
        await asyncio.sleep(1.5)
        await ev(PASTE % "下周一两点半腾讯产品经理面试，下周一三点半交数据结构课程作业")
        await asyncio.sleep(1.5)
        r = await ev(READ_PENDING)
        check("4a 中文时刻也能拆成两条", r["count"], 2)
        check("4b 两条时刻各自认出来", r["times"], ["14:30", "15:30"])
        check("4c 两条日期都推算到下周一", r["deadlines"],
              [next_week_weekday_iso("一"), next_week_weekday_iso("一")])
        check("4d 两条标题都对", r["titles"],
              ["腾讯产品经理面试", "交数据结构课程作业"])

        errors = []
        for e in cdp.events:
            if e.get("method") == "Runtime.exceptionThrown":
                errors.append("exception")
            if e.get("method") == "Log.entryAdded" and e["params"]["entry"].get("level") == "error":
                errors.append("log: " + str(e["params"]["entry"].get("text")))

        with open(os.path.join(OUT, "split_report.json"), "w", encoding="utf-8") as f:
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
