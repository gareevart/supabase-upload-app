'use client';

import {useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {ActionButton} from '@gravity-ui/aikit';
import {ArrowDownToLine, ArrowsExpand, ChevronLeft, ChevronRight, Display, MagnifierMinus, MagnifierPlus, Xmark} from '@gravity-ui/icons';
import {Button, Icon, Modal, Text} from '@gravity-ui/uikit';
import {useI18n} from '@/app/contexts/I18nContext';
import type {Presentation} from '@/lib/artifacts/model';
import {FONT, layoutSlide, PAGE} from '../lib/slideLayout';
import './PresentationCard.css';

function SlidePreview({deck, index}: {deck: Presentation; index: number}) {
  const {background, parts} = useMemo(() => layoutSlide(deck, index), [deck, index]);
  return (
    <svg viewBox={'0 0 ' + PAGE.w + ' ' + PAGE.h} className="presentation-card__page" role="img"
      aria-label={parts.flatMap(p => p.kind === 'text' ? p.lines : []).join(' ')}>
      <rect width={PAGE.w} height={PAGE.h} fill={'#' + background} />
      {parts.map((part, i) => {
        const {x, y, w, h} = part;
        const fill = '#' + part.color;
        if (part.kind === 'ellipse') {
          return <ellipse key={i} cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill={fill} />;
        }
        if (part.kind === 'rect') return <rect key={i} x={x} y={y} width={w} height={h} fill={fill} />;
        if (part.kind === 'text') return (
          <text key={i} fontFamily={FONT + ', sans-serif'} fontSize={part.size}
            fontWeight={part.bold ? 700 : 400} fill={fill}>
            {part.lines.map((line, row) =>
              <tspan key={row} x={x} y={y + part.leading * (row + 0.5) + part.size * 0.35}>{line}</tspan>)}
          </text>
        );
      })}
    </svg>
  );
}

export function PresentationCard({deck}: {deck: Presentation}) {
  const {t} = useI18n();
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const touch = useRef<{x: number; y: number} | null>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const count = deck.slides.length;
  const move = (step: number) => setIndex(i => Math.max(0, Math.min(count - 1, i + step)));
  const onKey = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowLeft') move(-1);
    else if (event.key === 'ArrowRight') move(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  async function download() {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const {downloadPowerPoint} = await import('../lib/pptx');
      await downloadPowerPoint(deck);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  const renderViewer = (large: boolean) => (
    <div className="presentation-card" tabIndex={0} role="group" aria-label={deck.title}
      ref={large ? viewer : undefined} onKeyDown={onKey}>
      {!large && <div className="presentation-card__header">
        <Icon data={Display} size={16} />
        <Text variant="subheader-1">{t('slides.mode')}</Text>
        <ActionButton size="l" view="flat" tooltipTitle={t('slides.expand')} onClick={() => setExpanded(true)}>
          <Icon data={ArrowsExpand} size={16} />
        </ActionButton>
      </div>}
      <div className="presentation-card__slide" data-zoomed={large && zoomed}
        onTouchStart={e => {
          if (large && zoomed) return;
          const point = e.touches[0];
          touch.current = e.touches.length === 1 ? {x: point.clientX, y: point.clientY} : null;
        }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={e => {
          const start = touch.current;
          touch.current = null;
          if (!start || !e.changedTouches.length) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) > Math.max(38, Math.abs(dy) * 1.5)) move(dx < 0 ? 1 : -1);
        }}>
        <SlidePreview deck={deck} index={index} />
      </div>
      <div className="presentation-card__toolbar">
        <ActionButton size="l" view="flat" tooltipTitle={t('slides.previous')} disabled={index === 0}
          onClick={() => move(-1)}><Icon data={ChevronLeft} size={16} /></ActionButton>
        <Text variant="body-2" className="presentation-card__counter" aria-live="polite" aria-atomic>
          {index + 1} / {count}
        </Text>
        <ActionButton size="l" view="flat" tooltipTitle={t('slides.next')} disabled={index === count - 1}
          onClick={() => move(1)}><Icon data={ChevronRight} size={16} /></ActionButton>
        {large && <ActionButton size="l" view="flat" wrapperClassName="presentation-card__zoom"
          tooltipTitle={t(zoomed ? 'slides.zoomOut' : 'slides.zoomIn')}
          onClick={() => setZoomed(!zoomed)}>
          <Icon data={zoomed ? MagnifierMinus : MagnifierPlus} size={16} />
        </ActionButton>}
        {large && <ActionButton size="l" view="flat" tooltipTitle={t('slides.close')} onClick={() => setExpanded(false)}>
          <Icon data={Xmark} size={16} />
        </ActionButton>}
        <Button size="l" view="action" className="presentation-card__download" loading={saving}
          onClick={() => void download()}>
          <Icon data={ArrowDownToLine} size={16} />{t('slides.download')}
        </Button>
      </div>
      {failed && <Text role="alert" color="danger" className="presentation-card__error">{t('slides.downloadError')}</Text>}
    </div>
  );
  return <>
    {renderViewer(false)}
    <Modal open={expanded} onOpenChange={setExpanded} onTransitionOutComplete={() => setZoomed(false)} aria-label={deck.title} initialFocus={viewer}
      className="presentation-viewer" contentOverflow="auto">
      {renderViewer(true)}
    </Modal>
  </>;
}
