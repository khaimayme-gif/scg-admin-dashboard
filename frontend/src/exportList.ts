// "Export" on the Orders page: the order list as a landscape A4 PDF table, either one month or
// every order. Orders are grouped by delivery date (the month they are delivered in), earliest
// first. Drawn on a canvas so Thai, Japanese and Myanmar text comes out right, like the printout.

import { FONT, wrap, toJpeg, pdfFromJpegs } from './printList';
import { measure } from './textWidth';

export interface ExportOrder {
  orderNo: string;
  orderDate: string; // YYYY-MM-DD
  deliveryDate: string; // YYYY-MM-DD or ''
  sender: string;
  recipient: string;
  phone: string;
  address: string;
  country: string;
  channel: string;
  items: { name: string; quantity: number; details: string }[];
  currency: string;
  selling: number;
  cost: number;
  revenue: number;
  paid: number | null;
  status: string; // payment status label
  cancelled: boolean;
  note: string;
}

const DPI = 200;
const MM = DPI / 25.4;
const PAGE_W = Math.round(297 * MM);
const PAGE_H = Math.round(210 * MM);
const MARGIN = 8 * MM;
const TOP = 16 * MM;
const BOTTOM = 9 * MM;
const PAD = 1.6 * MM;
const SIZE = 21;
const LINE = Math.round(SIZE * 1.3);
const INK = '#111111';
const SOFT = '#555555';

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const day = (s: string) => {
  if (!s) return '–';
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTH[m - 1]} ${y}`;
};
export const monthName = (ym: string) => {
  if (!ym) return 'No delivery date';
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

// Column widths in mm (the page has 281 mm between its margins).
const COLS = [
  { title: 'Order', w: 31 },
  { title: 'Sender', w: 26 },
  { title: 'Recipient', w: 36 },
  { title: 'Address', w: 50 },
  { title: 'Items', w: 56 },
  { title: 'Channel', w: 17 },
  { title: 'Amount', w: 31 },
  { title: 'Notes', w: 34 },
];
const colX: number[] = [];
COLS.reduce((x, c) => { colX.push(x); return x + c.w * MM; }, MARGIN);

type Row =
  | { kind: 'section'; text: string; h: number }
  | { kind: 'order'; cells: string[][]; cancelled: boolean; h: number }
  | { kind: 'total'; lines: string[]; h: number };

const fontFor = (weight: number) => `${weight} ${SIZE}px ${FONT}`;

// Sums that leave cancelled orders out, per currency.
function totalsLines(orders: ExportOrder[]): string[] {
  const live = orders.filter((o) => !o.cancelled);
  const cancelled = orders.length - live.length;
  const byCur = new Map<string, { n: number; selling: number; cost: number; revenue: number }>();
  for (const o of live) {
    const t = byCur.get(o.currency) ?? { n: 0, selling: 0, cost: 0, revenue: 0 };
    t.n += 1; t.selling += o.selling; t.cost += o.cost; t.revenue += o.revenue;
    byCur.set(o.currency, t);
  }
  const lines = [`${live.length} order${live.length === 1 ? '' : 's'}${cancelled ? ` (${cancelled} cancelled, not counted)` : ''}`];
  for (const [cur, t] of byCur) lines.push(`${cur}: selling ${fmt(t.selling)} · cost ${fmt(t.cost)} · revenue ${fmt(t.revenue)}`);
  return lines;
}

function orderCells(ctx: CanvasRenderingContext2D, o: ExportOrder): { cells: string[][]; h: number } {
  const raw = [
    [o.orderNo || '–', `Ordered ${day(o.orderDate)}`, `Deliver ${day(o.deliveryDate)}`],
    [o.sender],
    [o.recipient || '–', o.phone],
    [o.address],
    ...[o.items.map((it) => `${it.quantity}× ${it.name}${it.details ? ` (${it.details})` : ''}`)],
    [o.channel, o.country],
    [
      `${o.currency} ${fmt(o.selling)}`,
      `Cost ${fmt(o.cost)} · Rev ${fmt(o.revenue)}`,
      o.status === 'Partially paid' && o.paid ? `Partially paid: ${fmt(o.paid)}` : o.status,
    ],
    [o.note],
  ];
  ctx.font = fontFor(400);
  const cells = raw.map((parts, i) => parts.filter(Boolean).flatMap((t) => wrap(ctx, t, COLS[i].w * MM - 2 * PAD)));
  const lines = Math.max(1, ...cells.map((c) => c.length));
  return { cells, h: lines * LINE + 2 * PAD };
}

function drawHeader(ctx: CanvasRenderingContext2D, title: string, pageNo: number, pages: number) {
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.font = fontFor(700).replace(`${SIZE}px`, '32px');
  ctx.fillText(title, MARGIN, 5 * MM);
  ctx.font = fontFor(400);
  ctx.textAlign = 'right';
  ctx.fillText(`Exported ${day(new Date().toLocaleDateString('en-CA'))}  ·  Page ${pageNo} / ${pages}`, PAGE_W - MARGIN, 5 * MM + 8);
  ctx.textAlign = 'left';
  const y = TOP - LINE - 2 * PAD;
  ctx.fillStyle = '#eeeeee';
  ctx.fillRect(MARGIN, y, PAGE_W - 2 * MARGIN, LINE + 2 * PAD);
  ctx.fillStyle = INK;
  ctx.font = fontFor(700);
  COLS.forEach((c, i) => ctx.fillText(c.title, colX[i] + PAD, y + PAD));
}

function drawRow(ctx: CanvasRenderingContext2D, r: Row, y: number) {
  const width = PAGE_W - 2 * MARGIN;
  ctx.textAlign = 'left';
  if (r.kind === 'section') {
    ctx.fillStyle = '#dddddd';
    ctx.fillRect(MARGIN, y, width, r.h);
    ctx.fillStyle = INK;
    ctx.font = fontFor(700);
    ctx.fillText(r.text, MARGIN + PAD, y + PAD);
    return;
  }
  if (r.kind === 'total') {
    ctx.fillStyle = '#f4f4f4';
    ctx.fillRect(MARGIN, y, width, r.h);
    ctx.fillStyle = INK;
    ctx.font = fontFor(700);
    r.lines.forEach((l, i) => ctx.fillText(l, MARGIN + PAD, y + PAD + i * LINE));
    return;
  }
  ctx.strokeStyle = '#bbbbbb';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(MARGIN, y + r.h);
  ctx.lineTo(MARGIN + width, y + r.h);
  ctx.stroke();
  r.cells.forEach((lines, i) => {
    lines.forEach((l, li) => {
      // The first line of the Order and Amount cells is the headline, in bold.
      ctx.font = fontFor(li === 0 && (i === 0 || i === 6) ? 700 : 400);
      ctx.fillStyle = r.cancelled ? '#999999' : li === 0 || (i !== 0 && i !== 6) ? INK : SOFT;
      ctx.fillText(l, colX[i] + PAD, y + PAD + li * LINE);
    });
  });
  if (r.cancelled) {
    // Cancelled orders are struck through along the Order cell.
    const w = Math.min(measure(ctx, r.cells[0][0] ?? ''), COLS[0].w * MM - 2 * PAD);
    ctx.fillStyle = '#999999';
    ctx.fillRect(colX[0] + PAD, y + PAD + LINE / 2, w, 2);
  }
}

// mode 'month': `orders` are one month's orders; 'all': every order, with a block per month.
export async function renderOrdersExportPdf(orders: ExportOrder[], title: string, withMonths: boolean): Promise<Blob> {
  await Promise.all([
    document.fonts.load(`700 ${SIZE}px ${FONT}`),
    document.fonts.load(`400 ${SIZE}px ${FONT}`),
    document.fonts.load(`700 ${SIZE}px 'Noto Sans Thai'`),
    document.fonts.load(`400 ${SIZE}px 'Noto Sans Thai'`),
    document.fonts.load(`700 ${SIZE}px 'Noto Sans JP'`),
    document.fonts.load(`400 ${SIZE}px 'Noto Sans JP'`),
  ]);
  const measureCtx = document.createElement('canvas').getContext('2d')!;
  const sorted = [...orders].sort((a, b) => (a.deliveryDate || '9999').localeCompare(b.deliveryDate || '9999') || a.orderNo.localeCompare(b.orderNo));

  const rows: Row[] = [];
  const sectionH = LINE + 2 * PAD;
  const addOrders = (list: ExportOrder[]) => {
    for (const o of list) {
      const { cells, h } = orderCells(measureCtx, o);
      rows.push({ kind: 'order', cells, cancelled: o.cancelled, h });
    }
  };
  const addTotal = (label: string, list: ExportOrder[]) => {
    const lines = [label, ...totalsLines(list)];
    rows.push({ kind: 'total', lines, h: lines.length * LINE + 2 * PAD });
  };
  if (withMonths) {
    const months = [...new Set(sorted.map((o) => o.deliveryDate.slice(0, 7)))];
    for (const ym of months) {
      const list = sorted.filter((o) => o.deliveryDate.slice(0, 7) === ym);
      rows.push({ kind: 'section', text: ym ? `${monthName(ym)} (by delivery date)` : monthName(ym), h: sectionH });
      addOrders(list);
      addTotal(`Total · ${monthName(ym)}`, list);
    }
    addTotal('Grand total · all orders', sorted);
  } else {
    addOrders(sorted);
    addTotal('Total', sorted);
  }

  // Pack the rows into pages. A section heading is never left alone at the bottom of a page.
  const limit = PAGE_H - BOTTOM;
  const pages: { row: Row; y: number }[][] = [[]];
  let y = TOP;
  rows.forEach((r, i) => {
    const need = r.h + (r.kind === 'section' && rows[i + 1] ? rows[i + 1].h : 0);
    if (y + need > limit && pages[pages.length - 1].length) {
      pages.push([]);
      y = TOP;
    }
    pages[pages.length - 1].push({ row: r, y });
    y += r.h;
  });

  const jpegs: { data: Uint8Array; w: number; h: number }[] = [];
  for (let p = 0; p < pages.length; p++) {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = 'top';
    drawHeader(ctx, title, p + 1, pages.length);
    for (const { row, y: ry } of pages[p]) drawRow(ctx, row, ry);
    jpegs.push({ data: await toJpeg(canvas), w: PAGE_W, h: PAGE_H });
  }
  return pdfFromJpegs(jpegs, 841.89, 595.28);
}
