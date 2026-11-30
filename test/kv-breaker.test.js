import test from 'node:test';
import assert from 'node:assert/strict';
import { restKv, resetKvBreaker, kvHost, KvError } from '../lib/kv.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('KOT-28: 上限エラー（403）のあとは通信を休止し、成功で戻る', async () => {
  resetKvBreaker();
  let calls = 0; let mode = 'limit';
  const kv = restKv({ url: 'https://breaker.example', token: 't' }, async () => { calls++; return mode === 'limit' ? json(403, { error: 'ERR This database has reached current Fixed plan limits' }) : json(200, { result: 'OK' }); });
  await assert.rejects(kv.get('a'), (e) => e instanceof KvError && e.unavailable === true);
  assert.equal(calls, 1);
  await assert.rejects(kv.get('a'), (e) => e.unavailable === true && /休止中/.test(e.message));
  await assert.rejects(kv.get('b'), /休止中/);
  assert.equal(calls, 1, '休止中は通信しない');
  resetKvBreaker();
  mode = 'ok';
  assert.equal(await kv.get('a'), 'OK');
  resetKvBreaker();
});

test('KOT-28: 通常のエラーは休止しない／ホスト名だけ取り出せる（鍵は出さない）', async () => {
  resetKvBreaker();
  let calls = 0;
  const kv = restKv({ url: 'https://breaker2.example', token: 'secret-token' }, async () => { calls++; return json(500, { error: 'boom' }); });
  await assert.rejects(kv.get('a'), (e) => !e.unavailable);
  await assert.rejects(kv.get('a'), (e) => !e.unavailable);
  assert.equal(calls, 2);
  assert.equal(kvHost({ KV_REST_API_URL: 'https://x.upstash.io/', KV_REST_API_TOKEN: 'secret-token' }), 'x.upstash.io');
  resetKvBreaker();
});
