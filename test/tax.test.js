import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { businessRows, businessCSV, expenseSummary, makeGoogleFlow } from '../src/tax.js';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';

const config = { password: 'test-password-123456', origin: 'https://example.com', googleClientId: 'test-id', googleClientSecret: 'test-secret' };
const entries = [
  { id: 'a', date: '2026-01-02', type: 'income', purpose: '事業・副業', taxCategory: '売上高', amount: 10000, businessRate: 10 },
  { id: 'b', date: '2026-01-03', type: 'expense', purpose: '事業・副業', taxCategory: '通信費', amount: 5000, businessRate: 40, memo: '=1+1' },
  { id: 'c', date: '2026-01-03', type: 'expense', purpose: '家計のみ', amount: 900 },
  { id: 'd', date: '2025-01-03', type: 'expense', purpose: '事業・副業', amount: 900 },
  { id: 'e', date: '2026-01-03', type: 'expense', purpose: '事業・副業', amount: 900, deleted: true },
];
test('事業分のみ年で抽出し、按分とCSV数式対策を適用', () => {
  const rows = businessRows(entries, 2026);
  assert.equal(rows.length, 2); assert.equal(rows[0][7], 10000); assert.equal(rows[1][7], 2000);
  assert.match(businessCSV(rows), /"'=1\+1"/);
});
test('経費を年・科目別に集計し、未分類を要確認にする', () => {
  const result = expenseSummary([...entries, { id: 'f', date: '2026-02-01', type: 'expense', purpose: '事業・副業', amount: 1000 }], 2026);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.groups.map(g => [g.name, g.amount]), [['要確認', 1000], ['通信費', 2000]]);
});
test('Google OAuthの状態検証と新規シートへのRAW出力', async () => {
  const calls = [];
  const flow = makeGoogleFlow(config, async (url, options) => {
    calls.push([url, options]);
    const value = url.includes('/token') ? { access_token: 'test-token' } : url.includes('/drive/v3/') ? { id: 'sheet_123' } : {};
    return { ok: true, json: async () => value };
  });
  const { url, cookie } = flow.start(2026), auth = new URL(url), state = auth.searchParams.get('state');
  assert.equal(auth.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
  assert.equal(flow.verify(cookie, state), 2026);
  assert.throws(() => flow.verify(cookie, 'wrong')); assert.throws(() => flow.verify(cookie + 'x', state));
  assert.equal(await flow.exportSheet('code', 2026, businessRows(entries, 2026)), 'sheet_123');
  assert.equal(calls.length, 3); assert.match(calls[2][0], /valueInputOption=RAW/);
  assert.equal(JSON.parse(calls[2][1].body).values.length, 3);
  assert.throws(() => makeGoogleFlow({ ...config, googleClientSecret: '' }).start(2026));
});
test('事業CSVとGoogle開始はログイン必須', async t => {
  const store = await createStore(), { server } = createApp({ ...config, store, localOnly: false });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise(r => server.close(r)); await store.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/api/tax-export?year=2026')).status, 401);
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { origin: config.origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: config.password }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base + '/api/tax-export?year=2026', { headers: { cookie } })).status, 200);
  const start = await fetch(base + '/api/google/start', { method: 'POST', headers: { cookie, origin: config.origin, 'content-type': 'application/json' }, body: '{"year":2026}' });
  assert.equal(start.status, 200); assert.match(start.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
});
