// 2026-11-30：保存場所の読み取りの使い回し（無料枠の超過で止まった件）と、仕事が無いときの定期実行の休止
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryKv } from '../lib/kv.js';
import { withReadCache } from '../lib/kv-cache.js';
import * as V from '../lib/v2/company.js';
import { withUsage } from '../lib/ai-usage.js';

function counting(base) {
  const c = { n: 0 };
  const kv = new Proxy(base, { get(t, p) { const v = t[p]; if (typeof v !== 'function') return v; return (...a) => { c.n++; return v.apply(t, a); }; } });
  return { kv, c };
}

test('同じ完成品は短い時間の中では1回だけ読む。書いたら次は読み直す。写しを返す（書き換えても覚えた値は変わらない）', async () => {
  const { kv: raw, c } = counting(memoryKv());
  await raw.setJson('v2:set:a', { title: 'A' });
  const kv = withReadCache(raw);
  c.n = 0;
  const x = await kv.getJson('v2:set:a'); x.title = '書き換え';
  assert.equal((await kv.getJson('v2:set:a')).title, 'A');
  assert.equal(c.n, 1, '2回目は保存場所を読まない');
  await kv.setJson('v2:set:a', { title: 'B' });
  assert.equal((await kv.getJson('v2:set:a')).title, 'B', '書いたら読み直す');
});

test('予算・案件・ロック・停止の印は使い回さない（いつも保存場所から読む）', async () => {
  const { kv: raw, c } = counting(memoryKv());
  const kv = withReadCache(raw);
  for (const k of ['budget:month:2026-11', 'v2:cases', 'v2:room:stop', 'v2:health', 'worker:lock']) { c.n = 0; await kv.get(k); await kv.get(k); assert.equal(c.n, 2, k); }
});

test('定期実行で進む仕事が無ければ、次の定期実行は休む（保存場所を1回読むだけ）。社長の操作で解ける', async () => {
  const base = memoryKv();
  const { kv, c } = counting(base);
  const env = { __kv: kv, __noWait: true, BUDGET_MONTHLY_YEN: '1' };
  let r;
  for (let i = 0; i < 4; i++) r = await withUsage(() => V.tick({ kv, env, startedAt: Date.now(), trigger: 'qstash' }));
  c.n = 0;
  r = await withUsage(() => V.tick({ kv, env, startedAt: Date.now(), trigger: 'qstash' }));
  assert.equal(r.idle, true, JSON.stringify(r).slice(0, 200));
  assert.ok(c.n <= 2, `休止中の読み書き：${c.n}回`);
  const manual = await withUsage(() => V.tick({ kv, env, startedAt: Date.now(), trigger: 'workflow_dispatch' }));
  assert.ok(!manual.idle, '手動の実行は休まない');
  await base.del(V.V2_KEYS.idle);
  const again = await withUsage(() => V.tick({ kv, env, startedAt: Date.now(), trigger: 'qstash' }));
  assert.ok(!again.idle, '休止が解けたら動く');
});
