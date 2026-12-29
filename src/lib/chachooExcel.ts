import ExcelJS from 'exceljs';
import { netOf, type Entry, type LedgerView, type Settlement, type ViewEntry } from '../shared/chachooLedger.ts';
import { paisaToPkr } from './currency.ts';

const MONEY = '#,##0.00;-#,##0.00';

function addSheet(wb: ExcelJS.Workbook, name: string, columns: [string, number][]) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(([header, width]) => ({ header, width }));
  ws.getRow(1).font = { bold: true };
  return ws;
}

/** One row per counted entry, oldest first, with a running balance (positive: Chachoo owes you). */
function addBalanceSheet(wb: ExcelJS.Workbook, entries: ViewEntry[]) {
  const ws = addSheet(wb, 'Ledger', [['No.', 6], ['Date', 18], ['Description', 44], ['Chachoo owes you', 18], ['You owe Chachoo', 18], ['Balance', 16]]);
  let balance = 0;
  [...entries].reverse().forEach((e, n) => {
    const row = n + 2;
    balance += e.side === 'his' ? e.amount : -e.amount;
    ws.addRow([
      n + 1,
      new Date(e.date),
      e.label,
      e.side === 'his' ? paisaToPkr(e.amount) : null,
      e.side === 'mine' ? paisaToPkr(e.amount) : null,
      { formula: `${n ? `F${row - 1}+` : ''}N(D${row})-N(E${row})`, result: paisaToPkr(balance) },
    ]);
  });
  ws.getColumn(2).numFmt = 'yyyy-mm-dd hh:mm';
  for (const c of [4, 5, 6]) ws.getColumn(c).numFmt = MONEY;
}

function addListSheet(wb: ExcelJS.Workbook, name: string, rows: (Entry & { note: string })[]) {
  const ws = addSheet(wb, name, [['Date', 18], ['Description', 44], ['Side', 18], ['Amount (PKR)', 16], ['Note', 22]]);
  for (const e of rows) {
    ws.addRow([new Date(e.date), e.label, e.side === 'his' ? 'Chachoo owes you' : 'You owe Chachoo', paisaToPkr(e.paisa), e.note]);
  }
  ws.getColumn(1).numFmt = 'yyyy-mm-dd hh:mm';
  ws.getColumn(4).numFmt = MONEY;
}

export function buildChachooWorkbook(view: LedgerView, history: Settlement[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const index = addSheet(wb, 'Index', [['Sheet', 26], ['Entries', 10], ['Net balance (PKR)', 20]]);
  addBalanceSheet(wb, view.open);
  const asRow = (note: string) => (e: ViewEntry) => ({ ...e, paisa: e.amount, note });
  addListSheet(wb, 'Not counted', [
    ...view.ignored.map(asRow('Ignored')),
    ...view.removed.map(asRow('Removed')),
    ...view.older.map(asRow('Older record')),
  ]);
  const settled = history.flatMap((h) => h.entries.map((e) => ({ ...e, note: `Settled ${h.date.slice(0, 10)}` })));
  addListSheet(wb, 'Settled', settled);

  const link = (sheet: string) => ({ text: sheet, hyperlink: `#'${sheet}'!A1` });
  index.addRow([link('Ledger'), view.open.length, paisaToPkr(view.net)]);
  index.addRow([link('Not counted'), view.ignored.length + view.removed.length + view.older.length]);
  index.addRow([link('Settled'), settled.length, paisaToPkr(netOf(settled))]);
  index.getColumn(3).numFmt = MONEY;
  return wb;
}

export async function downloadChachooIndex(view: LedgerView, history: Settlement[]): Promise<void> {
  const buffer = await buildChachooWorkbook(view, history).xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `chachoo-${new Date().toLocaleDateString('en-CA')}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
