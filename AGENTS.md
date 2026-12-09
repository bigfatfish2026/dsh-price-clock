# dsh-price-clock 维护说明（给明年接手的人看）

## 1. 这插件干什么

一句话：**判断「此刻是不是 DeepSeek 的半价时段」**，北京时区，含中国法定节假日与调休。
这是全机唯一一份峰谷判据，别再在别处抄第五份。

两个出口 + 一个命令行：

- 工具 `price_clock`，给模型查「现在几点、今天是不是节假日、现在是不是半价、下次切换在什么时候」；
- 纯函数 `nowSnapshot(now?)` / `isCheapNow(now?)`，给别的插件直接 import；
- 命令行 `lib/cli.mjs`，给 shell / systemd 用（输出 `PEAK` / `OFFPEAK`）。

谁在用：

- **dsh-memory 的「贵时段不补跑」门**——记忆整理、建表、回填只在半价时段干；
- `dsh-ego/lib/window.js` 的 `isPeak`（骰子要不要开口）；
- `dsh-runtime-facts/index.js` 的动态上下文（「北京时间，半价」那一句）；
- `~/fatfish/price-check.sh`（峰价提醒，调 CLI）；
- `~/fatfish/bili-notify/lib.mjs` 的 `isPeak` / `inOffPeak`（B 站通知只在谷价回）。

2026-11-14 之前这几处各有一份规则、各抄一张 10 天的表（只有 2026 中秋国庆），
元旦/春节/清明/劳动节/端午全漏，节假日会被当成峰价。现在全部指向这里。

## 2. 导出与工具

`lib/index.js` 是插件入口（cordis），`lib/clock.js` 是纯函数本体，不 import 任何 dsh 包。

```js
import { nowSnapshot, isCheapNow } from 'dsh-price-clock/clock';
// 在本仓里直接跑时用相对路径：'./lib/clock.js'
```

- `isCheapNow(now?)` → `boolean`
- `nowSnapshot(now?)` → 对象，字段：`iso`、`beijingTime`、`date`、`weekday`、`isHoliday`、`holidayName`、
  `isMakeupWorkday`、`isWeekend`、`isCheap`、`priceTier`、`cheapWindow`、`nextSwitchAt`、`nextSwitchIn`，
  另有补充字段 `isPeak`、`dayKind`、`dayReason`、`tableCovered`、`tableNote`、`dataVersion`、`dataYears`、`multiplier`。
- `now` 可传 `Date` / epoch 毫秒 / ISO 串。不带时区的串（`2026-11-10 03:00`）按北京时间解释。
- 第二个参数可选：配置对象本身，或 `{ config, data }`（测试注入用）。

工具 `price_clock`：参数只有可选的 `at`（ISO 时间，缺省现在），返回短文本 + 结构化结果。

命令行：

```bash
node lib/cli.mjs                                  # 现在 → PEAK / OFFPEAK
node lib/cli.mjs --at 2026-11-10T03:00            # 指定时刻
node lib/cli.mjs --at 2026-11-10T03:00 --json     # 整份快照
```

参数看不懂退出码 2，不静默给一个错档位。

## 3. 日历数据在哪

`data/holidays.json` 是**本机离线副本**，可整份替换，代码里没有写死任何日期。
真源只有一个：**国务院办公厅每年的《关于YYYY年部分节假日安排的通知》**；
`data/holidays.json` 只是把它转成机器能读的形状，别把它当第二个真源去手改。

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
- `holiday`：放假的日子，值是节日名。含「与周末连休」的周末（公告里写了放假就算）。
- `workday`：调休上班的日子，值形如「春节调休」。2026 年这 6 天都是周六/周日。
- `coveredYears`：表覆盖哪些年。**表外日期不报错**，`tableCovered=false`、
  `tableNote` 写明「表外日期，按普通工作日处理」，周末规则照旧。
- 文件缺失或 JSON 坏了也不抛，同上按表外处理。

当前覆盖 2025、2026 两年：放假 61 天、调休上班 11 天。

## 4. 每年怎么更新

**什么时候**：国务院一般在前一年 11 月前后发次年通知。2026 年的通知是 2025-11-04 发的。
每年 11 月中旬来看一眼，12 月前把表补上。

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

脚本只做格式转换（`isOffDay` → `holiday` / `workday`），运行时零网络。
想手改也行：照上面 JSON 形状往 `holiday` / `workday` 里加日期，再把年份加进 `coveredYears`，
但改完要回头对一遍国务院原文。

## 5. 校验清单

新年份加进去后，至少手工核这几个日期（`price_clock` 的 `at` 参数或 `node lib/cli.mjs` 都行）：

- 元旦：`2027-01-01` → `isHoliday=true`
- 春节首日、末日：按公告的起止各查一天 → `holidayName="春节"`
- 一个调休上班日：公告里「X月X日（周六）上班」那天 → `isMakeupWorkday=true`
- 国庆首日：`2027-10-01` → `isHoliday=true`

再确认没弄坏旧年：

```bash
npm test                           # 10 个 test 全绿
```

测试里钉死了 2026 春节（2/17）、端午（6/19）、中秋（9/25）、国庆（10/1）、调休（9/20），
以及 2025-12-31 → 2026-01-05 的跨年连续半价段。旧年份数据被动过，这些断言会先炸。
调过判据的另外四处也要各跑一遍：

```bash
cd ~/fatfish/plugins/dsh-ego && npm test          # 539 个
cd ~/fatfish/bili-notify && node --test test/*.test.mjs   # 12 个
cd ~/fatfish && NOW=1000 TODAY=2026-02-17 ./price-check.sh  # 春节应输出 OFFPEAK
```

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
要同时改：`clock.js` 的 `DEFAULT_CONFIG`、`cordis.patch.yml`、本文件第 6 节和 README。
**别去改下面这几个调用点里的判断**，它们已经只调用这里了：

| 位置 | 怎么用 |
| --- | --- |
| `dsh-ego/lib/window.js` | `isPeak()` 内部 `!isCheapNow(date)` |
| `dsh-runtime-facts/index.js` | `priceTier()` 内部 `isCheapNow(...)` |
| `fatfish/price-check.sh` | 调 `node lib/cli.mjs` |
| `fatfish/bili-notify/lib.mjs` | `isPeak()` 内部 `!isCheapNow(ms)` |
| `dsh-memory` | 直接 `import { isCheapNow }`（唯一判据） |

## 7. 生效方式

- 改了 `data/holidays.json`：文件按 mtime 缓存，已跑着的进程下次调用会自动重读；
- 改了 `lib/*.js`、`cordis.patch.yml` 或配置：**必须重启 dsh-qqbot 才生效**；
- `price-check.sh` 每次调用现起 node，立即生效；`bili-notify` 的两个 timer 各跑各的，
  新进程起来就是新规则，不用单独重启；
- 想省心就一律重启，重启前确认不在「13–14 点禁止重启」那类时间窗里。
