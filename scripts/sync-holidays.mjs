#!/usr/bin/env node
/**
 * 从 holiday-cn（NateScarlet，自动抓国务院公告）拉某几年的数据，合并进 data/holidays.json。
 * 只在「更新年份」时跑，插件运行时绝不联网。
 *
 *   node scripts/sync-holidays.mjs 2027
 *   node scripts/sync-holidays.mjs 2026 2027
 *
 * 拉完必须跑 npm test，测试里的春节/调休/国庆日期会兜住数据错位。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_PATH = fileURLToPath(new URL('../data/holidays.json', import.meta.url));
const BASE = 'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master';

const years = process.argv.slice(2).map(Number).filter((n) => Number.isInteger(n));
if (years.length === 0) {
  console.error('用法：node scripts/sync-holidays.mjs <年份> [年份...]');
  console.error('例：node scripts/sync-holidays.mjs 2027');
  process.exit(1);
}

const current = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const holiday = { ...current.holiday };
const workday = { ...current.workday };
const sources = new Set(current.source ?? []);

for (const year of years) {
  const url = `${BASE}/${year}.json`;
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`拉 ${url} 失败：HTTP ${res.status}`);
    process.exit(1);
  }
  const remote = await res.json();
  if (remote.year !== year) {
    console.error(`远端年份不对：要 ${year}，拿到 ${remote.year}`);
    process.exit(1);
  }
  // 同一年重拉：先清掉这一年的旧条目，避免新旧混着
  const prefix = `${year}-`;
  for (const key of Object.keys(holiday)) if (key.startsWith(prefix)) delete holiday[key];
  for (const key of Object.keys(workday)) if (key.startsWith(prefix)) delete workday[key];

  for (const day of remote.days ?? []) {
    if (typeof day.date !== 'string' || typeof day.name !== 'string') continue;
    if (day.isOffDay) holiday[day.date] = day.name;
    else workday[day.date] = `${day.name}调休`;
  }
  for (const paper of remote.papers ?? []) sources.add(paper);
  console.log(`${year}：放假 ${remote.days.filter((d) => d.isOffDay).length} 天，`
    + `调休 ${remote.days.filter((d) => !d.isOffDay).length} 天`);
}

const coveredYears = [...new Set(
  [...Object.keys(holiday), ...Object.keys(workday)].map((d) => Number(d.slice(0, 4))),
)].sort();

const next = {
  ...current,
  version: `${Math.min(...coveredYears)}-${Math.max(...coveredYears)}.${current.version.split('.').pop()}`,
  updatedAt: new Date().toISOString().slice(0, 10),
  coveredYears,
  source: [...sources].sort(),
  holiday: Object.fromEntries(Object.entries(holiday).sort(([a], [b]) => a.localeCompare(b))),
  workday: Object.fromEntries(Object.entries(workday).sort(([a], [b]) => a.localeCompare(b))),
};

fs.writeFileSync(DATA_PATH, `${JSON.stringify(next, null, 2)}\n`);
console.log(`写好 ${path.relative(process.cwd(), DATA_PATH)}：`
  + `覆盖 ${coveredYears.join('、')}，放假 ${Object.keys(next.holiday).length} 天，`
  + `调休 ${Object.keys(next.workday).length} 天`);
console.log('下一步：npm test');
