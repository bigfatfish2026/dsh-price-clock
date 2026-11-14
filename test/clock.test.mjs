/**
 * 峰谷价与节假日判据的单测。纯本地，不联网、不依赖 dsh。
 *   node --test test/*.test.mjs
 *
 * 关键口径（2026-11-14 核对官方价格页）：
 *   高峰 = 周一至周五（不含法定节假日）09:00-12:00、14:00-18:00
 *   其余全部 = 空闲（半价），含午休、夜间、周末、法定节假日全天
 * 所以「普通周二 13:00」是午休，判半价，不是高峰——这是官方现行规则，
 * 跟 2025-09-05 之前那套「每天 00:30-08:30 才半价」的旧规则不一样。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCheapNow, nowSnapshot } from '../lib/clock.js';

const CLOCK = fileURLToPath(new URL('../lib/clock.js', import.meta.url));
const CLI = fileURLToPath(new URL('../lib/cli.mjs', import.meta.url));

const snap = (at, cfg) => nowSnapshot(at, cfg);

test('已知节假日：2026 春节 2/17 → isHoliday、名字对、全天半价', () => {
  const s = snap('2026-02-17 10:00');
  assert.equal(s.isHoliday, true);
  assert.equal(s.holidayName, '春节');
  assert.equal(s.isWeekend, false);
  assert.equal(s.isCheap, true, '法定节假日全天半价，10 点也不例外');
  assert.equal(s.priceTier, 'off-peak');
  assert.equal(s.tableCovered, true);
});

test('调休上班日：2026-09-20 周日，官方口径半价优先，cn-workday 口径按上班算', () => {
  const official = snap('2026-09-20 10:00');
  assert.equal(official.isMakeupWorkday, true);
  assert.equal(official.isWeekend, true);
  assert.equal(official.isHoliday, false);
  // 官方原文只按「周一至周五」划高峰，调休上班的周日仍是周末 → 半价
  assert.equal(official.isCheap, true, 'official 模式：周末优先，调休不改');
  assert.equal(official.dayKind, 'weekend');

  const cn = snap('2026-09-20 10:00', { holidayMode: 'cn-workday' });
  assert.equal(cn.isCheap, false, 'cn-workday 模式：调休上班优先，10 点进高峰');
  assert.equal(cn.dayKind, 'makeup-workday');
  // 当天 13:00 午休在两种口径下都是半价
  assert.equal(snap('2026-09-20 13:00', { holidayMode: 'cn-workday' }).isCheap, true);
});

test('普通周二 03:00 → 夜间空闲，半价', () => {
  assert.equal(isCheapNow('2026-11-10 03:00'), true);
  const s = snap('2026-11-10 03:00');
  assert.equal(s.cheapWindow.from, '2026-11-09T18:00:00+08:00');
  assert.equal(s.cheapWindow.to, '2026-11-10T09:00:00+08:00');
});

test('普通周二 13:00 → 午休空闲，半价；10:00 才是高峰', () => {
  assert.equal(isCheapNow('2026-11-10 13:00'), true, '午休 12:00-14:00 是半价');
  assert.equal(snap('2026-11-10 13:00').cheapWindow.label, '11-10 12:00 → 11-10 14:00');
  assert.equal(isCheapNow('2026-11-10 10:00'), false, '上午高峰');
  assert.equal(snap('2026-11-10 10:00').priceTier, 'peak');
});

test('半价窗口边界：开始前 1 分钟 / 开始那一分钟 / 结束那一分钟 / 结束后 1 分钟', () => {
  // 09:00 高峰开始
  assert.equal(isCheapNow('2026-11-10 08:59'), true);
  assert.equal(isCheapNow('2026-11-10 09:00'), false);
  // 12:00 高峰结束
  assert.equal(isCheapNow('2026-11-10 11:59'), false);
  assert.equal(isCheapNow('2026-11-10 12:00'), true);
  // 14:00 下午高峰开始
  assert.equal(isCheapNow('2026-11-10 13:59'), true);
  assert.equal(isCheapNow('2026-11-10 14:00'), false);
  // 18:00 下午高峰结束
  assert.equal(isCheapNow('2026-11-10 17:59'), false);
  assert.equal(isCheapNow('2026-11-10 18:00'), true);

  // 切换点也算准
  assert.equal(snap('2026-11-10 08:59').nextSwitchAt, '2026-11-10T09:00:00+08:00');
  assert.equal(snap('2026-11-10 08:59').nextSwitchIn, 60_000);
  assert.equal(snap('2026-11-10 09:00').nextSwitchAt, '2026-11-10T12:00:00+08:00');
});

test('表外日期：2027-01-01 不抛，标未知并说明按普通工作日', () => {
  const s = snap('2027-01-01 10:00');
  assert.equal(s.tableCovered, false);
  assert.equal(s.isHoliday, false);
  assert.equal(s.holidayName, null);
  assert.match(s.tableNote, /表外日期/);
  assert.match(s.tableNote, /按普通工作日/);
  assert.equal(s.isCheap, false, '2027-01-01 是周五 10 点，按普通工作日算高峰');
  // 表外不影响周末规则
  assert.equal(snap('2027-01-02 10:00').isCheap, true, '表外周六仍按周末半价');
});

test('时区：TZ=UTC 的子进程跑同一时刻，结果仍是北京时间', () => {
  const script = `
    import('${CLOCK}').then(({ nowSnapshot }) => {
      const s = nowSnapshot('2026-11-10 08:59');
      process.stdout.write(JSON.stringify({
        beijingTime: s.beijingTime, weekday: s.weekday, date: s.date,
        isCheap: s.isCheap, nextSwitchAt: s.nextSwitchAt,
      }));
    });
  `;
  const raw = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, TZ: 'UTC' },
    encoding: 'utf8',
  });
  const utc = JSON.parse(raw);
  const local = snap('2026-11-10 08:59');
  assert.equal(utc.beijingTime, '2026-11-10 08:59:00');
  assert.equal(utc.weekday, '周二');
  assert.equal(utc.date, '2026-11-10');
  assert.equal(utc.isCheap, local.isCheap);
  assert.equal(utc.nextSwitchAt, local.nextSwitchAt);
});

test('跨年与跨月边界：半价段和下次切换都不断', () => {
  // 2025-12-31 周三 23:00 → 段一直到 2026-01-01 09:00
  const yearEnd = snap('2025-12-31 23:00');
  assert.equal(yearEnd.isCheap, true);
  assert.equal(yearEnd.cheapWindow.from, '2025-12-31T18:00:00+08:00');
  // 跨年连休：12/31 18:00 → 元旦假 1/1-1/3 → 周末 1/3-1/4（1/4 调休上班但官方口径仍半价）
  // → 1/5 周一 09:00 才回高峰
  assert.equal(yearEnd.cheapWindow.to, '2026-01-05T09:00:00+08:00');
  assert.equal(yearEnd.nextSwitchAt, '2026-01-05T09:00:00+08:00');

  // 2026-01-01 元旦（周四）→ 全天半价，next 落到 01-05 09:00
  const newYear = snap('2026-01-01 10:00');
  assert.equal(newYear.isHoliday, true);
  assert.equal(newYear.holidayName, '元旦');
  assert.equal(newYear.nextSwitchAt, '2026-01-05T09:00:00+08:00', '元旦 3 天 + 周末连到周一 9 点');

  // 跨月：1/31 周六 → 2/1 周日，整段半价，到 2/2 周一 09:00
  const monthEnd = snap('2026-01-31 15:00');
  assert.equal(monthEnd.isCheap, true);
  assert.equal(monthEnd.nextSwitchAt, '2026-02-02T09:00:00+08:00');
});

test('数据文件缺失或损坏：不抛，标表外', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'price-clock-'));
  const missing = path.join(dir, 'nope.json');
  const s1 = snap('2026-11-10 10:00', { dataPath: missing });
  assert.equal(s1.tableCovered, false);
  assert.match(s1.tableNote, /文件缺失/);
  assert.equal(s1.isCheap, false);

  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{ not json');
  const s2 = snap('2026-11-10 10:00', { dataPath: broken });
  assert.equal(s2.tableCovered, false);
  assert.match(s2.tableNote, /文件缺失/);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI：给 shell 用的 PEAK / OFFPEAK，参数坏了退出码 2', () => {
  const run = (args) => execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }).trim();
  assert.equal(run(['--at', '2026-11-10T03:00']), 'OFFPEAK');
  assert.equal(run(['--at', '2026-11-10T10:00']), 'PEAK');
  assert.equal(run(['--at', '2026-02-17T10:00']), 'OFFPEAK', '春节要判半价，旧脚本这里是错的');

  const json = JSON.parse(run(['--at', '2026-11-10T03:00', '--json']));
  assert.equal(json.isCheap, true);
  assert.equal(json.nextSwitchAt, '2026-11-10T09:00:00+08:00');

  assert.throws(
    () => execFileSync(process.execPath, [CLI, '--at', '不是时间'], { encoding: 'utf8', stdio: 'pipe' }),
    (err) => err.status === 2,
  );
});
