import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/noto-sans-thai/400.css';
import '@fontsource/noto-sans-thai/600.css';
import '@fontsource/noto-sans-thai/700.css';
import '@fontsource/noto-sans-jp/400.css';
import '@fontsource/noto-sans-jp/700.css';

// The "upcoming orders" printout for the feltboard: one cut-out card per order, six to an A4 page,
// black and white. Each card carries the delivery date, the sender and recipient details in Thai
// (so it can be shown at the Kerry Express counter) and the items. Cards are drawn on a canvas (so Thai and Myanmar text comes out right) and the
// pages are packed into a PDF.

import { measure } from './textWidth';

export interface PrintOrder {
  orderNo: string;
  deliveryDate: string; // YYYY-MM-DD
  country: string;
  customer: string;
  recipient: string;
  phone: string;
  address: string;
  note: string;
  items: { name: string; quantity: number; details: string }[];
}

export const FONT = "'Inter', 'Noto Sans Thai', 'Noto Sans JP', 'Noto Sans Myanmar', 'Myanmar Sangam MN', 'Thonburi', sans-serif";

const DPI = 200;
const MM = DPI / 25.4;
const PAGE_W = Math.round(210 * MM);
const PAGE_H = Math.round(297 * MM);
const MARGIN_SIDE = 8 * MM;
const MARGIN_TOP = 14 * MM;
const MARGIN_BOTTOM = 8 * MM;
const COLS = 2;
const ROWS = 3;
export const CARDS_PER_PAGE = COLS * ROWS;
const CELL_W = (PAGE_W - 2 * MARGIN_SIDE) / COLS;
const CELL_H = (PAGE_H - MARGIN_TOP - MARGIN_BOTTOM) / ROWS;
const PAD = 5 * MM;

const INK = '#111111';
const SOFT = '#4a4a4a';

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const prettyDate = (s: string) => {
  if (!s) return 'No date';
  const d = parse(s);
  return `${DAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`;
};
const countryTag = (c: string) => (c.toLowerCase().includes('jap') ? 'JP' : c.toLowerCase().includes('thai') ? 'TH' : c.slice(0, 2).toUpperCase());

// Breaks text into lines that fit the width. Word breaks come from Intl.Segmenter, so Thai and
// Myanmar text (which has no spaces) wraps at word boundaries too.
export function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  const seg = new Intl.Segmenter(undefined, { granularity: 'word' });
  for (const para of text.split(/\r?\n/)) {
    let line = '';
    for (const { segment } of seg.segment(para)) {
      const next = line + segment;
      if (line && measure(ctx, next) > maxW) {
        out.push(line.trimEnd());
        line = segment.trimStart();
      } else {
        line = next;
      }
    }
    out.push(line.trimEnd());
  }
  return out.filter((l, i) => l || i === 0);
}

interface Block { text: string; size: number; weight: number; color: string; gapBefore: number; indent?: number; rule?: boolean }

// The sender never changes: it is always the shop. Thai orders are written in Thai (for the Kerry
// Express counter); Japan orders are written in Japanese.
const LABELS = {
  th: {
    senderName: 'ชื่อผู้ส่ง', senderPhone: 'เบอร์โทรผู้ส่ง', name: 'ชื่อผู้รับ', address: 'ที่อยู่ผู้รับ', phone: 'เบอร์โทรผู้รับ', items: 'Items',
    sender: 'So Chic Gifts', phoneNo: '0834412608',
  },
  jp: {
    senderName: '送り主のお名前', senderPhone: '送り主の電話番号', name: 'お届け先のお名前', address: 'お届け先のご住所', phone: 'お届け先の電話番号', items: 'ご注文の品',
    sender: 'ソシック ギフツ ジャパン', phoneNo: '',
  },
};

// Delivery charges are not items in the parcel, so they never go on the card.
const isDeliveryFee = (name: string) => /deliver|shipping|ค่าส่ง|ค่าจัดส่ง|送料|配送料/i.test(name);

function blocksFor(o: PrintOrder): Block[] {
  const b: Block[] = [];
  const t = LABELS[countryTag(o.country) === 'JP' ? 'jp' : 'th'];
  const field = (label: string, value: string, first = false) => {
    b.push({ text: label, size: 25, weight: 600, color: SOFT, gapBefore: first ? 0 : 14 });
    b.push({ text: value || '—', size: 35, weight: 700, color: INK, gapBefore: 2 });
  };
  field(t.senderName, t.sender, true);
  if (t.phoneNo) field(t.senderPhone, t.phoneNo);
  b.push({ text: '', size: 0, weight: 400, color: INK, gapBefore: 14, rule: true });
  field(t.name, o.recipient || o.customer, true);
  field(t.address, o.address);
  field(t.phone, o.phone);
  b.push({ text: '', size: 0, weight: 400, color: INK, gapBefore: 14, rule: true });
  b.push({ text: t.items, size: 25, weight: 600, color: SOFT, gapBefore: 0 });
  for (const it of o.items.filter((i) => !isDeliveryFee(i.name))) {
    b.push({ text: `${it.quantity}x ${it.name}`, size: 33, weight: 600, color: INK, gapBefore: 6 });
  }
  return b;
}

function drawCard(ctx: CanvasRenderingContext2D, o: PrintOrder, x: number, y: number) {
  // Cutting line.
  ctx.save();
  ctx.setLineDash([14, 10]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#555';
  ctx.strokeRect(x, y, CELL_W, CELL_H);
  ctx.restore();

  const left = x + PAD;
  const width = CELL_W - 2 * PAD;
  let top = y + PAD;

  // Date, large, with the country tag on the right.
  ctx.textBaseline = 'top';
  ctx.fillStyle = INK;
  ctx.font = `700 64px ${FONT}`;
  ctx.fillText(prettyDate(o.deliveryDate), left, top);
  // Country in the top right corner, e.g. (TH) or (JP).
  ctx.textAlign = 'right';
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText(`(${countryTag(o.country)})`, left + width, top + 10);
  ctx.textAlign = 'left';
  top += 76;

  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = SOFT;
  ctx.fillText(o.orderNo, left, top);
  top += 34;
  ctx.fillStyle = INK;
  ctx.fillRect(left, top, width, 3);
  top += 14;

  // The body shrinks until it fits the card.
  const room = y + CELL_H - PAD - top;
  const blocks = blocksFor(o);
  const lay = (scale: number) => {
    let h = 0;
    const rows: { text: string; size: number; weight: number; color: string; gap: number; indent: number; rule?: boolean }[] = [];
    for (const b of blocks) {
      if (b.rule) {
        const gap = Math.round(b.gapBefore * scale);
        rows.push({ text: '', size: 0, weight: 400, color: INK, gap, indent: 0, rule: true });
        h += gap + 14;
        continue;
      }
      const size = Math.round(b.size * scale);
      ctx.font = `${b.weight} ${size}px ${FONT}`;
      const lines = wrap(ctx, b.text, width - (b.indent ?? 0));
      lines.forEach((text, i) => {
        const gap = i === 0 ? Math.round(b.gapBefore * scale) : Math.round(size * 0.12);
        rows.push({ text, size, weight: b.weight, color: b.color, gap, indent: b.indent ?? 0 });
        h += gap + Math.round(size * 1.25);
      });
    }
    return { rows, h };
  };
  let scale = 1;
  let laid = lay(scale);
  while (laid.h > room && scale > 0.5) {
    scale -= 0.05;
    laid = lay(scale);
  }
  // Still too long at the smallest size: keep a line free to say there is more on the order.
  const overflow = laid.h > room;
  const space = overflow ? room - 34 : room;
  let used = 0;
  for (let i = 0; i < laid.rows.length; i++) {
    const r = laid.rows[i];
    const step = r.gap + (r.rule ? 14 : Math.round(r.size * 1.25));
    if (used + step > space) {
      ctx.font = `600 22px ${FONT}`;
      ctx.fillStyle = INK;
      ctx.fillText('… more on the order', left, top + 8);
      break;
    }
    used += step;
    top += r.gap;
    if (r.rule) {
      ctx.fillStyle = SOFT;
      ctx.fillRect(left, top + 4, width, 2);
      top += 14;
      continue;
    }
    ctx.font = `${r.weight} ${r.size}px ${FONT}`;
    ctx.fillStyle = r.color;
    ctx.fillText(r.text, left + r.indent, top);
    top += Math.round(r.size * 1.25);
  }
}

function drawPage(orders: PrintOrder[], pageNo: number, pages: number, today: Date, heading: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.textBaseline = 'top';
  ctx.fillStyle = INK;
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText(heading, MARGIN_SIDE, 5 * MM);
  ctx.font = `400 26px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`Printed ${prettyDate(`${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`)} ${today.getFullYear()}   ·   Page ${pageNo} / ${pages}`, PAGE_W - MARGIN_SIDE, 5 * MM + 3);
  ctx.textAlign = 'left';
  orders.forEach((o, i) => {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    drawCard(ctx, o, MARGIN_SIDE + col * CELL_W, MARGIN_TOP + row * CELL_H);
  });
  return canvas;
}

export const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf))) : reject(new Error('Could not draw the page'))),
      'image/jpeg',
      0.92
    )
  );

// A PDF with one full-page JPEG per A4 page.
export function pdfFromJpegs(pages: { data: Uint8Array; w: number; h: number }[], pageW = 595.28, pageH = 841.89): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const put = (p: Uint8Array | string) => {
    const bytes = typeof p === 'string' ? enc.encode(p) : p;
    parts.push(bytes);
    length += bytes.length;
  };
  const obj = (n: number) => {
    offsets[n] = length;
    put(`${n} 0 obj\n`);
  };

  put('%PDF-1.4\n');
  const pageObj = (i: number) => 3 + i * 3;
  obj(1);
  put('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  obj(2);
  put(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>\nendobj\n`);
  pages.forEach((p, i) => {
    const n = pageObj(i);
    obj(n);
    put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>\nendobj\n`);
    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    obj(n + 1);
    put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    obj(n + 2);
    put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.data.length} >>\nstream\n`);
    put(p.data);
    put('\nendstream\nendobj\n');
  });
  const total = 3 + pages.length * 3;
  const xref = length;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) put(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

// Builds the PDF for these orders (already filtered and sorted by the caller).
export async function renderUpcomingOrdersPdf(orders: PrintOrder[], heading = 'So Chic Gifts · Upcoming orders'): Promise<Blob> {
  await Promise.all([
    document.fonts.load(`700 64px ${FONT}`),
    document.fonts.load(`600 28px ${FONT}`),
    document.fonts.load(`400 25px ${FONT}`),
    document.fonts.load(`700 28px 'Noto Sans Thai'`),
    document.fonts.load(`600 21px 'Noto Sans Thai'`),
    document.fonts.load(`700 28px 'Noto Sans JP'`),
    document.fonts.load(`600 21px 'Noto Sans JP'`),
  ]);
  const today = new Date();
  const pageCount = Math.ceil(orders.length / CARDS_PER_PAGE);
  const jpegs: { data: Uint8Array; w: number; h: number }[] = [];
  for (let p = 0; p < pageCount; p++) {
    const canvas = drawPage(orders.slice(p * CARDS_PER_PAGE, (p + 1) * CARDS_PER_PAGE), p + 1, pageCount, today, heading);
    jpegs.push({ data: await toJpeg(canvas), w: PAGE_W, h: PAGE_H });
  }
  return pdfFromJpegs(jpegs);
}
