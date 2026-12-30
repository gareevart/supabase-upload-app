import {useEffect, useState} from 'react';
import { Breadcrumbs, Button, Icon } from '@gravity-ui/uikit';
import { DropdownMenu } from '@gravity-ui/uikit/legacy';
import {ChevronDown} from '@gravity-ui/icons';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {PROJECTS_PATH, type ProjectInfo} from '@/lib/playground/projects';
import {useI18n} from '@/app/contexts/I18nContext';
import {translatePlayground, type MessageKey} from './messages';
import styles from './playground.module.css';

export type ProjectNavigationProps = {owner: string | null; current: ProjectInfo; projects: ProjectInfo[]};

export default function ProjectNavigation({current, projects, locked}: ProjectNavigationProps & {locked: boolean}) {
  const {t} = useI18n();
  const router = useRouter();
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 480px)');
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const msg = (key: MessageKey) => translatePlayground(t, key);
  const switcher = (
      <DropdownMenu size="m" disabled={locked} menuProps={{className: styles.openFilesMenu}}
        renderSwitcher={props => <Button {...props} size="m" view="flat" disabled={locked}
          className={styles.projectSwitcher} aria-label={msg('switchProject')} title={current.name}>
          {current.name}<Button.Icon side="end"><Icon data={ChevronDown} size={14} /></Button.Icon>
        </Button>}
        items={[projects.map(item => ({
          text: item.name, selected: item.id === current.id,
          action: () => { if (item.id !== current.id) router.push(PROJECTS_PATH + '/' + item.id); },
        })), [{text: msg('catalogHeading'), action: () => router.push(PROJECTS_PATH)}]]} />
  );
  if (compact) return <div className={styles.compactNavigation}>
    <Link href={PROJECTS_PATH} prefetch={false}>{msg('title')}</Link>
    <span aria-hidden="true">/</span>
    {switcher}
  </div>;
  return <Breadcrumbs maxItems={3} className="page-action-bar__breadcrumbs">
    <Breadcrumbs.Item href="/projects">{msg('projects')}</Breadcrumbs.Item>
    <Breadcrumbs.Item href={PROJECTS_PATH}>{msg('title')}</Breadcrumbs.Item>
    <Breadcrumbs.Item>{switcher}</Breadcrumbs.Item>
  </Breadcrumbs>;
}
