/**
 * 插件配置 schema。规则默认值全部来自 clock.js 的 DEFAULT_CONFIG，
 * 这里只负责把 cordis.patch.yml 里的值收成合法形状。
 */
import z from '@deepseek-ai/schemastery';
import { DEFAULT_CONFIG } from './clock.js';

export const Config = z.object({
  enabled: z.boolean().default(true),
  /**
   * official：官方原文口径，周末（含调休上班的周末）与法定节假日全天半价。
   * cn-workday：中国政府工作日口径，调休上班日按工作日算。
   */
  holidayMode: z.union([z.const('official'), z.const('cn-workday')]).default('official'),
  /** 高峰窗口，HH:MM-HH:MM。其余时间都是半价。 */
  peakWindows: z.array(z.string()).default([...DEFAULT_CONFIG.peakWindows]),
  /** 额外强制半价窗口（只在普通工作日生效），一般留空 */
  cheapWindows: z.array(z.string()).default([]),
  /** 节假日 JSON 路径，换表只改这个 */
  dataPath: z.string().default(DEFAULT_CONFIG.dataPath),
  /** priceTier 字段对外叫什么；默认 peak / off-peak */
  tierNames: z
    .object({
      peak: z.string().default(DEFAULT_CONFIG.tierNames.peak),
      cheap: z.string().default(DEFAULT_CONFIG.tierNames.cheap),
    })
    .default({ ...DEFAULT_CONFIG.tierNames }),
  /** 半价倍率，写进快照的 multiplier */
  cheapMultiplier: z.number().min(0.01).max(1).default(DEFAULT_CONFIG.cheapMultiplier),
});

export default Config;
