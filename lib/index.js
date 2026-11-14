/**
 * dsh-price-clock — 给 dsh-memory 的「贵时段不补跑」当唯一判据
 *
 * 两件事：
 *   1. 注册 price_clock 工具（可选 at 参数），返回人能读的短文本 + 结构化结果；
 *   2. 导出纯函数 nowSnapshot / isCheapNow，别的插件直接 import 用，不经过工具层。
 *
 * 规则和数据都不写死在代码里：窗口在配置里，节假日表在 data/holidays.json。
 * 改完数据或配置要重启 dsh-qqbot 才生效（插件是启动时加载的）。
 */
import { normalizeConfig } from './clock.js';
import { Config } from './config.js';
import { applyPriceClockTool } from './tool.js';

export const name = 'dsh-price-clock';
export const inject = ['tools'];
export { Config };

export {
  DEFAULT_CONFIG,
  DEFAULT_DATA_PATH,
  TIME_ZONE,
  beijingIso,
  beijingParts,
  dayInfo,
  humanDuration,
  isCheapNow,
  loadHolidayData,
  normalizeConfig,
  nowSnapshot,
  parseWindow,
  tierAt,
  toInstant,
} from './clock.js';

let registered = false;

/**
 * 注册 price_clock。tools 服务不在就只打一行 warning：
 * dsh-memory 走的是纯函数 import，不靠这个工具，所以不该把插件启动搞挂。
 */
export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console;
  if (config.enabled === false) {
    logger.info?.('dsh-price-clock: enabled=false，跳过');
    return;
  }
  if (registered) {
    logger.warn?.('dsh-price-clock: 本进程已注册过 price_clock，跳过重复注册');
    return;
  }

  const cfg = normalizeConfig(config);
  const tools = ctx.get?.('tools');
  if (!tools || typeof tools.register !== 'function') {
    logger.warn?.('dsh-price-clock: 没有 tools 服务，price_clock 没注册（纯函数导出仍可用）');
    return;
  }

  try {
    tools.register(applyPriceClockTool(cfg));
    registered = true;
  } catch (err) {
    logger.warn?.(`dsh-price-clock: price_clock 注册失败：${err?.message ?? err}`);
    return;
  }
  logger.info?.(
    `dsh-price-clock: price_clock 已注册（holidayMode=${cfg.holidayMode}，`
    + `peakWindows=${cfg.peakWindows.map((w) => w.spec).join('、')}）`,
  );
}
