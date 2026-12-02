"""QA 用日期工具：所有期望值都由"今天"推出来，不再写死某一天。

为什么需要：早先断言里写死了 2026-11-26 / 11-27，
一旦跑测试的日子跨过那个日期，种子数据就落到"未来七天"窗口外，
测试假失败。产品逻辑没错，是测试锚在了过去。

口径和 mvp/parser.js 保持一致：
- 一周从周一开始
- "下周三" = 下个自然周的周三（周一 + 7 + 3 - 1）
- "周四" = 本周周四，当天已过则顺延到下周
- "本月3号" = 本月3号，已过则顺延到下个月3号
"""

import calendar
from datetime import date, timedelta

CN_WEEKDAY = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7}


def today():
    return date.today()


def iso(d):
    return d.isoformat()


def day_iso(offset):
    """距今 offset 天的 ISO 日期（offset 可以是负数）。"""
    return iso(today() + timedelta(days=offset))


def start_of_week(d=None):
    """本周一。"""
    d = d or today()
    return d - timedelta(days=d.weekday())


def _next_month(d):
    return date(d.year + (1 if d.month == 12 else 0), 1 if d.month == 12 else d.month + 1, 1)


def bare_weekday_iso(cn, d=None):
    """裸星期：本周该星期几，当天已过则顺延一周。"""
    d = d or today()
    parsed = start_of_week(d) + timedelta(days=CN_WEEKDAY[cn] - 1)
    if parsed < d:
        parsed += timedelta(days=7)
    return iso(parsed)


def next_week_weekday_iso(cn, d=None):
    """"下周三"：下一个自然周的周三。"""
    d = d or today()
    return iso(start_of_week(d) + timedelta(days=CN_WEEKDAY[cn] - 1 + 7))


def this_week_weekday_iso(cn, d=None):
    """"本周三"：本周三，当天已过则顺延一周。"""
    d = d or today()
    parsed = start_of_week(d) + timedelta(days=CN_WEEKDAY[cn] - 1)
    if parsed < d:
        parsed += timedelta(days=7)
    return iso(parsed)


def month_day_iso(day, prefix="本月", d=None):
    """"本月3号"/"下个月3号"，含"已过顺延到下个月"的规则。"""
    d = d or today()
    if prefix.startswith("下"):
        first = _next_month(d)
        return iso(date(first.year, first.month, min(day, calendar.monthrange(first.year, first.month)[1])))
    this = date(d.year, d.month, min(day, calendar.monthrange(d.year, d.month)[1]))
    if this < d:
        first = _next_month(d)
        return iso(date(first.year, first.month, min(day, calendar.monthrange(first.year, first.month)[1])))
    return iso(this)


def month_end_iso(prefix="本月", d=None):
    """"本月底"/"下个月底"。"""
    d = d or today()
    if prefix.startswith("下"):
        first = _next_month(d)
        last = date(first.year + (1 if first.month == 12 else 0),
                    1 if first.month == 12 else first.month + 1, 1) - timedelta(days=1)
        return iso(last)
    return iso(date(d.year, d.month, calendar.monthrange(d.year, d.month)[1]))


def month_day_is_shifted(day, prefix="本月", d=None):
    """本月某天号是否已经过去（用于动态切换断言口径）。"""
    d = d or today()
    if prefix.startswith("下"):
        return False
    return date(d.year, d.month, min(day, calendar.monthrange(d.year, d.month)[1])) < d


def pure_month_day_iso(month, day, d=None):
    """只写月日（"12月3日"）：今年该月该日，已过则顺延到明年。

    注意这条和 "本月3号" 不是同一套规则：
    前者顺延一年，后者顺延一个月。
    """
    d = d or today()
    parsed = date(d.year, month, min(day, calendar.monthrange(d.year, month)[1]))
    if parsed < d:
        parsed = date(d.year + 1, month, min(day, calendar.monthrange(d.year + 1, month)[1]))
    return iso(parsed)
