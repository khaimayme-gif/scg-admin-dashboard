import '@fontsource/arsenal/400.css';
import '@fontsource/arsenal/700.css';
import '@fontsource/noto-sans-myanmar/400.css';
import '@fontsource/playpen-sans/400.css';
import '@fontsource/playpen-sans/500.css';
import '@fontsource/belleza/400.css';
import birthdayBg from './assets/love-note-birthday.png';
import letterBg from './assets/love-note-letter.png';
import d3Bg from './assets/love-note-d3.png';
import d4Bg from './assets/love-note-d4.png';
import d5Bg from './assets/love-note-d5.png';
import d6Bg from './assets/love-note-d6.png';
import d7Bg from './assets/love-note-d7.png';

// The printed love note that goes with every order. The artwork (bow, frame, hearts, the title, "With
// love," and the closing line) is a fixed image; only the date, the greeting, the message and the
// name are drawn on top. Positions are in pixels of that artwork, so a sharper copy of the same
// artwork (same shape) can replace the file and the text lands in the same places.

export interface LoveNoteTemplate {
  id: string;
  name: string;
  background: string;
  width: number; // artwork size in px
  height: number;
  color: string;
  font: string; // CSS font-family stack for everything drawn on this card
  weight: number;
  defaultGreeting: string;
  // Date, greeting and "from" are optional: a card without them just leaves them out (and the form
  // hides those boxes).
  date?: { x: number; y: number; size: number; spacing: number }; // centred
  greeting?: { x: number; y: number; size: number; maxWidth: number };
  body: { x: number; y: number; maxWidth: number; maxBottom: number; size: number; minSize: number; pitch: number; align?: 'left' | 'center' }; // x is the centre when centred
  from?: { x: number; y: number; size: number }; // right-aligned at x
}

export const LOVE_NOTE_TEMPLATES: LoveNoteTemplate[] = [
  {
    id: 'birthday',
    name: 'Design 1',
    background: birthdayBg,
    width: 624,
    height: 892,
    color: '#bb2e33',
    font: "'Arsenal', 'Noto Sans Myanmar', sans-serif",
    weight: 400,
    defaultGreeting: 'Happy Birthday, Baby!',
    date: { x: 316, y: 206.5, size: 21, spacing: 1 },
    greeting: { x: 161.5, y: 321.5, size: 19.5, maxWidth: 335 },
    body: { x: 161.5, y: 381.5, maxWidth: 335, maxBottom: 496, size: 19.5, minSize: 12, pitch: 1.55 },
    from: { x: 473, y: 572, size: 24 },
  },
  {
    // A4 letter: gift-box illustration on top, a centred handwritten message, heart hands below.
    id: 'letter',
    name: 'Design 2',
    background: letterBg,
    width: 620,
    height: 877,
    color: '#111111',
    font: "'Playpen Sans', 'Noto Sans Myanmar', sans-serif",
    weight: 500,
    defaultGreeting: '',
    body: { x: 310, y: 192, maxWidth: 470, maxBottom: 655, size: 15.5, minSize: 9, pitch: 1.62, align: 'center' },
  },
  {
    // Stamped "A Letter to My Love": the message on the plain paper, signed under "With all my love,".
    id: 'design3',
    name: 'Design 3',
    background: d3Bg,
    width: 620,
    height: 877,
    color: '#222222',
    font: "'Playpen Sans', 'Noto Sans Myanmar', sans-serif",
    weight: 500,
    defaultGreeting: '',
    body: { x: 100, y: 275, maxWidth: 420, maxBottom: 640, size: 15, minSize: 9, pitch: 1.62 },
    from: { x: 498, y: 728, size: 20 },
  },
  {
    // Doodle sun and hearts on a wavy white page.
    id: 'design4',
    name: 'Design 4',
    background: d4Bg,
    width: 620,
    height: 877,
    color: '#3b3b3b',
    font: "'Playpen Sans', 'Noto Sans Myanmar', sans-serif",
    weight: 500,
    defaultGreeting: '',
    body: { x: 313, y: 225, maxWidth: 300, maxBottom: 690, size: 15, minSize: 9, pitch: 1.62, align: 'center' },
  },
  {
    // Lace frame with gold wax seals.
    id: 'design5',
    name: 'Design 5',
    background: d5Bg,
    width: 620,
    height: 877,
    color: '#5a2d36',
    font: "'Belleza', 'Noto Sans Myanmar', sans-serif",
    weight: 400,
    defaultGreeting: '',
    body: { x: 310, y: 185, maxWidth: 360, maxBottom: 665, size: 16, minSize: 9, pitch: 1.65, align: 'center' },
  },
  {
    // Pink watercolour with bows and an envelope.
    id: 'design6',
    name: 'Design 6',
    background: d6Bg,
    width: 620,
    height: 877,
    color: '#8a2f55',
    font: "'Belleza', 'Noto Sans Myanmar', sans-serif",
    weight: 400,
    defaultGreeting: '',
    body: { x: 310, y: 150, maxWidth: 440, maxBottom: 595, size: 16, minSize: 9, pitch: 1.65, align: 'center' },
  },
  {
    // Pink wavy page with hearts and butterflies.
    id: 'design7',
    name: 'Design 7',
    background: d7Bg,
    width: 620,
    height: 877,
    color: '#7a2f5a',
    font: "'Belleza', 'Noto Sans Myanmar', sans-serif",
    weight: 400,
    defaultGreeting: '',
    body: { x: 310, y: 160, maxWidth: 400, maxBottom: 700, size: 16, minSize: 9, pitch: 1.65, align: 'center' },
  },
];

export interface LoveNoteText {
  greeting: string;
  body: string;
  from: string;
  date: string; // already written out, e.g. "18 October, 2026"
}


const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "2026-10-18" → "18 October, 2026"
export const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return '';
  return `${d} ${MONTHS[m - 1]}, ${y}`;
};

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

const loadFonts = (font: string, weight: number) =>
  Promise.all([document.fonts.load(`${weight} 40px ${font}`), document.fonts.load(`700 40px ${font}`), document.fonts.load(`400 40px 'Noto Sans Myanmar'`)]);

// Breaks a paragraph into lines no wider than maxWidth. A word that is wider than a line on its own
// (Burmese text has few spaces) is broken between characters.
const wrap = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  const lines: string[] = [];
  let line = '';
  const push = (word: string) => {
    const tryLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(tryLine).width <= maxWidth) {
      line = tryLine;
      return;
    }
    if (line) {
      lines.push(line);
      line = '';
    }
    if (ctx.measureText(word).width <= maxWidth) {
      line = word;
      return;
    }
    for (const ch of Array.from(word)) {
      if (ctx.measureText(line + ch).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line += ch;
      }
    }
  };
  text.split(/\s+/).filter(Boolean).forEach(push);
  if (line) lines.push(line);
  return lines;
};

export interface LoveNoteResult {
  canvas: HTMLCanvasElement;
  overflow: boolean; // the message is too long to fit even at the smallest size
}

export async function drawLoveNote(template: LoveNoteTemplate, text: LoveNoteText, scale = 3): Promise<LoveNoteResult> {
  const FONT = template.font;
  const W = template.weight;
  const [bg] = await Promise.all([loadImage(template.background), loadFonts(FONT, W)]);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(template.width * scale);
  canvas.height = Math.round(template.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.fillStyle = template.color;
  ctx.textBaseline = 'alphabetic';

  // Date, centred above the title.
  if (text.date && template.date) {
    const d = template.date;
    ctx.font = `${W} ${d.size}px ${FONT}`;
    ctx.letterSpacing = `${d.spacing}px`;
    ctx.textAlign = 'center';
    ctx.fillText(text.date, d.x + d.spacing / 2, d.y);
    ctx.letterSpacing = '0px';
  }

  // Greeting: one line, shrunk if it is long.
  ctx.textAlign = 'left';
  const g = template.greeting;
  if (g && text.greeting) {
    let gs = g.size;
    ctx.font = `${W} ${gs}px ${FONT}`;
    while (ctx.measureText(text.greeting).width > g.maxWidth && gs > 12) {
      gs -= 0.5;
      ctx.font = `${W} ${gs}px ${FONT}`;
    }
    ctx.fillText(text.greeting, g.x, g.y);
  }

  // Message: the largest size at which it fits between the greeting and "With love,".
  const b = template.body;
  const paragraphs = text.body.replace(/\r/g, '').split('\n');
  let size = b.size;
  let lines: string[] = [];
  let overflow = false;
  for (;;) {
    ctx.font = `${W} ${size}px ${FONT}`;
    lines = [];
    for (const p of paragraphs) {
      if (p.trim() === '') lines.push('');
      else lines.push(...wrap(ctx, p, b.maxWidth));
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const lastBaseline = b.y + (lines.length - 1) * size * b.pitch;
    if (lastBaseline <= b.maxBottom) break;
    if (size <= b.minSize) {
      overflow = true;
      break;
    }
    size -= 0.5;
  }
  ctx.textAlign = b.align === 'center' ? 'center' : 'left';
  lines.forEach((line, i) => {
    if (line) ctx.fillText(line, b.x, b.y + i * size * b.pitch);
  });

  // From, under "With love,".
  if (text.from && template.from) {
    ctx.textAlign = 'right';
    const f = template.from;
    let fs = f.size;
    ctx.font = `${W} ${fs}px ${FONT}`;
    while (ctx.measureText(text.from).width > 200 && fs > 12) {
      fs -= 0.5;
      ctx.font = `${W} ${fs}px ${FONT}`;
    }
    ctx.fillText(text.from, f.x, f.y);
  }

  return { canvas, overflow };
}

export async function renderLoveNotePng(template: LoveNoteTemplate, text: LoveNoteText, scale = 3): Promise<{ blob: Blob; overflow: boolean }> {
  const { canvas, overflow } = await drawLoveNote(template, text, scale);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the image'))), 'image/png'));
  return { blob, overflow };
}
