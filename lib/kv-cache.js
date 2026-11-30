// 保存場所（Upstash Redis）の読み取りを、同じ処理の中で使い回す（2026-11-30）
//   原因：社員ごとの仕事探し（販売促進・部署の0円の仕事・成果の数字）が、そのたびに完成品をすべて読み直していた。
//   1回の定期実行で約500回、画面を開くたびに約230回の読み取りになり、無料枠（月50万回）を超えて「保存場所のエラー（403）」で止まった。
//   対策：完成品などの読み取りを短い時間（既定5秒）だけ覚えて使い回す。書き込み・削除をしたキーはすぐ忘れる（古い値を書き戻さない）。
//   予算・鍵・ロック・停止の印などは対象外（いつも保存場所から読む）。データの形・内容は変えない
// 案件（v2:cases）・実行の状態（v2:health）・ロック・予算・停止の印は対象外（いつも保存場所から読む）
const CACHEABLE = /^(v2:(sets$|set:|promo:|perf$|reels$|free:|ventures$|profit:|kpi|growth$|pr:state$|sales$)|kuma:scenes$)/;
const WRITES = new Set(['set', 'setJson', 'del', 'incr', 'incrFloat', 'pushJson', 'hset', 'hsetJson', 'hdel', 'expire', 'lpush', 'rpush', 'ltrim']);

export function withReadCache(kv, { ttlMs = 5000, now = () => Date.now() } = {}) {
  if (!kv || kv.__cached) return kv;
  const memo = new Map();
  const forget = (k) => { memo.delete(`g:${k}`); memo.delete(`j:${k}`); };
  const read = (kind, fn) => (k, ...rest) => {
    const key = String(k);
    if (rest.length || !CACHEABLE.test(key)) return fn(k, ...rest);
    const id = `${kind}:${key}`;
    const hit = memo.get(id);
    // 呼び出し側が結果を書き換えても、覚えている値が変わらないように、毎回写しを返す
    const copy = (v) => (v && typeof v === 'object' ? structuredClone(v) : v);
    if (hit && now() - hit.at < ttlMs) return hit.p.then(copy);
    const p = Promise.resolve(fn(k)).catch((e) => { memo.delete(id); throw e; });
    memo.set(id, { at: now(), p });
    return p.then(copy);
  };
  return new Proxy(kv, {
    get(t, p) {
      if (p === '__cached') return true;
      if (p === '__clearCache') return () => memo.clear();
      const v = t[p];
      if (typeof v !== 'function') return v;
      if (p === 'getJson') return read('j', v.bind(t));
      if (p === 'get') return read('g', v.bind(t));
      if (WRITES.has(p)) return (k, ...rest) => { forget(String(k)); const r = v.call(t, k, ...rest); return Promise.resolve(r).finally(() => forget(String(k))); };
      return v.bind(t);
    }
  });
}
