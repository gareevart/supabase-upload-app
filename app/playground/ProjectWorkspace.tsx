'use client';

import {useEffect, useState, type ComponentProps} from 'react';
import dynamic from 'next/dynamic';
import {useRouter} from 'next/navigation';
import {Alert, Button, Spin} from '@gravity-ui/uikit';
import {useI18n} from '@/app/contexts/I18nContext';
import {PROJECTS_PATH, type ProjectInfo} from '@/lib/playground/projects';
import {addProject, changeProject, loadCatalog, readWorkspace, type Catalog} from './project-catalog';
import ProjectList from './ProjectList';
import {translatePlayground, type MessageKey} from './messages';
import type Playground from './Playground';

const Editor = dynamic(() => import('./Playground'), {ssr: false, loading: () => <Spin />});
type Props = {id?: string; editor?: ComponentProps<typeof Playground>};
const transfer = () => import('./project-transfer');
const known = ['catalogChanged', 'catalogUsed', 'catalogStorageFull', 'invalidArchive', 'projectTooLarge', 'githubUnavailable', 'unsupportedFiles'];

export function ProjectError({missing = false}: {missing?: boolean}) {
  const {t} = useI18n();
  const msg = (key: MessageKey) => translatePlayground(t, key);
  return <div style={{padding: 24}}>
    <Alert theme="warning" title={msg(missing ? 'catalogMissing' : 'catalogLoadError')}
      actions={<Button size="l" view="outlined" href={PROJECTS_PATH}>{msg('catalogHeading')}</Button>} />
  </div>;
}

export default function ProjectWorkspace({id, editor}: Props) {
  const {t} = useI18n();
  const msg = (key: MessageKey) => translatePlayground(t, key);
  const router = useRouter();
  const [data, setData] = useState<Catalog>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void loadCatalog(controller.signal).then(value => {
        if (!controller.signal.aborted) { setData(value); setFailed(false); }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    };
    refresh();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    window.addEventListener('pageshow', restore);
    return () => { controller.abort(); window.removeEventListener('pageshow', restore); };
  }, [id]);

  if (failed) return <ProjectError />;
  if (!data) return <div style={{padding: 24, textAlign: 'center'}}><Spin /></div>;
  const {owner} = data;
  const projects = data.projects.map(item => ({...item, name: item.name || msg('firstProject')}))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  if (id) {
    const current = projects.find(item => item.id === id);
    if (!current) return <ProjectError missing />;
    return <Editor {...editor} key={(owner ?? 'local') + ':' + id} projectId={id}
      catalog={{owner, current, projects}} accountPersistence={!!owner} />;
  }

  async function perform(operation: () => Promise<void>) {
    try { await operation(); }
    catch (issue) {
      const code = issue instanceof Error ? issue.message : '';
      if (code === 'catalogChanged' || code === 'catalogUsed') {
        await loadCatalog().then(setData).catch(() => {});
      }
      throw new Error(msg(known.includes(code) ? code as MessageKey : 'catalogError'));
    }
  }
  async function openNew(name: string, source: Parameters<typeof addProject>[2]) {
    const created = await addProject(owner, name, source);
    router.push(PROJECTS_PATH + '/' + created);
  }
  function change(project: ProjectInfo, name?: string) {
    return perform(async () => {
      await changeProject(owner, project, name);
      setData(await loadCatalog());
    });
  }
  return <ProjectList projects={projects} local={!owner}
    onCreate={name => perform(() => openNew(name, {entry: '', folders: [], files: []}))}
    onRename={change} onDelete={project => change(project)}
    onDuplicate={(project, name) => perform(() => openNew(name, project))}
    onDownload={project => perform(async () => {
      const workspace = await readWorkspace(owner, project);
      await (await transfer()).downloadWorkspace(project.name, workspace);
    })}
    onImport={(name, source) => perform(async () => openNew(name, await (await transfer()).importWorkspace(source)))} />;
}
