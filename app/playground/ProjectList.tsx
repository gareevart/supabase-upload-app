'use client';

import {useId, useRef, useState, type FormEvent} from 'react';
import Link from 'next/link';
import {
  ActionTooltip, Button, Dialog, DropdownMenu, Icon, PlaceholderContainer,
  SegmentedRadioGroup, Text, TextInput,
} from '@gravity-ui/uikit';
import {ArrowDownToLine, Copy, Ellipsis, Folder, Magnifier, Pencil, Plus, TrashBin} from '@gravity-ui/icons';
import {useI18n} from '@/app/contexts/I18nContext';
import {isProjectName, MAX_PROJECT_NAME, PROJECTS_PATH, type ProjectInfo} from '@/lib/playground/projects';
import {PageActionBar} from '@/shared/ui/PageActionBar';
import {translatePlayground, type MessageKey} from './messages';
import styles from './project-list.module.css';

type Props = {
  projects: ProjectInfo[];
  local: boolean;
  onCreate: (name: string) => Promise<void>;
  onRename: (project: ProjectInfo, name: string) => Promise<void>;
  onDuplicate: (project: ProjectInfo, name: string) => Promise<void>;
  onDelete: (project: ProjectInfo) => Promise<void>;
  onDownload: (project: ProjectInfo) => Promise<void>;
  onImport: (name: string, source: File | string) => Promise<void>;
};

type Operation = {kind: 'create' | 'import'} |
  {kind: 'rename' | 'duplicate' | 'delete'; project: ProjectInfo};

function useLabels() {
  const {t, language} = useI18n();
  const msg = (key: MessageKey, params?: Record<string, string | number>) => translatePlayground(t, key, params);
  return {msg, language};
}

export default function ProjectList(props: Props) {
  const {projects, local, onDownload} = props;
  const {msg, language} = useLabels();
  const [search, setSearch] = useState('');
  const [operation, setOperation] = useState<Operation>();
  const [downloading, setDownloading] = useState<string>();
  const [downloadError, setDownloadError] = useState('');
  const date = new Intl.DateTimeFormat(language, {dateStyle: 'medium', timeStyle: 'short'});
  const query = search.trim().toLowerCase();
  const matches = projects.filter(project => project.name.toLowerCase().includes(query));

  function open(action: Operation) {
    setDownloadError('');
    setOperation(action);
  }

  async function download(project: ProjectInfo) {
    if (downloading) return;
    setDownloadError('');
    setDownloading(project.id);
    try {
      await onDownload(project);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : msg('catalogError'));
    } finally {
      setDownloading(undefined);
    }
  }

  return (
    <div className={styles.page}>
      <PageActionBar ariaLabel={msg('actions')} maxItems={2}
        items={[{label: msg('projects'), href: '/projects'}, {label: msg('title')}]} />
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <Text as="h1" variant="header-2">{msg('catalogHeading')}</Text>
            {local && <Text as="p" color="secondary" variant="body-1">{msg('catalogLocal')}</Text>}
          </div>
          <div className={styles.actions}>
            <Button size="l" view="outlined" onClick={() => open({kind: 'import'})}>{msg('catalogImport')}</Button>
            <Button size="l" view="action" onClick={() => open({kind: 'create'})}>
              <Button.Icon><Icon data={Plus} size={16} /></Button.Icon>{msg('catalogCreate')}
            </Button>
          </div>
        </header>
        {projects.length > 0 && <TextInput type="search" size="l" placeholder={msg('catalogSearch')}
          hasClear startContent={<Icon className={styles.searchIcon} data={Magnifier} size={16} />} value={search} onUpdate={setSearch}
          controlProps={{'aria-label': msg('catalogSearch')}} />}
        {downloadError && <Text role="alert" color="danger">{downloadError}</Text>}
        {matches.length ? (
          <table className={styles.table} aria-label={msg('catalogHeading')}>
            <thead>
              <tr>
                <th scope="col">{msg('catalogName')}</th>
                <th scope="col">{msg('catalogType')}</th>
                <th scope="col">{msg('catalogUpdated')}</th>
                <th scope="col" aria-label={msg('moreOptions')} />
              </tr>
            </thead>
            <tbody>
              {matches.map(project => {
                const actions = msg('catalogMore', {name: project.name});
                return (
                  <tr key={project.id}>
                    <td className={styles.name}>
                      <Link href={PROJECTS_PATH + '/' + encodeURIComponent(project.id)} prefetch={false}>
                        <Icon data={Folder} size={18} />
                        <span>{project.name}</span>
                      </Link>
                    </td>
                    <td>{project.type === 'react' ? 'React' : project.type === 'html' ? 'HTML' : msg('catalogOther')}</td>
                    <td>{project.updatedAt && Number.isFinite(Date.parse(project.updatedAt))
                      ? <time dateTime={project.updatedAt}>{date.format(new Date(project.updatedAt))}</time>
                      : '—'}</td>
                    <td className={styles.menu}>
                      <DropdownMenu size="l" disabled={!!downloading} popupProps={{placement: 'bottom-end', disableTransition: true}}
                        renderSwitcher={switcher => (
                          <ActionTooltip title={actions}>
                            <Button {...switcher} size="l" view="flat" aria-label={actions} aria-haspopup="menu"
                              disabled={!!downloading} loading={downloading === project.id}>
                              <Button.Icon><Icon data={Ellipsis} size={18} /></Button.Icon>
                            </Button>
                          </ActionTooltip>
                        )}
                        items={[
                          [
                            {text: msg('catalogRename'), iconStart: <Icon data={Pencil} />, action: () => open({kind: 'rename', project})},
                            {text: msg('catalogDuplicate'), iconStart: <Icon data={Copy} />, action: () => open({kind: 'duplicate', project})},
                            {text: msg('catalogDownload'), iconStart: <Icon data={ArrowDownToLine} />, action: () => void download(project)},
                          ],
                          [{text: msg('delete'), iconStart: <Icon data={TrashBin} />, theme: 'danger', action: () => open({kind: 'delete', project})}],
                        ]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <PlaceholderContainer className={styles.empty} size="s" direction="column" align="center"
            image={<Icon data={projects.length ? Magnifier : Folder} size={28} />}
            title={msg(projects.length ? 'catalogNoMatches' : 'catalogEmpty')}
            actions={projects.length ? [{text: msg('catalogReset'), onClick: () => setSearch('')}] : []} />
        )}
      </div>
      {operation && <ProjectDialog {...props} operation={operation} close={saved => {
        if (saved) setSearch('');
        setOperation(undefined);
      }} />}
    </div>
  );
}

const captions = {
  create: ['catalogCreate', 'create'],
  import: ['catalogImportTitle', 'catalogImport'],
  rename: ['catalogRenameTitle', 'catalogRename'],
  duplicate: ['catalogDuplicateTitle', 'catalogDuplicate'],
  delete: ['catalogDeleteTitle', 'delete'],
} as const;

function ProjectDialog({operation, projects, close, onCreate, onDelete, onDuplicate, onImport, onRename}:
  Props & {operation: Operation; close: (saved: boolean) => void}) {
  const {msg} = useLabels();
  const [title, apply] = captions[operation.kind];
  const [name, setName] = useState(() => {
    if (operation.kind === 'rename') return operation.project.name;
    if (operation.kind === 'import') return undefined;
    if (operation.kind !== 'duplicate') return '';
    const base = msg('catalogCopy', {name: operation.project.name});
    const taken = new Set(projects.map(project => project.name.toLowerCase()));
    for (let i = 1; i <= projects.length + 1; i++) {
      const suffix = i === 1 ? '' : ' ' + i;
      const prefix = base.slice(0, MAX_PROJECT_NAME - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trim();
      if (!taken.has((prefix + suffix).toLowerCase())) return prefix + suffix;
    }
    return '';
  });
  const [github, setGithub] = useState(false);
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const urlId = useId();
  const suggestedName = github
    ? url.trim().match(/^https:\/\/github\.com\/[^/]+\/([^/?#]+)/i)?.[1].replace(/\.git$/i, '')
    : file?.name.replace(/\.zip$/i, '');
  const value = (name ?? suggestedName ?? '').trim();
  const source = github ? url.trim() : file;
  const nameError = !value ? undefined : !isProjectName(value) ? msg('catalogInvalid', {max: MAX_PROJECT_NAME}) :
    projects.some(project => (operation.kind !== 'rename' || project.id !== operation.project.id) &&
      project.name.normalize('NFC').toLowerCase() === value.normalize('NFC').toLowerCase()) ? msg('catalogUsed') : undefined;
  const ready = operation.kind === 'delete' || Boolean(value && !nameError &&
    (operation.kind !== 'rename' || value !== operation.project.name) &&
    (operation.kind !== 'import' || source));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setFailure('');
    try {
      switch (operation.kind) {
        case 'create': await onCreate(value); break;
        case 'duplicate': await onDuplicate(operation.project, value); break;
        case 'rename': await onRename(operation.project, value); break;
        case 'delete': await onDelete(operation.project); break;
        case 'import': if (source) await onImport(value, source); break;
      }
      close(true);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : msg('catalogError'));
      setBusy(false);
    }
  }

  const cancel = () => { if (!busy) close(false); };
  return (
    <Dialog open size="s" disableHeightTransition onClose={cancel} aria-label={msg(title)} className={styles.dialog}
      initialFocus={operation.kind === 'delete' ? 'cancel' : operation.kind === 'import' ? undefined : nameInput}>
      <form onSubmit={submit} noValidate>
        <Dialog.Header caption={msg(title)} />
        <Dialog.Body>
          <div className={styles.fields}>
            {operation.kind === 'import' && <>
              <SegmentedRadioGroup size="l" width="max" aria-label={msg('catalogSource')} disabled={busy}
                value={github ? 'github' : 'zip'} onUpdate={mode => {setGithub(mode === 'github'); setFailure('');}}
                options={[{value: 'zip', content: msg('catalogZip')}, {value: 'github', content: 'GitHub'}]} />
              {github ? (
                <div className={styles.field}>
                  <label htmlFor={urlId}>{msg('catalogRepository')}</label>
                  <TextInput size="l" type="url" id={urlId} placeholder="https://github.com/owner/repo"
                    disabled={busy} value={url} onUpdate={next => {setUrl(next); setFailure('');}} />
                </div>
              ) : (
                <div className={styles.field}>
                  <input hidden type="file" ref={fileInput} accept=".zip,application/zip" aria-label={msg('catalogZip')}
                    onChange={event => {setFile(event.target.files?.[0]); setFailure('');}} />
                  <Button size="l" disabled={busy} onClick={() => fileInput.current?.click()}>{msg('catalogChoose')}</Button>
                  {file && <Text>{file.name}</Text>}
                </div>
              )}
              <Text color="secondary">{msg('catalogLimit')} {msg('catalogSkipped')}</Text>
            </>}
            {operation.kind === 'delete' ? msg('catalogDeleteMessage', {name: operation.project.name}) : (
              <div className={styles.field}>
                <label htmlFor={nameId}>{msg('catalogField')}</label>
                <TextInput size="l" controlRef={nameInput} id={nameId} autoComplete="off" disabled={busy}
                  value={name ?? suggestedName ?? ''}
                  onUpdate={next => {setName(next); setFailure('');}}
                  validationState={nameError ? 'invalid' : undefined} errorMessage={nameError} />
              </div>
            )}
            {failure && <Text color="danger" role="alert">{failure}</Text>}
          </div>
        </Dialog.Body>
        <Dialog.Footer textButtonApply={msg(apply)} textButtonCancel={msg('cancel')} loading={busy}
          propsButtonApply={{disabled: !ready || busy}} propsButtonCancel={{type: 'button'}}
          preset={operation.kind === 'delete' ? 'danger' : 'default'} onClickButtonCancel={cancel} />
      </form>
    </Dialog>
  );
}
