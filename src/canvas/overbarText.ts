import { parseOverbarLabel } from '../core/labelFormat';

function parseFontSizePx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 11;
}

/**
 * Measure rendered width of text that may contain KiCad-style `~{...}` overbar markup.
 */
export function measureOverbarText(ctx: CanvasRenderingContext2D, text: string): number {
  if (!text.includes('~{')) {
    return ctx.measureText(text).width;
  }
  const segments = parseOverbarLabel(text);
  let width = 0;
  for (const seg of segments) {
    width += ctx.measureText(seg.text).width;
  }
  return width;
}

/**
 * Draw text onto a Canvas 2D context, rendering any `~{...}` segments with a crisp
 * horizontal overbar directly above the characters.
 * Respects `ctx.textAlign`, `ctx.textBaseline`, `ctx.fillStyle`, `ctx.font`, and optional `maxWidth`.
 */
export function drawOverbarText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth?: number,
): void {
  if (!text.includes('~{')) {
    if (maxWidth !== undefined) ctx.fillText(text, x, y, maxWidth);
    else ctx.fillText(text, x, y);
    return;
  }

  const segments = parseOverbarLabel(text);
  if (segments.length === 0) return;

  const hasBar = segments.some((s) => s.overbar);
  if (!hasBar) {
    const plain = segments.map((s) => s.text).join('');
    if (maxWidth !== undefined) ctx.fillText(plain, x, y, maxWidth);
    else ctx.fillText(plain, x, y);
    return;
  }

  const widths = segments.map((seg) => ctx.measureText(seg.text).width);
  let totalWidth = 0;
  for (const w of widths) totalWidth += w;

  const align = ctx.textAlign;
  const baseline = ctx.textBaseline;
  const fontSize = parseFontSizePx(ctx.font);
  const scaleX =
    maxWidth !== undefined && maxWidth > 0 && totalWidth > maxWidth ? maxWidth / totalWidth : 1;

  // Determine uniform glyph top relative to local y=0 using cap-height + segment ascent
  const capMetrics = ctx.measureText('H');
  let maxAscent =
    typeof capMetrics.actualBoundingBoxAscent === 'number' &&
    (capMetrics.actualBoundingBoxAscent > 0 || capMetrics.actualBoundingBoxDescent > 0)
      ? capMetrics.actualBoundingBoxAscent
      : -1;

  if (maxAscent >= 0) {
    for (const seg of segments) {
      if (!seg.overbar) continue;
      const m = ctx.measureText(seg.text);
      if (typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > maxAscent) {
        maxAscent = m.actualBoundingBoxAscent;
      }
    }
  } else {
    // Fallback for environments without TextMetrics.actualBoundingBoxAscent
    if (baseline === 'top' || baseline === 'hanging') maxAscent = -fontSize * 0.08;
    else if (baseline === 'middle') maxAscent = fontSize * 0.36;
    else if (baseline === 'bottom' || baseline === 'ideographic') maxAscent = fontSize * 0.85;
    else maxAscent = fontSize * 0.72;
  }

  const barGap = Math.max(1.5, fontSize * 0.16);
  const barThickness = Math.max(1.05, fontSize * 0.1);
  const barY = -maxAscent - barGap;

  let startX = 0;
  if (align === 'center') {
    startX = -totalWidth / 2;
  } else if (align === 'right' || align === 'end') {
    startX = -totalWidth;
  }

  ctx.save();
  ctx.translate(x, y);
  if (scaleX < 1) {
    ctx.scale(scaleX, 1);
  }
  ctx.textAlign = 'left';

  let curX = startX;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segW = widths[i];
    ctx.fillText(seg.text, curX, 0);
    if (seg.overbar && segW > 0) {
      const inset = Math.min(0.4, segW * 0.08);
      ctx.fillRect(
        curX + inset,
        barY - barThickness / 2,
        Math.max(1, segW - inset * 2),
        barThickness,
      );
    }
    curX += segW;
  }

  ctx.restore();
}
