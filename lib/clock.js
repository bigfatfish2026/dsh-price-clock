/**
 * dsh-price-clock — DeepSeek 峰谷价时段与节假日判据（纯函数）
 *
 * 现行官方规则（deepseek 价格页，2026-11-14 核对，原文见 README）：
 *   高峰时段：北京时间周一至周五（不含中国法定节假日）09:00–12:00、14:00–18:00
 *   空闲时段：其余全部时间，含周末与中国法定节假日全天，价格是高峰的一半
 *
 * 2025-09-05 之前那套「每天 00:30–08:30 错峰半价」已经取消，别再按那个算。
 *
 * 这个文件不 import 任何 dsh 包，dsh-memory 可以直接 import：
 *   import { isCheapNow } from '~/fatfish/plugins/dsh-price-clock/lib/clock.js';
 *
 * 时区一律按 Asia/Shanghai 算，不读进程本地时区。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TIME_ZONE = 'Asia/Shanghai';

/** 插件自带的节假日表（可用配置 dataPath 换掉） */
export const DEFAULT_DATA_PATH = fileURLToPath(new URL('../data/holidays.json', import.meta.url));

/** 日期按北京时间、不含时区串时也按北京时间解析，避免本机 TZ 掺进来 */
const NAIVE_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

const MIN = 60_000;
const DAY = 86_400_000;
const COARSE = 15 * MIN;
/** 粗扫最远看多少天：春节连休 9 天 + 前后周末，40 天足够 */
const SCAN_DAYS = 40;

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export const DEFAULT_CONFIG = Object.freeze({
  /**
   * official（默认）：官方原文口径——周末与法定节假日全天半价，调休上班的周末照样半价。
   * cn-workday：中国政府工作日口径——调休上班日按工作日算，可能落进高峰窗口。
   */
  holidayMode: 'official',
  /** 高峰窗口，HH:MM-HH:MM；其余时间自动算半价。支持跨夜写法，比如 22:00-02:00 */
  peakWindows: ['09:00-12:00', '14:00-18:00'],
  /** 额外强制半价窗口（只在普通工作日生效），默认空：规则完全由 peakWindows 反推 */
  cheapWindows: [],
  dataPath: DEFAULT_DATA_PATH,
  /** 档位对外叫什么，写进 priceTier 字段 */
  tierNames: { peak: 'peak', cheap: 'off-peak' },
  /** 半价倍率，写进 multiplier 字段给上层算账用 */
  cheapMultiplier: 0.5,
});

const EMPTY_DATA = Object.freeze({
  version: 'missing',
  updatedAt: null,
  coveredYears: [],
  source: [],
  holiday: {},
  workday: {},
  missing: true,
});

const pad2 = (n) => String(n).padStart(2, '0');
const hm = (p) => `${pad2(p.hour)}:${pad2(p.minute)}`;

let formatter = null;

/** 北京时间的年月日时分秒与星期，全部靠 Intl 拿，跟进程 TZ 无关 */
export function beijingParts(instant) {
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  }
  const parts = Object.create(null);
  for (const part of formatter.formatToParts(new Date(instant))) parts[part.type] = part.value;
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekdayIndex: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    date: `${year}-${pad2(month)}-${pad2(day)}`,
    minuteOfDay: hour * 60 + minute,
  };
}

/**
 * 任意时间输入 → epoch 毫秒。
 * 不带时区的串（「2026-11-14 03:00」「2026-11-14T03:00」）按北京时间解释。
 */
export function toInstant(value) {
  if (value === undefined || value === null || value === '') return Date.now();
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) throw new TypeError('时间看不懂：Invalid Date');
    return ms;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`时间看不懂：${value}`);
    return value;
  }
  const text = String(value).trim();
  const naive = NAIVE_ISO.exec(text);
  if (naive) {
    const [, y, mo, d, h = '00', mi = '00', s = '00'] = naive;
    const ms = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}+08:00`);
    if (!Number.isFinite(ms)) throw new TypeError(`时间看不懂：${value}`);
    return ms;
  }
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) throw new TypeError(`时间看不懂：${value}`);
  return ms;
}

/** epoch 毫秒 → 带 +08:00 的 ISO 串（北京时间，不换成 Z） */
export function beijingIso(instant) {
  const p = beijingParts(instant);
  return `${p.date}T${hm(p)}:${pad2(p.second)}+08:00`;
}

function dateAddDays(date, delta) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + delta * DAY);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

function weekdayOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * 解析窗口串。24:00 当结束点合法（= 1440），起点上限 23:59。
 * 起止相同或格式不对返回 null，由调用方丢掉。
 */
export function parseWindow(spec) {
  if (typeof spec !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(spec.trim());
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  if (start > 1439 || end > 1440 || start === end) return null;
  return { spec: spec.trim(), start, end, crossMidnight: end < start };
}

/** 配置归一：非法值回落默认，别让配置把判定搞崩 */
export function normalizeConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const pickWindows = (list, fallback) => {
    const parsed = (Array.isArray(list) ? list : []).map(parseWindow).filter(Boolean);
    if (parsed.length > 0) return parsed;
    return fallback.map(parseWindow).filter(Boolean);
  };
  const tierNames = source.tierNames && typeof source.tierNames === 'object'
    ? {
        peak: String(source.tierNames.peak ?? DEFAULT_CONFIG.tierNames.peak),
        cheap: String(source.tierNames.cheap ?? DEFAULT_CONFIG.tierNames.cheap),
      }
    : { ...DEFAULT_CONFIG.tierNames };
  const multiplier = Number(source.cheapMultiplier);
  return {
    holidayMode: source.holidayMode === 'cn-workday' ? 'cn-workday' : 'official',
    peakWindows: pickWindows(source.peakWindows, DEFAULT_CONFIG.peakWindows),
    // 额外半价窗口没有默认值：写了才算
    cheapWindows: (Array.isArray(source.cheapWindows) ? source.cheapWindows : []).map(parseWindow).filter(Boolean),
    dataPath: typeof source.dataPath === 'string' && source.dataPath ? source.dataPath : DEFAULT_DATA_PATH,
    tierNames,
    cheapMultiplier: Number.isFinite(multiplier) && multiplier > 0 ? multiplier : DEFAULT_CONFIG.cheapMultiplier,
  };
}

function normalizeData(raw) {
  const holiday = raw && typeof raw.holiday === 'object' && raw.holiday ? raw.holiday : {};
  const workday = raw && typeof raw.workday === 'object' && raw.workday ? raw.workday : {};
  const years = Array.isArray(raw?.coveredYears)
    ? raw.coveredYears.map(Number).filter((n) => Number.isInteger(n))
    : [];
  return {
    version: typeof raw?.version === 'string' ? raw.version : 'unknown',
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
    coveredYears: years,
    source: Array.isArray(raw?.source) ? raw.source.filter((s) => typeof s === 'string') : [],
    holiday,
    workday,
    missing: false,
  };
}

let dataCache = null;

/**
 * 读节假日表。文件缺失 / JSON 坏了都不抛：返回空表并打 missing 标记，
 * 上层据此写「表外日期，按普通工作日处理」。按 mtime 缓存，改文件不用重启。
 */
export function loadHolidayData(dataPath = DEFAULT_DATA_PATH) {
  const abs = path.resolve(dataPath);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    dataCache = { path: abs, mtimeMs: -1, data: EMPTY_DATA };
    return EMPTY_DATA;
  }
  if (dataCache && dataCache.path === abs && dataCache.mtimeMs === stat.mtimeMs) return dataCache.data;
  try {
    const data = normalizeData(JSON.parse(fs.readFileSync(abs, 'utf8')));
    dataCache = { path: abs, mtimeMs: stat.mtimeMs, data };
    return data;
  } catch {
    dataCache = { path: abs, mtimeMs: stat.mtimeMs, data: EMPTY_DATA };
    return EMPTY_DATA;
  }
}

/** 这一天的性质：是否节假日 / 调休 / 周末 / 表外，以及是否整天半价 */
export function dayInfo(date, weekdayIndex, data, cfg) {
  const holidayName = Object.prototype.hasOwnProperty.call(data.holiday, date) ? data.holiday[date] : null;
  const makeupName = Object.prototype.hasOwnProperty.call(data.workday, date) ? data.workday[date] : null;
  const isHoliday = holidayName !== null;
  const isMakeupWorkday = makeupName !== null;
  const isWeekend = weekdayIndex === 0 || weekdayIndex === 6;
  const year = Number(date.slice(0, 4));
  const tableCovered = data.coveredYears.includes(year);

  let allCheap;
  let kind;
  let reason;

  if (cfg.holidayMode === 'cn-workday' && isMakeupWorkday) {
    // 国内工作日口径：调休上班优先，周末也当工作日，高峰窗口照常生效
    allCheap = false;
    kind = 'makeup-workday';
    reason = `调休上班（${makeupName}）`;
  } else if (isHoliday) {
    allCheap = true;
    kind = 'holiday';
    reason = isWeekend ? `法定节假日·${holidayName}（与周末连休）` : `法定节假日·${holidayName}`;
  } else if (isWeekend) {
    allCheap = true;
    kind = 'weekend';
    reason = isMakeupWorkday ? `周末（${makeupName}，官方口径仍半价）` : '周末';
  } else if (!tableCovered) {
    allCheap = false;
    kind = 'out-of-table';
    reason = '表外日期（按普通工作日）';
  } else {
    allCheap = false;
    kind = 'workday';
    reason = '普通工作日';
  }

  return { holidayName, makeupName, isHoliday, isMakeupWorkday, isWeekend, tableCovered, allCheap, kind, reason };
}

function hitsSameDay(minuteOfDay, windows) {
  for (const w of windows) {
    if (w.crossMidnight) {
      if (minuteOfDay >= w.start) return w;
    } else if (minuteOfDay >= w.start && minuteOfDay < w.end) {
      return w;
    }
  }
  return null;
}

function hitsCrossTail(minuteOfDay, windows) {
  for (const w of windows) {
    if (w.crossMidnight && minuteOfDay < w.end) return w;
  }
  return null;
}

/**
 * 某一瞬时是峰价还是半价。
 * 判定顺序：额外半价窗口 > 整天半价的日子 > 当天高峰窗口 > 前一天跨夜高峰窗口。
 */
export function tierAt(instant, cfg = DEFAULT_CONFIG, data = loadHolidayData(cfg.dataPath)) {
  const ms = typeof instant === 'number' ? instant : toInstant(instant);
  const p = beijingParts(ms);
  const info = dayInfo(p.date, p.weekdayIndex, data, cfg);

  const cheapHit = hitsSameDay(p.minuteOfDay, cfg.cheapWindows)
    ?? hitsCrossTail(p.minuteOfDay, cfg.cheapWindows);
  if (cheapHit) return { ms, isCheap: true, isPeak: false, parts: p, info, reason: `额外半价窗口 ${cheapHit.spec}` };

  if (info.allCheap) return { ms, isCheap: true, isPeak: false, parts: p, info, reason: info.reason };

  const peakHit = hitsSameDay(p.minuteOfDay, cfg.peakWindows);
  if (peakHit) return { ms, isCheap: false, isPeak: true, parts: p, info, reason: `高峰窗口 ${peakHit.spec}` };

  const prevDate = dateAddDays(p.date, -1);
  const prevInfo = dayInfo(prevDate, weekdayOf(prevDate), data, cfg);
  if (!prevInfo.allCheap) {
    const tail = hitsCrossTail(p.minuteOfDay, cfg.peakWindows);
    if (tail) return { ms, isCheap: false, isPeak: true, parts: p, info, reason: `前一天高峰窗口 ${tail.spec} 跨夜` };
  }

  return { ms, isCheap: true, isPeak: false, parts: p, info, reason: '高峰窗口之外' };
}

/** 这一瞬时是不是半价（唯一判据，dsh-memory 用这个） */
export function isCheapNow(now, cfg = DEFAULT_CONFIG, data) {
  const config = normalizeConfig(cfg);
  return tierAt(toInstant(now), config, data ?? loadHolidayData(config.dataPath)).isCheap;
}

/** 当前半价段 [from, to)；不便宜时返回 null */
function cheapSpan(ms, cfg, data) {
  const base = Math.floor(ms / MIN) * MIN;
  const limit = SCAN_DAYS * 24 * 60; // 分钟数上限，防止规则写坏时死循环

  let start = base;
  for (let n = 0; n < limit; n += COARSE / MIN) {
    const cand = start - COARSE;
    if (!tierAt(cand, cfg, data).isCheap) break;
    start = cand;
  }
  for (let x = start - COARSE; x < start; x += MIN) {
    if (tierAt(x, cfg, data).isCheap) {
      start = x;
      break;
    }
  }

  let end = base;
  for (let n = 0; n < limit; n += COARSE / MIN) {
    const cand = end + COARSE;
    if (!tierAt(cand, cfg, data).isCheap) break;
    end = cand;
  }
  for (let x = end + MIN; x <= end + COARSE; x += MIN) {
    if (!tierAt(x, cfg, data).isCheap) {
      end = x;
      break;
    }
  }
  return { from: start, to: end };
}

function describeSpan(fromMs, toMs, cfg, data) {
  const from = beijingParts(fromMs);
  const to = beijingParts(toMs);
  const wholeDay = from.hour === 0 && from.minute === 0 && from.second === 0
    && toMs - fromMs === DAY && to.hour === 0 && to.minute === 0;
  if (wholeDay) {
    const info = dayInfo(from.date, from.weekdayIndex, data, cfg);
    return `${from.date} 全天（${info.reason}）`;
  }
  const left = from.hour === 0 && from.minute === 0 ? '00:00' : hm(from);
  return `${from.date.slice(5)} ${left} → ${to.date.slice(5)} ${hm(to)}`;
}

/** 下一次峰谷切换的时刻（epoch 毫秒），找不到就 null */
function nextSwitch(ms, cfg, data) {
  const cur = tierAt(ms, cfg, data).isCheap;
  const base = Math.floor(ms / MIN) * MIN;
  let t = base;
  for (let n = 0; n < SCAN_DAYS * 96; n += 1) {
    const cand = t + COARSE;
    if (tierAt(cand, cfg, data).isCheap !== cur) {
      for (let x = t + MIN; x <= cand; x += MIN) {
        if (tierAt(x, cfg, data).isCheap !== cur) return x;
      }
      return cand;
    }
    t = cand;
  }
  return null;
}

function tableNote(data, year) {
  if (data.missing) return '节假日表文件缺失，全部日期按普通工作日处理';
  if (!data.coveredYears.includes(year)) {
    const range = data.coveredYears.length
      ? `${Math.min(...data.coveredYears)}–${Math.max(...data.coveredYears)}`
      : '空';
    return `表外日期（${year} 年不在表内，表覆盖 ${range}），按普通工作日处理`;
  }
  return null;
}

/**
 * 一次快照：现在（或 at）的完整判据。
 * @param {Date|number|string} [now]
 * @param {object} [options] 配置对象本身，或 { config, data }
 */
export function nowSnapshot(now, options = {}) {
  const config = options && typeof options === 'object' && options.config
    ? options.config
    : options;
  const cfg = normalizeConfig(config);
  const data = (options && options.data) || loadHolidayData(cfg.dataPath);
  const ms = toInstant(now);
  const p = beijingParts(ms);
  const info = dayInfo(p.date, p.weekdayIndex, data, cfg);
  const tier = tierAt(ms, cfg, data);
  const isCheap = tier.isCheap;
  const span = isCheap ? cheapSpan(ms, cfg, data) : null;
  const next = nextSwitch(ms, cfg, data);
  const note = tableNote(data, p.year);

  return {
    iso: new Date(ms).toISOString(),
    beijingTime: `${p.date} ${hm(p)}:${pad2(p.second)}`,
    date: p.date,
    weekday: WEEKDAY_NAMES[p.weekdayIndex],
    isHoliday: info.isHoliday,
    holidayName: info.holidayName,
    isMakeupWorkday: info.isMakeupWorkday,
    isWeekend: info.isWeekend,
    isCheap,
    isPeak: tier.isPeak,
    priceTier: isCheap ? cfg.tierNames.cheap : cfg.tierNames.peak,
    cheapWindow: span
      ? { from: beijingIso(span.from), to: beijingIso(span.to), label: describeSpan(span.from, span.to, cfg, data) }
      : null,
    nextSwitchAt: next === null ? null : beijingIso(next),
    nextSwitchIn: next === null ? null : next - ms,
    dayKind: info.kind,
    dayReason: info.reason,
    holidayMode: cfg.holidayMode,
    tableCovered: info.tableCovered,
    tableNote: note,
    dataVersion: data.version,
    dataYears: [...data.coveredYears],
    multiplier: isCheap ? cfg.cheapMultiplier : 1,
  };
}

/** 把毫秒说成人话，工具文本用 */
export function humanDuration(ms) {
  if (!Number.isFinite(ms)) return '未知';
  if (ms < 0) return '已过去';
  const totalMinutes = Math.round(ms / MIN);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分`;
}
