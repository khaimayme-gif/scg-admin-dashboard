// The baht sign is drawn by hand (a capital B with a bar through it) instead of as a character.
// Phones have no baht sign in the cards' font and measure the substitute one wrongly, which pushed
// right-aligned prices out of line; the letter B and the digits are in the font, so they measure
// the same everywhere.

const sizeOf = (ctx: CanvasRenderingContext2D) => Number(/([\d.]+)px/.exec(ctx.font)?.[1] ?? 40);

// Width of a price string, counting the hand-drawn sign as a "B".
export const measureMoney = (ctx: CanvasRenderingContext2D, text: string) => ctx.measureText(text.replace('฿', 'B')).width;

// Draws a price ending at xRight, using the context's current font and fill.
export const fillMoneyRight = (ctx: CanvasRenderingContext2D, text: string, xRight: number, y: number) => {
  if (!text.endsWith('฿')) {
    ctx.textAlign = 'right';
    ctx.fillText(text, xRight, y);
    return;
  }
  const size = sizeOf(ctx);
  const bw = ctx.measureText('B').width;
  const gap = ctx.measureText(' ').width;
  const x0 = xRight - bw;
  ctx.textAlign = 'right';
  ctx.fillText(text.slice(0, -1).trimEnd(), x0 - gap, y);
  ctx.textAlign = 'left';
  ctx.fillText('B', x0, y);
  const bar = Math.max(2, size * 0.075);
  ctx.fillRect(x0 + bw / 2 - bar / 2, y - size * 0.727 - size * 0.14, bar, size * 0.727 + size * 0.28);
  ctx.textAlign = 'right';
};
