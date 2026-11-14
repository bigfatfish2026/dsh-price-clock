# dsh-price-clock 维护说明（给明年接手的人看）

## 1. 这插件干什么

一句话：**判断「此刻是不是 DeepSeek 的半价时段」**，北京时区，含中国法定节假日与调休。

两个出口：

- 工具 `price_clock`，给模型查「现在几点、今天是不是节假日、现在是不是半价、下次切换在什么时候」；
- 纯函数 `nowSnapshot(now?)` / `isCheapNow(now?)`，给别的插件直接 import。

谁在用：**dsh-memory 的「贵时段不补跑」门**。记忆整理、建表、回填这类费模型的活，只在半价时段干；
它拿 `isCheapNow()` 当唯一判据，不要再在 dsh-memory 里自己写一套。

## 2. 导出与工具

`lib/index.js` 是插件入口（cordis），`lib/clock.js` 是纯函数本体，不 import 任何 dsh 包。

```js
import { nowSnapshot, isCheapNow } from '~/fatfish/plugins/dsh-price-clock/lib/clock.js';
```

- `isCheapNow(now?)` → `boolean`
- `nowSnapshot(now?)` → 对象，字段：`iso`、`beijingTime`、`date`、`weekday`、`isHoliday`、`holidayName`、
  `isMakeupWorkday`、`isWeekend`、`isCheap`、`priceTier`、`cheapWindow`、`nextSwitchAt`、`nextSwitchIn`，
  另有补充字段 `isPeak`、`dayKind`、`dayReason`、`tableCovered`、`tableNote`、`dataVersion`、`dataYears`、`multiplier`。
- `now` 可传 `Date` / epoch 毫秒 / ISO 串。不带时区的串（`2026-11-10 03:00`）按北京时间解释。
- 第二个参数可选：配置对象本身，或 `{ config, data }`（测试注入用）。

工具 `price_clock`：参数只有可选的 `at`（ISO 时间，缺省现在），返回短文本 + 结构化结果。

## 3. 日历数据在哪

`data/holidays.json`，可整份替换，代码里没有写死任何日期。

```json
{
  "version": "2025-2026.1",
  "updatedAt": "2026-11-14",
  "coveredYears": [2025, 2026],
  "source": ["https://www.gov.cn/..."],
  "holiday": { "2026-02-17": "春节" },
  "workday": { "2026-02-14": "春节调休" }
}
```

- 日期一律 `YYYY-MM-DD`，按北京时间，不含时区。
- `holiday`：放假的日子，值是节日名。含「与周末连休」的周末（官方公告里写了放假就算）。
- `workday`：调休上班的日子，值形如「春节调休」。2026 年这 6 天都是周六/周日。
- `coveredYears`：表覆盖哪些年。**表外日期不报错**，`tableCovered=false`、
  `tableNote` 写明「表外日期，按普通工作日处理」，周末规则照旧。
- 文件缺失或 JSON 坏了也不抛，同上按表外处理。

当前覆盖 2025、2026 两年：放假 61 天、调休上班 11 天。

## 4. 每年怎么更新

**什么时候**：国务院一般在前一年 11 月前后发次年的《部分节假日安排通知》。2026 年的通知是
2025-11-04 发的。每年 11 月中旬来这看一眼，12 月前把表补上。

**从哪拿**（按可靠度排）：

1. 国务院原文：`https://www.gov.cn/zhengce/zhengceku/` 搜「关于YYYY年部分节假日安排的通知」；
2. 结构化数据：`https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/YYYY.json`
   （每天自动抓国务院公告，字段 `days[].{name,date,isOffDay}`，`isOffDay=false` 就是调休上班）；
3. 备用：`https://cdn.jsdelivr.net/npm/chinese-days/dist/years/YYYY.json`。

**怎么做**：

```bash
cd ~/fatfish/plugins/dsh-price-clock
node scripts/sync-holidays.mjs 2027     # 拉 2027 并合并进 data/holidays.json
npm test                                # 必跑
```

脚本只做格式转换（`isOffDay` → `holiday` / `workday`），不联网的部分运行时一概不碰。
想手改也行：照上面 JSON 形状往 `holiday` / `workday` 里加日期，再把年份加进 `coveredYears`。

## 5. 校验清单

新年份加进去后，至少手工核这几个日期（`node -e` 或 `price_clock` 的 `at` 参数都行）：

- 元旦：`2027-01-01` → `isHoliday=true`
- 春节首日、末日：按公告的起止各查一天 → `holidayName="春节"`
- 一个调休上班日：公告里「X月X日（周六）上班」那天 → `isMakeupWorkday=true`
- 国庆首日：`2027-10-01` → `isHoliday=true`

再确认没弄坏旧年：

```bash
node --test test/*.test.mjs        # 9 个 test 全绿，旧年份断言在里面
```

测试里钉死了 2026 春节（2/17）、端午（6/19）、中秋（9/25）、国庆（10/1）、调休（9/20），
以及 2025-12-31 → 2026-01-05 的跨年连续半价段。旧年份数据被动过，这些断言会先炸。

## 6. 半价规则在哪改

规则只有一份：`lib/clock.js` 的 `DEFAULT_CONFIG`，以及 `cordis.patch.yml` 的默认配置。

- 高峰窗口：`peakWindows`，默认 `['09:00-12:00', '14:00-18:00']`。其余时间自动算半价。
- 额外半价窗口：`cheapWindows`（只在普通工作日生效），一般留空。
- 周末/调休口径：`holidayMode`
  - `official`（默认）：DeepSeek 官方原文口径——周一至周五（不含法定节假日）才算高峰，
    周末全天半价，**调休上班的周末仍然半价**；
  - `cn-workday`：中国政府工作日口径——调休上班日按工作日算，可能落进高峰。
- 档位名：`tierNames`（默认 `peak` / `off-peak`）；半价倍率：`cheapMultiplier`（默认 0.5）。

DeepSeek 改规则时，官方原文在 `https://api-docs.deepseek.com/zh-cn/quick_start/pricing`，
要同时改三处：`clock.js` 的 `DEFAULT_CONFIG`、`cordis.patch.yml` 的默认值、本文件第 6 节和 README。
改完跑测试，再重启。

## 7. 生效方式

- 改了 `data/holidays.json`：文件按 mtime 缓存，已跑着的进程下次调用会自动重读；
- 改了 `lib/*.js`、`cordis.patch.yml` 或配置：**必须重启 dsh-qqbot 才生效**；
- 想省心就一律重启，重启前确认不在「13–14 点禁止重启」那类时间窗里。
