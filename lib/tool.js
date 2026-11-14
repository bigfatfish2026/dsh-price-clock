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
  const tier = TIER_ZH[snapshot.priceTier] ?? snapshot.priceTier;
  const lines = [
    `北京时间 ${snapshot.beijingTime}（${snapshot.weekday}）`,
    `档位：${tier}${snapshot.isCheap ? `（半价 ×${snapshot.multiplier}）` : '（标准价）'} · ${snapshot.dayReason}`,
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
      'Check the DeepSeek API price tier at a moment (default: now) in Beijing time: '
      + 'current Beijing time, whether today is a Chinese statutory holiday or a makeup workday, '
      + 'whether the current moment is the off-peak half-price window, and when the next tier switch happens. '
      + 'Pure local lookup — no network. Use it as the single source of truth before scheduling expensive work.',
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
