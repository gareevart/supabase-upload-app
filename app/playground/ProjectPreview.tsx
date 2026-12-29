import {useMemo} from 'react';
import {ActionTooltip, Alert, Button, Icon, Spin, Text} from '@gravity-ui/uikit';
import {ArrowLeft, ChevronsCollapseUpRight, ChevronsExpandUpRight, Xmark} from '@gravity-ui/icons';
import {workspaceChanges} from '@/lib/playground/linux-workspace-sync';
import type {Workspace} from '@/lib/playground/workspace';
import {buildSnapshot} from '@/lib/workspace-runtime/run-project';
import type {MessageKey} from './messages';
import type {useProjectPreview} from './useProjectPreview';
import styles from './playground.module.css';

type Props = {
  build: NonNullable<ReturnType<typeof useProjectPreview>['build']>;
  workspace: Workspace;
  msg: (key: MessageKey) => string;
  expanded: boolean;
  toggle: () => void;
  edit: () => void;
  close: () => void;
};

export default function ProjectPreview({build, workspace, msg, expanded, toggle, edit, close}: Props) {
  const {root, error, loading, result} = build;
  const changed = useMemo(() => result && workspaceChanges(
    result.source, buildSnapshot(workspace, root),
  ).length > 0, [result, root, workspace]);
  const toggleLabel = msg(expanded ? 'projectCollapse' : 'projectExpand');
  return (
    <section className={styles.projectPreview} aria-label={msg('preview')} aria-busy={loading}>
      <div className={styles.projectPreviewBar}>
        <ActionTooltip title={msg('projectBackToEditor')}>
          <Button className={styles.projectBack} view="flat" size="m" aria-label={msg('projectBackToEditor')} onClick={edit}>
            <Button.Icon><Icon data={ArrowLeft} size={16} /></Button.Icon>
          </Button>
        </ActionTooltip>
        <Text variant="subheader-1" className={styles.projectTitle} ellipsis title={root || msg('preview')}>
          {root || msg('preview')}
        </Text>
        {changed && !loading && !error &&
          <Text variant="caption-2" color="secondary" role="status">{msg('projectChanges')}</Text>}
        <ActionTooltip title={toggleLabel}>
          <Button className={styles.projectExpand} view="flat" size="m" aria-label={toggleLabel} onClick={toggle}>
            <Button.Icon><Icon data={expanded ? ChevronsCollapseUpRight : ChevronsExpandUpRight} size={16} /></Button.Icon>
          </Button>
        </ActionTooltip>
        <ActionTooltip title={msg('projectClose')}>
          <Button view="flat" size="m" aria-label={msg('projectClose')} onClick={close}>
            <Button.Icon><Icon data={Xmark} size={16} /></Button.Icon>
          </Button>
        </ActionTooltip>
      </div>
      {loading && <div className={styles.projectProgress} role="status">
        <Spin size="xs" />
        <Text variant="body-1">{msg('spritePreviewLoading')}</Text>
      </div>}
      {error && <div className={styles.projectError} role="alert">
        <Alert theme="danger" message={msg(error)} />
        {result && <Text variant="caption-2" color="secondary">{msg('projectLastBuild')}</Text>}
      </div>}
      {result && <iframe key={result.revision} className={styles.preview} sandbox="allow-scripts"
        title={msg('preview')} referrerPolicy="no-referrer" srcDoc={result.html} />}
    </section>
  );
}
