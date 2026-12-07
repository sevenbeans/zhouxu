const WEEKDAY_MAP = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  // 周一为一周起点，所以周日是 7 而不是 0。
  // 早先写成 0 会让"下周日"落到本周日，整整差一周。
  日: 7,
  天: 7,
};

const WEEKDAY_NAMES = {
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
  7: "周日",
};

const ACTION_WORDS = [
  "提交",
  "交",
  "报名",
  "投递",
  "笔试",
  "面试",
  "宣讲",
  "截止",
  "答辩",
  "汇报",
  "交付",
  "确认",
  "参加",
  "参加",
  "预约",
  "面试",
  "开题",
  "考试",
  "review",
  "整理",
  "填写",
  "上传",
  "下载",
  "参加",
];

function toIso(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function startOfWeek(date) {
  const result = new Date(date);
  const weekday = result.getDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  result.setDate(result.getDate() + offset);
  result.setHours(0, 0, 0, 0);
  return result;
}

const CN_DIGITS = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/**
 * 中文数字只能匹配成完整的合法数字：十、十五、二十三、两……
 * 早先这里用的是宽松字符类 [一二两三四五六七八九十]{1,3}，
 * 遇到"下周一两点半"会从"周一"的"一"开始贪心匹配，把"一两点"当成一个词，
 * 转数字失败后整个时刻解析直接放弃——于是"两点半"单写能认，带"周一"就不行。
 */
const CN_NUM = "(?:[一二三四五六七八九]十[一二三四五六七八九]?|十[一二三四五六七八九]?|[一二两三四五六七八九])";

/**
 * 上下午的判断词。"今晚""明晚"这类说法里没有"上/下"字，
 * 但意思一样是晚上；早先词表里只有"晚上"，"今晚8点"会被判成早上 8 点。
 */
const PERIOD_WORDS = /上午|早上|凌晨|下午|晚上|傍晚|中午|今晚|明晚|昨晚|今早|明早|夜里|夜间/;
const PERIOD_PM = /下午|晚上|傍晚|今晚|明晚|昨晚|夜里|夜间/;
const PERIOD_AM = /上午|早上|凌晨|今早|明早/;

/**
 * 中文数字转阿拉伯数字，支持到九十九。
 * "两天后""三号""十号"这类写法在中文里比阿拉伯数字常见，
 * 用户不该被迫先把中文换成数字才能用。
 */
function chineseToNumber(text) {
  const source = String(text || "").trim();
  if (!source) return null;
  if (/^\d+$/.test(source)) return Number(source);
  if (source === "十") return 10;
  const withTen = source.match(/^([一二两三四五六七八九])?十([一二两三四五六七八九])?$/);
  if (withTen) {
    const tens = withTen[1] ? CN_DIGITS[withTen[1]] : 1;
    const ones = withTen[2] ? CN_DIGITS[withTen[2]] : 0;
    return tens * 10 + ones;
  }
  if (/^[一二两三四五六七八九]$/.test(source)) return CN_DIGITS[source];
  return null;
}

/**
 * 取某月的第几天，超出该月天数就压到最后一天。
 * new Date(2026, 1, 31) 会变成 3 月 3 日，这里要避免。
 */
function dayInMonth(year, monthIndex, day) {
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return new Date(year, monthIndex, Math.min(day, lastDay));
}

/**
 * 从自然语言中解析日期表达。
 * 只解析有明确指向的表达，解析不到就返回 null，绝不猜测。
 * 返回 matched 让调用方展示"根据原文推算"，把判断权交还用户。
 */
function parseDateExpression(text, today) {
  if (!text) return null;
  const source = String(text);

  const absolute = source.match(
    /(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*日?/,
  );
  if (absolute) {
    const [, year, month, day] = absolute;
    const parsed = new Date(Number(year), Number(month) - 1, Number(day));
    if (!Number.isNaN(parsed.getTime())) {
      return {
        date: toIso(parsed),
        matched: absolute[0],
        basis: "原文包含完整日期",
        needsConfirmation: true,
      };
    }
  }

  const monthDay = source.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
  if (monthDay) {
    const [, month, day] = monthDay;
    let parsed = new Date(today.getFullYear(), Number(month) - 1, Number(day));
    if (parsed < today) {
      parsed = new Date(today.getFullYear() + 1, Number(month) - 1, Number(day));
    }
    return {
      date: toIso(parsed),
      matched: monthDay[0],
      basis: `原文只有月日，按今年 ${month} 月处理`,
      needsConfirmation: true,
    };
  }

  // "下个月3号""这个月十五号""本月底"这类带前缀的月日。
  // 中文里"下个月3号"比"12月3号"更常见，而且"下个月"必须按下个月算，
  // 所以这一支要排在纯月日之前。
  const prefixedMonthDay = source.match(
    new RegExp(
      `(下+个?月|下月|这个月|本月|这月|下个?星期)?\\s*(${CN_NUM}|\\d{1,2})\\s*[号日](?![额])`,
    ),
  );
  const monthEnd = source.match(/(下+个?月|下月|这个月|本月|这月)\s*(?:底|末)/);
  if (prefixedMonthDay || monthEnd) {
    let parsed = null;
    let matched = "";
    let basis = "";
    if (monthEnd) {
      const isNext = monthEnd[1].startsWith("下");
      parsed = new Date(today.getFullYear(), today.getMonth() + (isNext ? 1 : 0) + 1, 0);
      matched = monthEnd[0];
      basis = isNext ? "原文写的是下个月底，按下个月最后一天计算" : "原文写的是本月底，按本月最后一天计算";
    } else {
      const prefix = prefixedMonthDay[1] || "";
      const day = chineseToNumber(prefixedMonthDay[2]);
      if (day) {
        const isNext = prefix.startsWith("下");
        const monthIndex = today.getMonth() + (isNext ? 1 : 0);
        parsed = dayInMonth(today.getFullYear(), monthIndex, day);
        let shifted = false;
        if (!isNext && parsed < today) {
          parsed = dayInMonth(today.getFullYear(), monthIndex + 1, day);
          shifted = true;
        }
        matched = prefixedMonthDay[0];
        const label = isNext ? "下个月" : "本月";
        if (isNext) {
          basis = `原文写的是${prefixedMonthDay[0].trim()}`;
        } else {
          basis = shifted
            ? `原文写的是${label}${day}号，但${label}${day}号已经过去，按下个月计算`
            : `原文写的是${label}${day}号`;
        }
      }
    }
    if (parsed && !Number.isNaN(parsed.getTime())) {
      return {
        date: toIso(parsed),
        matched,
        basis,
        needsConfirmation: true,
      };
    }
  }

  const relativeDay = source.match(/(\d{1,3})\s*天(?:后|之后|之内|以内|内)/);
  if (relativeDay) {
    const days = Number(relativeDay[1]);
    const parsed = new Date(today);
    parsed.setDate(parsed.getDate() + days);
    const isWindow = /内/.test(relativeDay[0]);
    return {
      date: toIso(parsed),
      matched: relativeDay[0],
      basis: isWindow
        ? `原文写的是 ${days} 天内，按最后一天（${days} 天后）计算`
        : `原文写的是 ${days} 天后`,
      needsConfirmation: true,
    };
  }

  // "两天后""三天之后""十天后"：中文数字的相对天数。
  const cnRelativeDay = source.match(new RegExp(`(${CN_NUM})\\s*天(?:后|之后|之内|以内|内)`));
  if (cnRelativeDay) {
    const days = chineseToNumber(cnRelativeDay[1]);
    if (days) {
      const parsed = new Date(today);
      parsed.setDate(parsed.getDate() + days);
      const isWindow = /内/.test(cnRelativeDay[0]);
      return {
        date: toIso(parsed),
        matched: cnRelativeDay[0],
        basis: isWindow
          ? `原文写的是 ${days} 天内，按最后一天（${days} 天后）计算`
          : `原文写的是 ${days} 天后`,
        needsConfirmation: true,
      };
    }
  }

  // "一周后""两周后"
  const cnRelativeWeek = source.match(/([一二两三四五六七八九十])周(?:后|之[后内]|以内)/);
  if (cnRelativeWeek) {
    const weeks = chineseToNumber(cnRelativeWeek[1]);
    if (weeks) {
      const parsed = new Date(today);
      parsed.setDate(parsed.getDate() + weeks * 7);
      return {
        date: toIso(parsed),
        matched: cnRelativeWeek[0],
        basis: `原文写的是 ${weeks} 周后`,
        needsConfirmation: true,
      };
    }
  }

  const weekBase = startOfWeek(today);
  const weekdayMatch = source.match(
    /(下+个?周|下星期|这周|本周|这个星期|下个星期)([一二三四五六日天])/,
  );
  if (weekdayMatch) {
    const prefix = weekdayMatch[1];
    const target = WEEKDAY_MAP[weekdayMatch[2]];
    const nextWeek = prefix.startsWith("下");
    const offset = nextWeek ? 7 : 0;
    const parsed = new Date(weekBase);
    parsed.setDate(parsed.getDate() + offset + target - 1);
    if (!nextWeek && parsed < today) {
      parsed.setDate(parsed.getDate() + 7);
    }
    return {
      date: toIso(parsed),
      matched: weekdayMatch[0],
      basis: nextWeek
        ? `原文写的是下${WEEKDAY_NAMES[target]}，已按下周计算`
        : `原文写的是本${WEEKDAY_NAMES[target]}`,
      needsConfirmation: true,
    };
  }

  // 只写"周四"这类不带"本/下"的星期：按本周该星期几计算，已经过去则顺延到下周
  const bareWeekday = source.match(/(?:周|星期|礼拜)([一二三四五六日天])/);
  if (bareWeekday) {
    const target = WEEKDAY_MAP[bareWeekday[1]];
    const parsed = new Date(weekBase);
    parsed.setDate(parsed.getDate() + target - 1);
    if (parsed < today) {
      parsed.setDate(parsed.getDate() + 7);
    }
    return {
      date: toIso(parsed),
      matched: bareWeekday[0],
      basis: `原文只写了${WEEKDAY_NAMES[target]}，按本周${WEEKDAY_NAMES[target]}计算，若当天已过则顺延到下周`,
      needsConfirmation: true,
    };
  }

  const dayLater = source.match(/大后天|大後天/);
  if (dayLater) {
    const parsed = new Date(today);
    parsed.setDate(parsed.getDate() + 3);
    return {
      date: toIso(parsed),
      matched: dayLater[0],
      basis: "原文写的是大后天",
      needsConfirmation: true,
    };
  }

  if (/后天|後天/.test(source)) {
    const parsed = new Date(today);
    parsed.setDate(parsed.getDate() + 2);
    return {
      date: toIso(parsed),
      matched: "后天",
      basis: "原文写的是后天",
      needsConfirmation: true,
    };
  }

  if (/明天|明日|次日/.test(source)) {
    const parsed = new Date(today);
    parsed.setDate(parsed.getDate() + 1);
    return {
      date: toIso(parsed),
      matched: source.match(/明天|明日|次日/)[0],
      basis: "原文写的是明天",
      needsConfirmation: true,
    };
  }

  if (/今天|今日|当天|今晚/.test(source)) {
    return {
      date: toIso(today),
      matched: source.match(/今天|今日|当天|今晚/)[0],
      basis: "原文写的是今天",
      needsConfirmation: true,
    };
  }

  if (/本周内|这周内|本星期内/.test(source)) {
    const parsed = new Date(weekBase);
    parsed.setDate(parsed.getDate() + 6);
    return {
      date: toIso(parsed),
      matched: "本周内",
      basis: "原文写的是本周内，按本周日计算",
      needsConfirmation: true,
    };
  }

  if (/下周|下星期/.test(source)) {
    const parsed = new Date(weekBase);
    parsed.setDate(parsed.getDate() + 13);
    return {
      date: toIso(parsed),
      matched: source.match(/下周|下星期/)[0],
      basis: "原文写的是下周，按下周日计算",
      needsConfirmation: true,
    };
  }

  if (/月底|月末/.test(source)) {
    const parsed = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    return {
      date: toIso(parsed),
      matched: source.match(/月底|月末/)[0],
      basis: "原文写的是月底，按本月最后一天计算",
      needsConfirmation: true,
    };
  }

  return null;
}

const CATEGORY_WORDS = {
  school: [
    "作业",
    "论文",
    "实验报告",
    "课程",
    "考试",
    "期末",
    "期中",
    "答辩",
    "预习",
    "复习",
    "习题",
    "课堂",
    "选课",
    "随堂测验",
    "测验",
    "补考",
  ],
  // 不放"报告"这种泛词：它会把"实验报告"误判成实习任务。
  internship: ["实习", "组会", "周报", "日报", "月报", "交付", "上线", "需求", "转正", "甲方", "值班"],
  recruiting: ["投递", "网申", "简历", "报名", "宣讲会", "宣讲", "双选会", "招聘会", "测评", "笔试", "面试", "复试", "群面", "offer", "录用意向", "招聘", "校招", "提前批", "秋招", "春招"],
  civil: ["考公", "公务员", "国考", "省考", "选调", "选调生", "事业单位", "事业编", "教师招聘", "教师资格", "招警", "公安招警", "三支一扶", "西部计划", "军队文职", "遴选", "公选", "事业单位联考", "法考", "司法考试"],
};

const STATUS_WORDS = [
  { status: "exam", label: "笔试", words: ["笔试", "机考", "笔试通知"] },
  // 考试和笔试不是一回事：笔试是招聘流程里的一环，考试是学校或资格考。
  // 但两者都是"人必须到场"，登记的是开始时刻而不是截止时刻，
  // 早先这里漏了"考试"，期末考会被当成作业按截止时刻处理。
  {
    status: "test",
    label: "考试",
    words: ["考试", "期末考", "随堂测验", "测验", "统考", "模考", "补考", "法考"],
  },
  { status: "interview", label: "面试", words: ["面试", "复试", "群面", "一面", "二面", "三面"] },
  { status: "meeting", label: "会议", words: ["腾讯会议", "会议", "汇报", "宣讲", "双选会", "答辩", "培训", "讲座", "沙龙", "辅导", "组会"] },
  { status: "result", label: "结果", words: ["体检", "政审", "公示", "资格复审", "考察", "录取名单"] },
  { status: "submitted", label: "已投递", words: ["投递", "网申", "简历", "报名", "双选会"] },
];

const CAMPUS_HINTS = ["秋招", "校招", "提前批", "春招"];

function firstMatch(text, words) {
  for (const word of words) {
    if (text.includes(word)) return word;
  }
  return "";
}

/**
 * 从原文推断分类和进度。
 * 只做预填，用户可以在确认页改，返回命中的关键词便于说明依据。
 */
function inferTask(text) {
  const source = String(text || "");
  if (!source.trim()) return null;

  const schoolWord = firstMatch(source, CATEGORY_WORDS.school);
  const internshipWord = firstMatch(source, CATEGORY_WORDS.internship);
  const recruitingWord = firstMatch(source, CATEGORY_WORDS.recruiting);
  const civilWord = firstMatch(source, CATEGORY_WORDS.civil);
  const campusWord = firstMatch(source, CAMPUS_HINTS);

  let category = "recruiting";
  let categoryWord = recruitingWord;
  // 考公优先：原文出现"国考/省考/选调/事业单位"这类词时，
  // 即使同时出现"报名""笔试"，也应该归到考公而不是秋招。
  if (civilWord) {
    category = "civil";
    categoryWord = civilWord;
  } else if (internshipWord && !campusWord) {
    category = "internship";
    categoryWord = internshipWord;
  } else if (schoolWord && !recruitingWord) {
    category = "school";
    categoryWord = schoolWord;
  } else if (recruitingWord) {
    category = "recruiting";
    categoryWord = recruitingWord;
  } else if (internshipWord) {
    category = "internship";
    categoryWord = internshipWord;
  } else if (schoolWord) {
    category = "school";
    categoryWord = schoolWord;
  }

  let status = "todo";
  let statusWord = "";
  for (const rule of STATUS_WORDS) {
    const word = firstMatch(source, rule.words);
    if (word) {
      status = rule.status;
      statusWord = word;
      break;
    }
  }
  if (status === "todo") {
    if (category === "school") {
      status = "coursework";
      statusWord = schoolWord;
    } else if (category === "internship") {
      status = "todo";
      statusWord = internshipWord;
    }
  }
  // 考公的"报名/缴费"还没交，不能标成"已投递"，标成"待提交"更贴近用户心理。
  if (category === "civil" && status === "submitted") {
    status = "coursework";
    statusWord = statusWord || civilWord;
  }

  return { category, status, categoryWord, statusWord };
}

function parseTimeExpression(text) {
  if (!text) return null;
  const source = String(text);
  // 时刻既可能是"14:30""2点半"，也可能是"两点半""九点半""下午三点"。
  // 中文里写"两点半"的人很多，不该被迫先换成数字。
  // 冒号写法的分钟固定两位；"点"后面的分钟必须是一段完整的数字，
  // 否则"3点5001期末考"里的 5001 会被截成 50 分钟。
  const match = source.match(
    new RegExp(
      `(\\d{1,2}|${CN_NUM})\\s*(?:[:：]\\s*(\\d{2})|点\\s*(\\d{1,2}(?!\\d)\\s*分?|${CN_NUM}分?|半)?)`,
    ),
  );
  if (!match) return null;
  const hour = chineseToNumber(match[1]);
  if (hour === null) return null;
  const minuteRaw = match[2] || match[3] || "";
  const minute =
    minuteRaw === "半"
      ? 30
      : minuteRaw
        ? chineseToNumber(minuteRaw.replace("分", "").trim()) || 0
        : 0;
  if (hour > 23 || minute > 59) return null;
  const period = source.match(PERIOD_WORDS);
  let adjusted = hour;
  if (period && PERIOD_PM.test(period[0]) && hour < 12) adjusted = hour + 12;
  if (period && PERIOD_AM.test(period[0]) && hour === 12) adjusted = 0;
  // 没有写上下午的小时：1-6 点按下午理解（"截止3点"多数人说的是下午三点），
  // 7-11 点按早上理解，并在依据里说明这是推算，用户确认页可以改。
  let assumed = "";
  if (!period && hour >= 1 && hour <= 6) {
    adjusted = hour + 12;
    assumed = "按下午理解";
  } else if (!period && hour >= 7 && hour <= 11) {
    assumed = "按早上理解";
  }
  return {
    time: `${String(adjusted).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    matched: match[0],
    assumed,
    needsConfirmation: true,
  };
}

/**
 * 识别"09:30-11:00""9 点到 11 点"这类区间，取结束时刻。
 * 考公笔试的起止时间常常写在一条通知里，两个时刻一次认出来更省事。
 */
function parseEndTimeExpression(text) {
  if (!text) return null;
  const source = String(text);
  // 区间同样支持中文："两点到五点""九点半到十一点"
  const num = `\\d{1,2}|${CN_NUM}`;
  // 冒号分钟固定两位；"点"后面的分钟必须是一段完整的数字，
  // 否则"3点5001"里的 5001 会被截成 50 分钟。
  const span = `(?:[:：]\\s*(\\d{2})|点\\s*(\\d{1,2}(?!\\d)\\s*分?|${CN_NUM}分?|半)?)`;
  const range = source.match(
    new RegExp(
      `(${num})\\s*${span}\\s*(?:-|—|–|~|到|至)\\s*(${num})\\s*${span}`,
    ),
  );
  if (!range) return null;
  const hour = chineseToNumber(range[4]);
  const endMinuteRaw = range[5] || range[6] || "";
  const minute =
    endMinuteRaw === "半"
      ? 30
      : endMinuteRaw
        ? chineseToNumber(endMinuteRaw.replace("分", "").trim()) || 0
        : 0;
  if (hour > 23 || minute > 59) return null;
  const period = source.match(PERIOD_WORDS);
  let adjusted = hour;
  if (period && PERIOD_PM.test(period[0]) && hour < 12) adjusted = hour + 12;
  if (period && PERIOD_AM.test(period[0]) && hour === 12) adjusted = 0;
  // 没写上下午时，结束时刻跟着开始时刻走：
  // "两点到五点"和"2点到5点"一样是 14:00–17:00，而不是 14:00–05:00。
  if (!period) {
    const startHour = chineseToNumber(range[1]);
    if (startHour !== null && startHour >= 1 && startHour <= 6 && hour <= 11) {
      adjusted = hour + 12;
    }
  }
  return {
    endTime: `${String(adjusted).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    matched: range[0],
  };
}

const NOISE_PREFIX = [
  /【[^】]*】/g,
  /\[[^\]]*\]/g,
  /^(招聘|实习|校园招聘|宣讲会|通知|急|重要|转发)[:：\s]*/g,
];

const DATE_NOISE = [
  /\d{4}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}\s*日?/g,
  /\d{1,2}\s*月\s*\d{1,2}\s*日?/g,
  // 中文数字的相对天数："两天后""十天后"
  new RegExp(`(${CN_NUM})\\s*天(?:后|之后|内)`, "g"),
  new RegExp(`(${CN_NUM})\\s*周(?:后|之后|内)`, "g"),
  // 带前缀的月日："下个月3号""这个月十五号""本月底"
  new RegExp(
    `(下+个?月|下月|这个月|本月|这月)\\s*(?:${CN_NUM}|\\d{1,2})\\s*[号日]`,
    "g",
  ),
  /(下+个?月|下月|这个月|本月|这月)\s*(?:底|末)/g,
  new RegExp(`(?:${CN_NUM}|\\d{1,2})\\s*[号日](?![额])`, "g"),
  /(下+个?周|下星期|这周|本周|这个星期|下个星期)[一二三四五六日天]/g,
  /(?:周|星期|礼拜)[一二三四五六日天]/g,
  /\d{1,3}\s*天(?:后|之[后内]|以内)/g,
  /(大后天|大後天|后天|後天|明天|明日|次日|今天|今日|当天|今晚|本周内|这周内|本星期内|下周|下星期|月底|月末)/g,
  // "2点半""两点半"要整体去掉，不能只去掉"2点"留下一个"半"
  new RegExp(
    `(\\d{1,2}|${CN_NUM})\\s*(?:[:：]\\s*\\d{2}|点\\s*(?:\\d{1,2}(?!\\d)\\s*分?|${CN_NUM}分?|半)?)\\s*(上午|下午|晚上|早上|中午)?`,
    "g",
  ),
  /\d{1,2}\s*[:：]\s*\d{2}/g,
  /(上午|下午|晚上|早上|中午|凌晨|傍晚|今晚|明晚|昨晚|今早|明早|夜里|夜间)/g,
];

/**
 * 从一句话里取出可读的事项名称。
 * 优先挑含有动作词的分句；没有动作词就取第一个分句并清理噪声。
 */
function extractTitle(text) {
  if (!text) return "";
  let source = String(text).trim();
  if (!source) return "";

  const segments = source
    .split(/[\n。；;！!？?]/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (!segments.length) return "";

  let picked = segments.find((segment) =>
    ACTION_WORDS.some((word) => segment.includes(word)),
  );
  if (!picked) picked = segments[0];

  let cleaned = picked;
  NOISE_PREFIX.forEach((pattern) => {
    cleaned = cleaned.replace(pattern, "");
  });
  DATE_NOISE.forEach((pattern) => {
    cleaned = cleaned.replace(pattern, " ");
  });
  cleaned = cleaned
    .replace(/(要|需要|得|记得|请)\s*(?=[交提交报名投递面试笔试])/, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  const EDGE_WORDS =
    /^(之前|以前|前|以内|之内|截止前|截止|到|了|的|是|要|得|记得|请|帮我|把|对|关于|在)+|^(截止|投递|报名)\s*(?:到|至|在)\s*/;
  const TAIL_WORDS =
    /(之前|以前|前|以内|之内|截止前|截止到|截止|deadline|到|号|了|的|是|要|得|记得|请)+$/;
  let changed = true;
  while (changed) {
    const before = cleaned;
    cleaned = cleaned.replace(EDGE_WORDS, "").replace(TAIL_WORDS, "");
    cleaned = cleaned.replace(/(截止到|截止在|截止)\s*$/, "");
    changed = cleaned !== before;
  }
  cleaned = cleaned
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s，,。.、:：\-—]+|[\s，,。.、:：\-—]+$/g, "")
    .trim();

  // 整句都是日期的时候，不该把日期当成事项名。
  // 返回空字符串，让确认页显示"待确认"，由用户自己写名称。
  if (!cleaned) {
    return "";
  }
  if (cleaned.length > 28) {
    cleaned = `${cleaned.slice(0, 28)}…`;
  }
  return cleaned;
}

/**
 * 从原文里把会议号、房间号抠出来。
 * "腾讯会议汇报5002" 里的 5002 不是事项名的一部分，
 * 留着会让标题变成噪音，删了又会丢掉开会要用的信息——所以放到补充说明里。
 */
function extractRoomNumber(text) {
  const source = String(text || "");
  const match = source.match(/(\d{3,6})/);
  if (!match) return "";
  const digits = match[1];
  const before = source.slice(0, match.index);
  if (/\d{4}\s*年/.test(source)) return "";
  // 紧跟在时刻后面的 3-6 位数字是编号（课号、房间号、会议号），不是分钟：
  // "3点5001期末考"里的 5001 属于这件事，不该被读成 3:50。
  const afterTime = /(?:[:：]\s*\d{2}|点\s*(?:\d{1,2}(?!\d)\s*分?|半)?)\s*$/.test(before);
  const hasContext = /(会议|汇报|面谈|房间|教室|腾讯|课号|课程号)/.test(source);
  if (!hasContext && !afterTime) return "";
  // 日期的一部分不算编号
  if (!afterTime && /[年月日:：点]\s*$/.test(before)) return "";
  return digits;
}

/**
 * 把一句话拆成多个事项片段。
 *
 * 真实场景里，招聘通知往往一句话里塞两件事：
 * "下周一14:30腾讯产品经理面试，下周一15:00交数据结构课程作业"。
 * 用户只愿意粘一整段，不愿意拆成两次输入。
 *
 * 拆的门槛定得保守：只有当至少两段各自都带日期或时刻表达时才拆。
 * 否则整句当成一件事——"交作业，附上实验报告"不该变成两条事项，
 * "记得带简历"也不该单独变成一条。
 */
function splitClauses(source) {
  const raw = String(source || "").trim();
  if (!raw) return [];
  const parts = raw
    .split(/[，,；;、\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [raw];
  const today = new Date();
  const dated = parts.filter(
    (part) => parseDateExpression(part, today) || parseTimeExpression(part)
  );
  return dated.length >= 2 ? dated : [raw];
}

window.ZhouxuParser = {
  parseDateExpression,
  parseTimeExpression,
  parseEndTimeExpression,
  extractRoomNumber,
  extractTitle,
  inferTask,
  splitClauses,
};
