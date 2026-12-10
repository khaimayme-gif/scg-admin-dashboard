// Width of text on a canvas. Some phones (iPhone Safari) measure Thai, Burmese and Japanese text on a
// canvas wrongly, so right-aligned lines start in the wrong place and lines never wrap. For those
// scripts the width is read from a hidden page element in the same font instead, which the browser
// measures properly. Plain Latin text still uses the canvas.

const COMPLEX = /[฀-๿က-႟぀-ヿ一-鿿]/;
let probe: HTMLSpanElement | null = null;

export const hasComplexScript = (text: string) => COMPLEX.test(text);

export function measure(ctx: CanvasRenderingContext2D, text: string): number {
  if (!hasComplexScript(text)) return ctx.measureText(text).width;
  if (!probe) {
    probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;white-space:pre;pointer-events:none';
    document.body.appendChild(probe);
  }
  probe.style.font = ctx.font;
  probe.textContent = text;
  return probe.getBoundingClientRect().width;
}

// fillText for any alignment, placed from the measured width so it lands right on every phone.
export function fillAligned(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign) {
  if (!hasComplexScript(text) || align === 'left' || align === 'start') {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return;
  }
  const w = measure(ctx, text);
  ctx.textAlign = 'left';
  ctx.fillText(text, align === 'center' ? x - w / 2 : x - w, y);
  ctx.textAlign = align;
}
