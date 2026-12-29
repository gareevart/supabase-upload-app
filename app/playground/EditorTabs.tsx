import {useEffect, useRef, useState} from 'react';
import {ActionTooltip, Button, DropdownMenu, Icon, Tab, TabList} from '@gravity-ui/uikit';
import {ArrowLeft, ChevronDown, Xmark} from '@gravity-ui/icons';
import {leafName} from '@/lib/playground/workspace';
import type {MessageKey} from './messages';
import {FileBadge} from './WorkspaceTree';
import styles from './playground.module.css';

type Props = {
  paths: string[];
  active: string;
  disabled: boolean;
  msg: (key: MessageKey, params?: Record<string, string | number>) => string;
  onPick: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers: () => void;
  onCloseAll: () => void;
  onBack: () => void;
};

export default function EditorTabs({paths, active, disabled, msg, onPick, onClose, onCloseOthers, onCloseAll, onBack}: Props) {
  const list = useRef<HTMLDivElement>(null);
  const focusAfterClose = useRef(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  useEffect(() => {
    const tab = list.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (focusAfterClose.current) tab?.focus({preventScroll: true});
    focusAfterClose.current = false;
    tab?.parentElement?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
  }, [active, paths]);

  const labels = new Map<string, number>();
  for (const path of paths) labels.set(leafName(path), (labels.get(leafName(path)) ?? 0) + 1);
  const actions = msg('tabActions');
  return (
    <div className={styles.tabs}>
      <Button className={styles.tabBack} size="m" view="flat" aria-label={msg('mobileFiles')} onClick={onBack}>
        <Button.Icon><Icon data={ArrowLeft} size={16} /></Button.Icon>
      </Button>
      <TabList ref={list} className={styles.tabList} aria-label={msg('editorTabs')} contentOverflow="scroll" size="m">
        {paths.map(path => {
          const close = msg('closeTab', {name: path});
          const leaf = leafName(path);
          return (
            <div role="presentation" key={path} className={styles.fileTab}>
              <Tab value={path} disabled={disabled} aria-label={path} title={path}
                icon={<span aria-hidden="true"><FileBadge name={path} /></span>}
                onKeyDown={event => {
                  if (event.key !== 'Delete' || event.repeat || disabled) return;
                  event.preventDefault();
                  event.stopPropagation();
                  focusAfterClose.current = true;
                  onClose(path);
                }}
                onAuxClick={event => {
                  if (event.button !== 1 || disabled) return;
                  event.preventDefault();
                  onClose(path);
                }}>
                {labels.get(leaf) === 1 ? leaf : path}
              </Tab>
              <ActionTooltip title={close}>
                <Button size="m" view="flat" aria-label={close} disabled={disabled}
                  tabIndex={path === active ? 0 : -1}
                  onKeyDown={event => event.stopPropagation()}
                  onClick={event => {
                    focusAfterClose.current = event.detail === 0;
                    onClose(path);
                  }}>
                  <Button.Icon><Icon data={Xmark} size={14} /></Button.Icon>
                </Button>
              </ActionTooltip>
            </div>
          );
        })}
      </TabList>
      {paths.length > 1 && <DropdownMenu size="m" disabled={disabled} open={actionsOpen} onOpenToggle={setActionsOpen}
        renderSwitcher={props => (
          <ActionTooltip title={actions} disabled={actionsOpen}>
            <Button {...props} size="m" view="flat" aria-label={actions} aria-haspopup="menu" aria-expanded={actionsOpen} disabled={disabled}>
              <Button.Icon><Icon data={ChevronDown} size={16} /></Button.Icon>
            </Button>
          </ActionTooltip>
        )}
        menuProps={{className: styles.openFilesMenu}}
        items={[
          [{text: msg('closeOtherTabs'), action: onCloseOthers}, {text: msg('closeAllTabs'), action: onCloseAll}],
          paths.map(path => ({text: path, selected: path === active, action: () => onPick(path)})),
        ]} />}
    </div>
  );
}
