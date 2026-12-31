import JSZip from 'jszip';
import { summarize } from './domain.js';

export function chartData(entries, year, scope = '個人') {
  const rows = entries.filter(e => !e.deleted && e.date.startsWith(year + '-') &&
    (scope === '法人' ? e.purpose === '法人' : scope === '事業・副業' ? e.purpose === scope : e.purpose !== '法人'));
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const s = summarize(rows.map(e => ({ ...e, purpose: '' })), year + '-' + String(i + 1).padStart(2, '0'));
    return [i + 1 + '月', s.income, s.expense, s.balance];
  });
  const groups = new Map();
  for (const e of rows.filter(e => e.type === 'expense')) {
    const key = scope === '個人' ? e.category : e.taxCategory || '要確認';
    groups.set(key, (groups.get(key) || 0) + e.amount);
  }
  return { monthly, categories: [...groups].sort((a, b) => b[1] - a[1]) };
}
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const ns = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
function chartXML(kind, count) {
  const ref = (col, start, end) => "'グラフ集計'!$" + col + '$' + start + ':$' + col + '$' + end;
  const series = (i, col, title) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${esc(title)}</c:v></c:tx><c:cat><c:strRef><c:f>${esc(kind === 'bar' ? ref('A',2,13) : ref('F',2,Math.max(2,count+1)))}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${esc(kind === 'bar' ? ref(col,2,13) : ref('G',2,Math.max(2,count+1)))}</c:f></c:numRef></c:val></c:ser>`;
  const title = kind === 'bar' ? '月別 収入・支出' : '支出の内訳';
  const plot = kind === 'bar' ? `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${series(0,'B','収入')}${series(1,'C','支出')}<c:axId val="1"/><c:axId val="2"/></c:barChart>
    <c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/><c:crosses val="autoZero"/></c:catAx>
    <c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:majorGridlines/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
    : `<c:pieChart><c:varyColors val="1"/>${series(0,'G','支出')}</c:pieChart>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="${ns}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/>${plot}</c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`;
}
export async function addExcelCharts(buffer, sheetNumber, data) {
  const zip = await JSZip.loadAsync(buffer);
  const sheetPath = 'xl/worksheets/sheet' + sheetNumber + '.xml';
  const sheet = await zip.file(sheetPath).async('string');
  zip.file(sheetPath, sheet.replace('</worksheet>', `<drawing xmlns:r="${rel}" r:id="rIdChartDrawing"/></worksheet>`));
  zip.file('xl/worksheets/_rels/sheet' + sheetNumber + '.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdChartDrawing" Type="${rel}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`);
  const anchor = (id, from, to) => `<xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${from}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>17</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${to}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="Chart ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${ns}"><c:chart xmlns:c="${ns}" xmlns:r="${rel}" r:id="rId${id}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  zip.file('xl/drawings/drawing1.xml', `<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchor(1,0,17)}${data.categories.length ? anchor(2,18,35) : ''}</xdr:wsDr>`);
  const kinds = data.categories.length ? ['bar','pie'] : ['bar'];
  zip.file('xl/drawings/_rels/drawing1.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${kinds.map((k,i) => `<Relationship Id="rId${i+1}" Type="${rel}/chart" Target="../charts/chart${i+1}.xml"/>`).join('')}</Relationships>`);
  kinds.forEach((k,i) => zip.file('xl/charts/chart' + (i+1) + '.xml', chartXML(k, data.categories.length)));
  const types = await zip.file('[Content_Types].xml').async('string');
  const overrides = ['drawings/drawing1.xml', ...kinds.map((_,i) => 'charts/chart' + (i+1) + '.xml')].map(p => `<Override PartName="/xl/${p}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.${p.startsWith('drawings') ? 'drawing' : 'chart'}+xml"/>`).join('');
  zip.file('[Content_Types].xml', types.replace('</Types>', overrides + '</Types>'));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
