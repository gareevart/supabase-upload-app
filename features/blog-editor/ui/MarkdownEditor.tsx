'use client';

import React, { useEffect, useMemo, useRef, type RefObject } from 'react';
import {
  useMarkdownEditor,
  MarkdownEditorView,
} from '@gravity-ui/markdown-editor';
import { full, ToolbarName, type ToolbarOrders } from '@gravity-ui/markdown-editor/toolbars';
import { useToaster } from '@gravity-ui/uikit';
import '@gravity-ui/markdown-editor/styles/styles.css';
import { uploadImage } from '@/shared/lib/blog/uploadImage';
import { useI18n } from '@/app/contexts/I18nContext';
import { createLinkOgExtension } from '@/features/blog-editor/model/linkOgExtension';
import { useEditorToolbarInActionBar } from '@/features/blog-editor/model/useEditorToolbarInActionBar';
import './MarkdownEditor.css';

interface MarkdownEditorProps {
  content: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Host for the formatting toolbar when it is pinned under the page Action Bar. */
  toolbarActionBarHostRef?: RefObject<HTMLDivElement | null>;
  onFormattingToolbarPinnedChange?: (pinned: boolean) => void;
  toolbarPinOffsetTop?: number;
}

// Keep media controls visible when the toolbar collapses on narrow screens.
function mediaFirst(groups: ToolbarOrders): ToolbarOrders {
  return [...groups.slice(-1), ...groups.slice(0, -1)];
}

const toolbarsPreset = {
  ...full,
  orders: {
    ...full.orders,
    [ToolbarName.wysiwygMain]: mediaFirst(full.orders[ToolbarName.wysiwygMain]),
    [ToolbarName.markupMain]: mediaFirst(full.orders[ToolbarName.markupMain]),
  },
};

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  content,
  onChange,
  placeholder,
  toolbarActionBarHostRef,
  onFormattingToolbarPinnedChange,
  toolbarPinOffsetTop,
}) => {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const { add: addToast } = useToaster();
  const { t } = useI18n();
  const linkOgLabel = useRef(t('linkOg.linkSetting'));
  linkOgLabel.current = t('linkOg.linkSetting');
  const linkOgExtension = useMemo(() => createLinkOgExtension(linkOgLabel), []);

  const editor = useMarkdownEditor({
    initial: { markup: content },
    md: { html: true, breaks: true, linkify: true },
    wysiwygConfig: {
      extensions: linkOgExtension,
    },
    handlers: {
      uploadFile: async (file) => {
        try {
          const url = await uploadImage(file);
          return { url };
        } catch (err) {
          addToast({
            theme: 'danger',
            name: 'image-upload-error',
            title: t('blogEditor.uploadErrorTitle'),
            content: err instanceof Error ? err.message : t('blogEditor.uploadErrorText'),
            autoHiding: 5000,
          });
          throw err;
        }
      },
    },
    markupConfig: {
      placeholder: placeholder ?? undefined,
    },
  });

  useEffect(() => {
    const handler = () => {
      onChangeRef.current(editor.getValue());
    };
    editor.on('change', handler);
    return () => {
      editor.off('change', handler);
    };
  }, [editor]);

  const containerRef = useRef<HTMLDivElement>(null);
  const toolbarInActionBar = Boolean(toolbarActionBarHostRef);

  useEditorToolbarInActionBar(
    editor,
    containerRef,
    toolbarActionBarHostRef ?? { current: null },
    toolbarInActionBar,
    {
      pinOffsetTop: toolbarPinOffsetTop,
      onPinnedChange: onFormattingToolbarPinnedChange,
    },
  );

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      const toolbarControl = target.closest(
        '.g-md-toolbar button, .g-md-editor-sticky button, .g-md-toolbar [role="button"], .g-md-editor-sticky [role="button"]',
      );

      if (toolbarControl) {
        event.preventDefault();
        return;
      }

      if (target.closest('button, a, input, select, [role="button"]')) {
        return;
      }

      const editorPane = target.closest(
        '.g-md-wysiwyg-editor__editor, .g-md-markup-editor__editor',
      );
      if (!editorPane) return;

      requestAnimationFrame(() => {
        if (!editor.hasFocus()) {
          editor.focus();
        }
      });
    };

    root.addEventListener('mousedown', handleMouseDown);
    return () => root.removeEventListener('mousedown', handleMouseDown);
  }, [editor]);

  return (
    <div
      className={[
        'markdown-editor',
        toolbarInActionBar ? 'markdown-editor_toolbar-in-action-bar' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      ref={containerRef}
    >
      <MarkdownEditorView
        editor={editor}
        stickyToolbar={!toolbarInActionBar}
        toolbarsPreset={toolbarsPreset}
      />
    </div>
  );
};
