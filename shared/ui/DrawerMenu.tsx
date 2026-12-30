'use client';

import React, { useEffect, useId, useLayoutEffect, useState } from 'react';
import { Flex, Sheet } from '@gravity-ui/uikit';
import { useSheetPointerDrag } from './useSheetPointerDrag';
import { useSheetTabBarAnchor } from './useSheetTabBarAnchor';
import './DrawerMenu.css';

type DrawerMenuProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  /** Оставить место для bottom tab bar; overlay под навигацией (z-index) */
  reserveTabBar?: boolean;
  bottomOffset?: number;
  /** Mirror when Gravity starts opening/closing, before the dismissal callback. */
  onMotionOpenChange?: (open: boolean) => void;
};

export const DrawerMenu = ({
  open,
  onClose,
  title,
  children,
  footer,
  className = '',
  contentClassName = '',
  reserveTabBar = false,
  bottomOffset,
  onMotionOpenChange,
}: DrawerMenuProps) => {
  const sheetId = useId();
  const sheetDomId = sheetId.replace(/:/g, '');
  const sheetSelector = `.drawer-menu-sheet--${sheetDomId}`;
  const anchoredAboveTabBar = reserveTabBar || (bottomOffset ?? 0) > 0;
  const [mounted, setMounted] = useState(false);

  useSheetPointerDrag(open, sheetSelector, onClose);
  useSheetTabBarAnchor(open, sheetSelector, anchoredAboveTabBar);

  useEffect(() => {
    setMounted(true);
  }, []);

  useLayoutEffect(() => {
    if (!open || bottomOffset === undefined) {
      return;
    }

    let sheetRoot: HTMLElement | null = null;
    let frameId = 0;

    const applyOffset = () => {
      sheetRoot = document.querySelector(sheetSelector);
      if (!sheetRoot) {
        return false;
      }
      sheetRoot.style.setProperty('--drawer-offset-bottom', `${bottomOffset}px`);
      return true;
    };

    if (!applyOffset()) {
      frameId = window.requestAnimationFrame(applyOffset);
    }

    return () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
      sheetRoot?.style.removeProperty('--drawer-offset-bottom');
    };
  }, [open, bottomOffset, sheetSelector]);

  useLayoutEffect(() => {
    if (!open || !mounted || !onMotionOpenChange) return;

    let frameId = 0;
    let observer: MutationObserver | undefined;
    const attach = () => {
      const veil = document.querySelector<HTMLElement>(`${sheetSelector} .g-sheet__veil`);
      if (!veil) {
        frameId = window.requestAnimationFrame(attach);
        return;
      }

      const sync = () => {
        // Gravity updates the veil along with the panel, including built-in swipe
        // and backdrop dismissal. Ignore intermediate drag opacity.
        const opacity = veil.style.opacity;
        if (opacity === '1' || opacity === '0') onMotionOpenChange(opacity === '1');
      };
      observer = new MutationObserver(sync);
      observer.observe(veil, { attributes: true, attributeFilter: ['style'] });
      sync();
    };

    attach();
    return () => {
      window.cancelAnimationFrame(frameId);
      observer?.disconnect();
      onMotionOpenChange(false);
    };
  }, [mounted, open, onMotionOpenChange, sheetSelector]);

  if (!mounted) {
    return null;
  }

  return (
    <Sheet
      id={sheetDomId}
      open={open}
      onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}
      title={title}
      className={`drawer-menu-sheet drawer-menu-sheet--${sheetDomId} ${anchoredAboveTabBar ? 'drawer-menu-sheet--above-tab-bar' : ''} ${className}`.trim()}
      contentClassName={contentClassName}
    >
      <div className="drawer-menu-sheet__body">{children}</div>
      {footer && (
        <Flex direction="row" justifyContent="flex-end" gap="var(--g-spacing-2)" className="drawer-menu-sheet__footer">
          {footer}
        </Flex>
      )}
    </Sheet>
  );
};