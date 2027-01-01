import type {Presentation} from '@/lib/artifacts/model';

// All coordinates are PowerPoint points. Both renderers consume this same scene.
export const PAGE = {w: 960, h: 540};
export const FONT = 'Arial';
type Box = {x: number; y: number; w: number; h: number; color: string};
type TextBlock = Box & {kind: 'text'; lines: string[]; size: number; leading: number; bold: boolean};
type Part = TextBlock | (Box & {kind: 'rect' | 'ellipse'});
export type SlideLayout = {background: string; parts: Part[]};
const themes = {
  blue: {ink: '11183E', accent: '364DCB', light: 'C0D0FF', paper: 'F5F7FF', muted: '4A557A'},
  green: {ink: '0B352F', accent: '08735A', light: 'B5EAB4', paper: 'F2F8F2', muted: '46675F'},
  orange: {ink: '3A1D21', accent: 'B83D1C', light: 'FFBE81', paper: 'FFF7F0', muted: '78554D'},
};

let canvas: CanvasRenderingContext2D | null | undefined;
function measure(bold: boolean) {
  if (canvas === undefined && typeof document !== 'undefined') {
    canvas = document.createElement('canvas').getContext('2d');
  }
  // Measure once at a fixed size and scale the advances during fitting.
  const ctx = canvas;
  if (ctx) ctx.font = (bold ? 'bold ' : '') + '100px ' + FONT;
  const widths = new Map<string, number>();
  return (word: string) => {
    if (!widths.has(word)) widths.set(word, ctx ? ctx.measureText(word).width / 100 : Array.from(word).length * 0.75);
    return widths.get(word)!;
  };
}

function fit(value: string, box: Box, max: number, bold: boolean): TextBlock {
  const width = measure(bold);
  const words = value.split(/\s+/);
  // Reserve a little width for substitute fonts. Never truncate a long URL or identifier.
  for (let size = max; ; size--) {
    const limit = box.w * 0.96 / size;
    const lines: string[] = [];
    let line = '', used = 0;
    for (const word of words) {
      if (line && used + width(' ') + width(word) > limit) {
        lines.push(line);
        line = '';
        used = 0;
      }
      if (width(word) > limit) {
        for (const char of word) {
          if (line && used + width(char) > limit) {
            lines.push(line);
            line = '';
            used = 0;
          }
          line += char;
          used += width(char);
        }
      } else {
        if (line) {
          line += ' ';
          used += width(' ');
        }
        line += word;
        used += width(word);
      }
    }
    if (line) lines.push(line);
    const leading = size * 1.19;
    const h = leading * lines.length;
    if (h <= box.h || size === 1) return {...box, kind: 'text', h, lines, size, leading, bold};
  }
}

export function layoutSlide(deck: Presentation, index: number): SlideLayout {
  const slide = deck.slides[index];
  const {ink, accent, light, paper, muted} = themes[deck.theme];
  const parts: Part[] = [];
  const shape = (kind: 'rect' | 'ellipse', x: number, y: number, w: number, h: number, color: string) =>
    parts.push({kind, x, y, w, h, color});
  const text = (value: string, x: number, y: number, w: number, h: number, size: number, color: string, bold = false) => {
    const block = fit(value, {x, y, w, h, color}, size, bold);
    parts.push(block);
    return block;
  };
  const number = (n: number) => String(n).padStart(2, '0');
  if (slide.layout === 'cover') {
    // A stack of offset discs. The overlaps are intentional, all shapes stay editable.
    for (let i = 0; i < 8; i++) {
      const y = 53 + i * 22;
      shape('ellipse', 609, y, 280, 280, light);
      shape('ellipse', 611, y + 2, 276, 276, i === 7 ? light : ink);
    }
    shape('ellipse', 702, 300, 94, 94, accent);
    const heading = text(slide.title, 54, 0, 526, slide.subtitle ? 260 : 392, 57, paper, true);
    const sub = slide.subtitle ? text(slide.subtitle, 56, 0, 496, 124, 23, light) : null;
    heading.y = (PAGE.h - heading.h - (sub ? sub.h + 24 : 0)) / 2;
    if (sub) sub.y = heading.y + heading.h + 24;
    return {background: ink, parts};
  }
  const statement = slide.layout === 'statement';
  const background = statement ? light : paper;
  text(deck.title, 54, 32, 750, 32, 14, statement ? ink : muted, true);
  text(number(index + 1) + ' / ' + number(deck.slides.length), 840, 32, 78, 24, 14, ink, true);

  if (statement) {
    const headline = text(slide.title, 54, 0, 848, 206, 51, ink, true);
    const detail = text(slide.detail, 56, 0, 794, 148, 24, ink);
    headline.y = (PAGE.h + 36 - headline.h - detail.h - 28) / 2;
    detail.y = headline.y + headline.h + 28;
    return {background, parts};
  }
  const header = text(slide.title, 54, 76, 852, 104, 37, ink, true);
  const top = header.y + header.h + 34;
  const height = 495 - top;
  switch (slide.layout) {
    case 'points': {
      const row = height / slide.items.length;
      slide.items.forEach((item, i) => {
        const y = top + i * row;
        shape('rect', 54, y, 852, 1.2, light);
        text(number(i + 1), 54, y + 13, 48, row - 20, 18, accent, true);
        text(item.heading, 117, y + 12, 289, row - 20, 23, ink, true);
        text(item.text, 423, y + 12, 483, row - 20, 20, muted);
      });
      break;
    }
    case 'comparison':
      slide.items.forEach((item, i) => {
        const x = 54 + 444 * i;
        shape('rect', x, top, 408, 3, i ? accent : ink);
        const heading = text(item.heading, x, top + 23, 408, 94, 31, i ? accent : ink, true);
        const y = heading.y + heading.h + 22;
        text(item.text, x, y, 408, 495 - y, 24, ink);
      });
      break;
    case 'metric': {
      const value = text(slide.value, 49, top, 857, height * 0.52, 126, accent, true);
      const y = value.y + value.h + 13;
      text(slide.detail, 55, y, 831, 495 - y, 25, ink);
      break;
    }
    case 'bars': {
      const row = height / slide.items.length;
      const max = Math.max(...slide.items.map(item => item.value));
      slide.items.forEach(({label, value}, i) => {
        const mid = top + (i + 0.5) * row;
        const left = text(label, 54, 0, 246, row - 9, 19, ink);
        left.y = mid - left.h / 2;
        shape('rect', 319, mid - 12, 398, 24, light);
        if (value > 0) shape('rect', 319, mid - 12, 398 * (value / max), 24, accent);
        const right = text([value, slide.unit].filter(v => v !== undefined).join(' '), 735, 0, 171, row - 9, 20, ink, true);
        right.y = mid - right.h / 2;
      });
      break;
    }
  }
  return {background, parts};
}
