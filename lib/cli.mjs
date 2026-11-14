#!/usr/bin/env node
/**
 * 命令行入口：给 shell / systemd / 别的语言用。
 *
 *   node lib/cli.mjs                     # 现在，输出 PEAK / OFFPEAK
 *   node lib/cli.mjs --at 2026-11-10T03:00
 *   node lib/cli.mjs --at 2026-11-10T03:00 --json
 *
 * 退出码：0 正常；2 参数看不懂。判不出来就报错退出，不静默给一个错档位。
 */
import { nowSnapshot } from './clock.js';

function argValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const next = process.argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    console.error(`${name} 缺值`);
    process.exit(2);
  }
  return next;
}

let snapshot;
try {
  snapshot = nowSnapshot(argValue('--at'));
} catch (err) {
  console.error(`判不出来：${err?.message ?? err}`);
  process.exit(2);
}

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(snapshot)}\n`);
} else {
  process.stdout.write(`${snapshot.isCheap ? 'OFFPEAK' : 'PEAK'}\n`);
}
