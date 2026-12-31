import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { chartData } from '../src/charts.js';
import { toXLSX } from '../src/files.js';
import { sheetChartData, googleChartRequests } from '../src/tax.js';

test('年・法人区分を分けて月別と科目別を集計しExcelに実グラフを埋め込む', async () => {
  const entries = [
    { id: 'one', date: '2026-01-01', type: 'income', amount: 10000, purpose: '家計のみ', category: '給与' },
    { id: 'two', date: '2026-01-02', type: 'expense', amount: 1200, purpose: '家計のみ', category: '食費' },
    { id: 'three', date: '2026-02-01', type: 'expense', amount: 9000, purpose: '法人', taxCategory: '通信費' },
  ];
  assert.deepEqual(chartData(entries, 2026).monthly[0], ['1月', 10000, 1200, 8800]);
  assert.deepEqual(chartData(entries, 2026, '法人').categories, [['通信費', 9000]]);
  const zip = await JSZip.loadAsync(await toXLSX(entries, 2026));
  assert.match(await zip.file('xl/charts/chart1.xml').async('string'), /barChart/);
  assert.match(await zip.file('xl/charts/chart2.xml').async('string'), /pieChart/);
  assert.match(await zip.file('xl/worksheets/sheet5.xml').async('string'), /rIdChartDrawing/);
  assert.equal(sheetChartData([['2026-02-01', '経費', '通信費', '', '', 1000, 50, 500]]).values[2][2], 500);
  assert.equal(googleChartRequests(123, 0).length, 1);
});
