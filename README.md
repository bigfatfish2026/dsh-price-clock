# dsh-price-clock

判断「此刻是不是 DeepSeek 的半价时段」——北京时区，含中国法定节假日与调休。

给 DSH 用：注册 `price_clock` 工具，同时导出纯函数给别的插件 import。
dsh-memory 的「贵时段不补跑」门拿它当唯一判据。

## 现行规则（2026-11-14 核对）

官方价格页原文（<https://api-docs.deepseek.com/zh-cn/quick_start/pricing>）：

> 空闲时段价格为高峰时段价格的一半。北京时间周一至周五（不含中国法定节假日）9:00 - 12:00、
> 14:00 - 18:00 为高峰时段；其余时段，包括周末及中国法定节假日全天均为空闲时段。

也就是：

| 时段 | 北京时间 | 价格 |
| --- | --- | --- |
| 高峰 | 周一至周五（不含法定节假日）09:00–12:00、14:00–18:00 | 标准价 |
| 空闲 | 其余全部：午休、夜间、周末、法定节假日全天 | 标准价的一半 |

> 2025-09-05 之前那套「每天 00:30–08:30 错峰优惠」已经取消，不要按旧规则算。

注意：官方按「周一至周五」划高峰，**调休上班的周六/周日仍是周末，照样半价**。
要按中国政府工作日口径算（调休上班日进高峰），把配置改成 `holidayMode: cn-workday`。

## 用法

工具（模型侧）：

```
price_clock()                                # 现在
price_clock({ at: "2026-11-10T03:00:00+08:00" })  # 指定时刻
```

返回短文本 + 结构化结果，例如：

```
北京时间 2026-11-14 13:31:32（周六）
档位：空闲时段（半价 ×0.5） · 周末
半价窗口：11-13 18:00 → 11-16 09:00
下次切换：2026-11-16T09:00:00+08:00（1 天 19 小时后）→ 高峰
节假日表：2025、2026 年在表内（版本 2025-2026.1）
```

纯函数（插件侧）：

```js
import { isCheapNow, nowSnapshot } from 'dsh-price-clock/clock';
// 或者绝对路径：
// import { isCheapNow } from '~/fatfish/plugins/dsh-price-clock/lib/clock.js';

if (!isCheapNow()) return;            // 贵时段不补跑
const s = nowSnapshot();
console.log(s.priceTier, s.nextSwitchAt, s.tableNote);
```

`nowSnapshot` 字段：`iso`、`beijingTime`、`date`、`weekday`、`isHoliday`、`holidayName`、
`isMakeupWorkday`、`isWeekend`、`isCheap`、`priceTier`、`cheapWindow`、`nextSwitchAt`、`nextSwitchIn`，
补充 `isPeak`、`dayKind`、`dayReason`、`tableCovered`、`tableNote`、`dataVersion`、`dataYears`、`multiplier`。

## 配置

```yml
- insert:
    - id: dsh-price-clock
      name: 'dsh-price-clock'
      config:
        enabled: true
        holidayMode: official          # official | cn-workday
        peakWindows: ['09:00-12:00', '14:00-18:00']
        cheapWindows: []               # 额外半价窗口，一般留空
        dataPath: ''                   # 缺省用插件自带 data/holidays.json
        tierNames: { peak: peak, cheap: off-peak }
        cheapMultiplier: 0.5
```

## 数据

`data/holidays.json` 覆盖 2025、2026 两年：放假 61 天、调休上班 11 天。
来源是国务院《关于 2026 年部分节假日安排的通知》与 holiday-cn 的结构化数据。

表外年份（比如 2027）不报错：`tableCovered=false`、`tableNote` 写「表外日期，按普通工作日处理」。
每年更新流程见 [AGENTS.md](./AGENTS.md)。

## 测试

```bash
npm test     # 9 个 test
```

覆盖：春节、调休上班日、夜间、午休、四个高峰边界、表外日期、TZ=UTC、跨年跨月、数据缺失。
