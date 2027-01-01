import PptxGenJS from 'pptxgenjs';
import type {Presentation} from '@/lib/artifacts/model';
import {FONT, layoutSlide} from './slideLayout';

export function presentationFilename(title: string) {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\.pptx$/i, '').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  return (Array.from(base).slice(0, 60).join('') || 'Presentation') + '.pptx';
}

export function createPowerPoint(deck: Presentation) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = deck.title;
  pptx.author = 'gareev.work';
  pptx.theme = {headFontFace: FONT, bodyFontFace: FONT};
  deck.slides.forEach((_, index) => {
    const slide = pptx.addSlide();
    const {background, parts} = layoutSlide(deck, index);
    slide.background = {color: background};
    for (const part of parts) {
      const bounds = {x: part.x / 72, y: part.y / 72, w: part.w / 72, h: part.h / 72};
      if (part.kind === 'text') {
        slide.addText(part.lines.join('\n'), {
          ...bounds, fontFace: FONT, fontSize: part.size, color: part.color, bold: part.bold,
          margin: 0, valign: 'top', align: 'left', wrap: false, lineSpacing: part.leading,
          paraSpaceBefore: 0, paraSpaceAfter: 0,
        });
      } else {
        slide.addShape(pptx.ShapeType[part.kind], {...bounds, fill: {color: part.color}, line: {transparency: 100}});
      }
    }
  });
  return pptx;
}

export async function downloadPowerPoint(deck: Presentation) {
  await createPowerPoint(deck).writeFile({fileName: presentationFilename(deck.title), compression: true});
}
