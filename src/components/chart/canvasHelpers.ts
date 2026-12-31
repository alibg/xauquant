import type { TrapPattern } from '../../quant/types';
import type { Rect } from './chartTypes';

const TEXT_WIDTH_CACHE = new Map<string, number>();

export function measureTextCached(ctx: CanvasRenderingContext2D, text: string): number {
  const key = `${ctx.font}\x00${text}`;
  const cached = TEXT_WIDTH_CACHE.get(key);
  if (cached !== undefined) return cached;
  const width = ctx.measureText(text).width;
  if (TEXT_WIDTH_CACHE.size > 800) TEXT_WIDTH_CACHE.clear();
  TEXT_WIDTH_CACHE.set(key, width);
  return width;
}

export function formatShortTradeDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

/** 5-Tier Zero-Overlap Collision Grid for high-density label placement. */
export class CollisionGrid {
  private placed: Rect[] = [];

  tryPlace(rect: Rect, maxTiers = 5, stepY = 18): Rect | null {
    for (let tier = 0; tier < maxTiers; tier++) {
      const candidate: Rect = {
        x: rect.x,
        y: rect.y - tier * stepY,
        w: rect.w,
        h: rect.h,
      };
      if (!this.collides(candidate)) {
        this.placed.push(candidate);
        return candidate;
      }
    }
    return null;
  }

  tryPlaceExact(rect: Rect): Rect | null {
    if (this.collides(rect)) return null;
    this.placed.push(rect);
    return rect;
  }

  reserve(rect: Rect): void {
    this.placed.push(rect);
  }

  private collides(a: Rect): boolean {
    const pad = 7;
    for (const b of this.placed) {
      if (
        a.x < b.x + b.w + pad &&
        a.x + a.w + pad > b.x &&
        a.y < b.y + b.h + pad &&
        a.y + a.h + pad > b.y
      ) {
        return true;
      }
    }
    return false;
  }
}

export function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export type SmcMiniIconKind = 'ob' | 'fvg' | 'brk' | 'liq' | 'fib';

export function drawSmcMiniIcon(
  ctx: CanvasRenderingContext2D,
  kind: SmcMiniIconKind,
  x: number,
  y: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 0.95;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'ob') {
    ctx.fillRect(x, y - 2.4, 4.8, 1.7);
    ctx.globalAlpha = 0.6;
    ctx.fillRect(x, y + 0.5, 4.8, 1.7);
  } else if (kind === 'fvg') {
    ctx.strokeRect(x + 0.2, y - 2.5, 4.6, 5);
    ctx.beginPath();
    ctx.moveTo(x + 1, y);
    ctx.lineTo(x + 4, y);
    ctx.stroke();
  } else if (kind === 'brk') {
    ctx.beginPath();
    ctx.moveTo(x + 3.2, y - 2.7);
    ctx.lineTo(x + 0.8, y + 0.2);
    ctx.lineTo(x + 2.7, y + 0.2);
    ctx.lineTo(x + 1.8, y + 2.7);
    ctx.lineTo(x + 4.4, y - 0.2);
    ctx.lineTo(x + 2.6, y - 0.2);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'liq') {
    ctx.beginPath();
    ctx.moveTo(x + 2.5, y - 2.6);
    ctx.lineTo(x + 4.9, y);
    ctx.lineTo(x + 2.5, y + 2.6);
    ctx.lineTo(x + 0.1, y);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(x, y - 2);
    ctx.lineTo(x + 4.8, y - 2);
    ctx.moveTo(x, y);
    ctx.lineTo(x + 3.4, y);
    ctx.moveTo(x, y + 2);
    ctx.lineTo(x + 4.8, y + 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawPatternGlyph(
  ctx: CanvasRenderingContext2D,
  pattern: TrapPattern,
  cx: number,
  cy: number,
  r: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.35;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pattern.startsWith('JUDAS_SWING')) {
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.18, cy - r * 0.54);
    ctx.lineTo(cx - r * 0.26, cy + r * 0.02);
    ctx.lineTo(cx + r * 0.22, cy - r * 0.02);
    ctx.lineTo(cx - r * 0.18, cy + r * 0.54);
    ctx.stroke();
  } else if (pattern.startsWith('TURTLE_SOUP') || pattern.startsWith('STOP_HUNT')) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.62);
    ctx.lineTo(cx, cy - r * 0.34);
    ctx.moveTo(cx, cy + r * 0.34);
    ctx.lineTo(cx, cy + r * 0.62);
    ctx.moveTo(cx - r * 0.62, cy);
    ctx.lineTo(cx - r * 0.34, cy);
    ctx.moveTo(cx + r * 0.34, cy);
    ctx.lineTo(cx + r * 0.62, cy);
    ctx.stroke();
  } else if (pattern.startsWith('RSI_DIVERGENCE')) {
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.5, cy + r * 0.12);
    ctx.lineTo(cx - r * 0.05, cy - r * 0.34);
    ctx.lineTo(cx + r * 0.48, cy + r * 0.06);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.46, cy + r * 0.44);
    ctx.lineTo(cx + r * 0.46, cy + r * 0.22);
    ctx.stroke();
  } else {
    const isTop = pattern.includes('UTAD');
    ctx.beginPath();
    if (isTop) {
      ctx.moveTo(cx - r * 0.42, cy - r * 0.18);
      ctx.lineTo(cx, cy + r * 0.28);
      ctx.lineTo(cx + r * 0.42, cy - r * 0.18);
    } else {
      ctx.moveTo(cx - r * 0.42, cy + r * 0.18);
      ctx.lineTo(cx, cy - r * 0.28);
      ctx.lineTo(cx + r * 0.42, cy + r * 0.18);
    }
    ctx.stroke();
  }
  ctx.restore();
}
