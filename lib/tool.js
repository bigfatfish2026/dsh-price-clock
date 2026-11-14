/**
 * price_clock 工具：把 nowSnapshot 包成一段人能读的短文本 + 结构化结果。
 * 所有 null 字段都改成省略，别让模型读到一堆 null。
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { humanDuration, normalizeConfig, nowSnapshot } from './clock.js';

const AT_HELP =
  '要查的时刻，ISO 8601，缺省现在。带时区就按给定时区（2026-11-14T10:00:00Z、'
  + '2026-11-14T18:00+08:00）；不带时区（2026-11-14 03:00）按北京时间解释。';

function dropNulls(value) {
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null || item === undefined) continue;
    out[key] = item;
  }
  return out;
}

/** 档位中文名；配置里改了 tierNames 也照原样显示 */
const TIER_ZH = { peak: '高峰时段', 'off-peak': '空闲时段' };

/** 给人读的短文本，四五行的样子 */
export function renderSnapshot(snapshot) {
  // 档位码按配置的 tierNames 走（部署里是 PEAK / OFFPEAK），中文说明按 isCheap 定，
  // 这样即使 tierNames 被改成别的写法，人读的那半句也不会错。
  const tier = snapshot.priceTier;
  const tierZh = TIER_ZH[tier] ?? (snapshot.isCheap ? '空闲时段' : '高峰时段');
  const lines = [
    `北京时间 ${snapshot.beijingTime}（${snapshot.weekday}）`,
    `档位：${tier} ${tierZh}${snapshot.isCheap ? `（半价 ×${snapshot.multiplier}）` : '（标准价）'} · ${snapshot.dayReason}`,
  ];
  if (snapshot.cheapWindow) {
    lines.push(`半价窗口：${snapshot.cheapWindow.label}`);
  }
  if (snapshot.nextSwitchAt) {
    lines.push(`下次切换：${snapshot.nextSwitchAt}（${humanDuration(snapshot.nextSwitchIn)}后）→ ${snapshot.isCheap ? '高峰' : '半价'}`);
  }
  lines.push(
    snapshot.tableNote
      ? `节假日表：${snapshot.tableNote}`
      : `节假日表：${snapshot.dataYears.join('、')} 年在表内（版本 ${snapshot.dataVersion}）`,
  );
  return lines.join('\n');
}

export function applyPriceClockTool(config) {
  const cfg = normalizeConfig(config);
  return defineTool({
    name: 'price_clock',
    description:
      '查 DeepSeek API 在某一刻（默认现在）的价档，北京时间。一次返回五样：'
      + '当前北京时间与星期；今天是不是中国法定节假日、是不是调休上班日；'
      + '此刻是高峰 PEAK 还是半价 OFFPEAK（半价是高峰价的一半）；'
      + '这一次价档从什么时候开始、到什么时候结束；下一次切换的北京时刻与倒计时。'
      + '纯本地查表（节假日表在插件里），不联网。要排费钱的活之前先问它，'
      + '别自己按星期几猜——法定节假日和调休它都算进去了。'
      + '参数 at 可选：不传就是现在，传 ISO 时间就查那一刻。',
    parameters: {
      at: { type: 'string', description: AT_HELP },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          beijingTime: { type: 'string', required: true },
          date: { type: 'string', required: true },
          weekday: { type: 'string', required: true },
          isHoliday: { type: 'boolean', required: true },
          holidayName: { type: 'string' },
          isMakeupWorkday: { type: 'boolean', required: true },
          isWeekend: { type: 'boolean', required: true },
          isCheap: { type: 'boolean', required: true },
          priceTier: { type: 'string', required: true },
          dayReason: { type: 'string', required: true },
          cheapWindowFrom: { type: 'string' },
          cheapWindowTo: { type: 'string' },
          cheapWindowLabel: { type: 'string' },
          nextSwitchAt: { type: 'string' },
          nextSwitchIn: { type: 'number' },
          tableCovered: { type: 'boolean', required: true },
          tableNote: { type: 'string' },
          dataVersion: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    isConcurrencySafe: () => true,
    execute(args = {}) {
      const snapshot = nowSnapshot(args.at, { config: cfg });
      const payload = {
        ...snapshot,
        cheapWindowFrom: snapshot.cheapWindow?.from,
        cheapWindowTo: snapshot.cheapWindow?.to,
        cheapWindowLabel: snapshot.cheapWindow?.label,
      };
      delete payload.cheapWindow;
      delete payload.iso;
      delete payload.isPeak;
      delete payload.holidayMode;
      delete payload.dataYears;
      delete payload.multiplier;
      return { text: renderSnapshot(snapshot), ...dropNulls(payload) };
    },
  });
}
