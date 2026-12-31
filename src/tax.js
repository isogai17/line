import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fail } from './domain.js';

export const BUSINESS_ACCOUNTS = {
  sale: ['売上高', '雑収入', 'その他収入'],
  cost: ['仕入高', '外注工賃', '租税公課', '荷造運賃', '水道光熱費', '旅費交通費', '通信費', '広告宣伝費', '接待交際費', '消耗品費', '修繕費', '支払手数料', '地代家賃', '損害保険料', '新聞図書費', '会議費', '減価償却費', '給料賃金', '利子割引料', '雑費'],
};
export function expenseSummary(entries, year, scope = '事業・副業') {
  const rows = entries.filter(e => !e.deleted && e.purpose === scope && e.type === 'expense' && e.date.startsWith(year + '-'));
  const groups = new Map();
  for (const e of rows) {
    const name = e.taxCategory?.trim() || '要確認';
    const group = groups.get(name) || { name, count: 0, amount: 0 };
    group.count++; group.amount += Math.round(e.amount * (e.businessRate ?? 100) / 100); groups.set(name, group);
  }
  return { rows, groups: [...groups.values()].sort((a, b) => (a.name === '要確認' ? -1 : b.name === '要確認' ? 1 : b.amount - a.amount)) };
}
export function suggestAccount(text) {
  const rules = [
    ['旅費交通費', /電車|交通|タクシー|バス代|新幹線|乗車|航空/],
    ['通信費', /通信|携帯|電話|インターネット|郵便|切手/],
    ['消耗品費', /文具|事務用品|コピー用紙|消耗品|ボールペン/],
    ['水道光熱費', /電気|ガス|水道|光熱/],
    ['地代家賃', /家賃|賃料|事務所賃貸/],
    ['支払手数料', /振込手数料|決済手数料|手数料/],
    ['広告宣伝費', /広告|宣伝/], ['新聞図書費', /書籍|新聞|雑誌/],
    ['接待交際費', /接待|贈答/], ['会議費', /会議/], ['外注工賃', /外注|業務委託/],
  ];
  return rules.find(([, re]) => re.test(String(text).normalize('NFKC')))?.[0] || '';
}
export function preflight(entries, year, scope, attachedIds = new Set()) {
  return entries.filter(e => !e.deleted && e.purpose === scope && e.date.startsWith(year + '-')).flatMap(e => {
    const issues = [];
    if (!e.taxCategory || e.taxCategory === '要確認') issues.push('科目未設定');
    if (!e.partner?.trim()) issues.push('取引先未入力');
    if (!e.memo?.trim()) issues.push('内容未入力');
    if (e.type === 'expense' && !attachedIds.has(e.id)) issues.push('原本未添付');
    return issues.length ? [{ id: e.id, date: e.date, amount: e.amount, issues }] : [];
  });
}
export function businessRows(entries, year, scope = '事業・副業') {
  return entries.filter(e => !e.deleted && e.purpose === scope && e.date.startsWith(year + '-'))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map(e => {
      const rate = e.type === 'income' ? 100 : (e.businessRate ?? 100);
      return [e.date, e.type === 'income' ? '売上' : '経費', e.taxCategory || '要確認', e.partner || '', e.memo || '', e.amount, rate, Math.round(e.amount * rate / 100)];
    });
}
export const TAX_HEADERS = ['取引日', '区分', '科目', '取引先', '内容', '取引金額（円）', '事業割合（%）', '事業分参考額（円）'];
export function businessCSV(rows) {
  const cell = v => '"' + String(typeof v === 'string' && /^\s*[=+@-]/.test(v) ? "'" + v : v).replaceAll('"', '""') + '"';
  return '\uFEFF' + [TAX_HEADERS, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
export function sheetChartData(rows) {
  const monthly = Array.from({ length: 12 }, (_, i) => [i + 1 + '月', 0, 0]);
  const categories = new Map();
  for (const r of rows) {
    const month = Number(r[0].slice(5, 7)) - 1;
    if (month >= 0 && month < 12) monthly[month][r[1] === '売上' ? 1 : 2] += r[7];
    if (r[1] === '経費') categories.set(r[2], (categories.get(r[2]) || 0) + r[7]);
  }
  const groups = [...categories].sort((a, b) => b[1] - a[1]);
  return { groups, values: [['月', '売上', '経費', '', '経費科目', '事業分参考額'], ...Array.from({ length: Math.max(12, groups.length) }, (_, i) => [...(monthly[i] || ['', '', '']), '', ...(groups[i] || ['', ''])])] };
}
export function googleChartRequests(sheetId, groupCount) {
  const source = (col, end) => ({ sourceRange: { sources: [{ sheetId, startRowIndex: 0, endRowIndex: end, startColumnIndex: col, endColumnIndex: col + 1 }] } });
  const position = row => ({ overlayPosition: { anchorCell: { sheetId, rowIndex: row, columnIndex: 7 }, widthPixels: 640, heightPixels: 330 } });
  const requests = [{ addChart: { chart: { spec: { title: '月別 売上・経費', basicChart: { chartType: 'COLUMN', legendPosition: 'BOTTOM_LEGEND', headerCount: 1,
    domains: [{ domain: source(0, 13) }], series: [1, 2].map(c => ({ series: source(c, 13), targetAxis: 'LEFT_AXIS' })) } }, position: position(0) } } }];
  if (groupCount) requests.push({ addChart: { chart: { spec: { title: '経費の科目別内訳', pieChart: { legendPosition: 'RIGHT_LEGEND', domain: source(4, groupCount + 1), series: source(5, groupCount + 1) } }, position: position(18) } } });
  return requests;
}
export function googleReady(config) {
  return !!(config.googleClientId && config.googleClientSecret && config.origin.startsWith('https://') && config.password);
}
export function makeGoogleFlow(config, fetcher = fetch) {
  const redirect = config.origin + '/google/callback';
  const sign = s => createHmac('sha256', config.password).update('google-oauth-v1:' + s).digest('base64url');
  function start(year, scope = '事業・副業') {
    if (!googleReady(config)) fail('Google連携の初期設定が必要です。事業帳簿CSVも利用できます。', 503);
    if (!Number.isInteger(year) || year < 1900 || year > 2199) fail('対象年を選んでください。');
    const nonce = randomBytes(32).toString('base64url');
    if (!['法人', '事業・副業'].includes(scope)) fail('帳簿区分を確認してください。');
    const payload = Buffer.from(JSON.stringify({ nonce, year, scope, exp: Date.now() + 600000 })).toString('base64url');
    const cookie = payload + '.' + sign(payload);
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: config.googleClientId, redirect_uri: redirect, response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.file', state: nonce, prompt: 'consent', access_type: 'online' }).toString();
    return { url: url.toString(), cookie };
  }
  function verify(cookie, state) {
    if (!cookie || typeof state !== 'string') fail('Google連携の確認に失敗しました。最初からやり直してください。');
    const [payload, sig, extra] = cookie.split('.');
    if (!payload || !sig || extra || sig.length !== sign(payload).length || !timingSafeEqual(Buffer.from(sig), Buffer.from(sign(payload)))) fail('Google連携の確認に失敗しました。');
    let data; try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { fail('Google連携の確認に失敗しました。'); }
    if (data.nonce !== state || data.exp < Date.now() || !Number.isInteger(data.year)) fail('Google連携の期限が切れました。最初からやり直してください。');
    return { year: data.year, scope: data.scope || '事業・副業' };
  }
  async function exportSheet(code, year, rows) {
    async function request(url, options) {
      const res = await fetcher(url, { ...options, signal: AbortSignal.timeout(30000) });
      if (!res.ok) fail('Googleへの出力に失敗しました。Google側の設定と権限を確認してください。', 502);
      return res.json();
    }
    const token = await request('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
      code, client_id: config.googleClientId, client_secret: config.googleClientSecret, redirect_uri: redirect, grant_type: 'authorization_code' }) });
    if (!token.access_token) fail('Googleの認証を確認できませんでした。', 502);
    const headers = { authorization: 'Bearer ' + token.access_token, 'content-type': 'application/json' };
    const file = await request('https://www.googleapis.com/drive/v3/files?fields=id,webViewLink', { method: 'POST', headers,
      body: JSON.stringify({ name: `事業帳簿_${year}`, mimeType: 'application/vnd.google-apps.spreadsheet' }) });
    if (!/^[a-zA-Z0-9_-]+$/.test(file.id || '')) fail('作成したシートを確認できませんでした。', 502);
    await request(`https://sheets.googleapis.com/v4/spreadsheets/${file.id}/values/A1?valueInputOption=RAW`, {
      method: 'PUT', headers, body: JSON.stringify({ range: 'A1', majorDimension: 'ROWS', values: [TAX_HEADERS, ...rows] }) });
    const batch = requests => request(`https://sheets.googleapis.com/v4/spreadsheets/${file.id}:batchUpdate`, { method: 'POST', headers, body: JSON.stringify({ requests }) });
    const sheetId = 123456;
    await batch([{ addSheet: { properties: { sheetId, title: 'グラフ集計' } } }]);
    const chart = sheetChartData(rows);
    await request(`https://sheets.googleapis.com/v4/spreadsheets/${file.id}/values/${encodeURIComponent("'グラフ集計'!A1")}?valueInputOption=RAW`, {
      method: 'PUT', headers, body: JSON.stringify({ values: chart.values }) });
    await batch(googleChartRequests(sheetId, chart.groups.length));
    return file.id;
  }
  return { start, verify, exportSheet };
}
