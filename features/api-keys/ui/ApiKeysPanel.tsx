'use client';

import {
  Alert,
  Button,
  Dialog,
  HelpMark,
  Icon,
  Label,
  Skeleton,
  SegmentedRadioGroup,
  Text,
  TextInput,
} from '@gravity-ui/uikit';
import { DropdownMenu, Table, type TableColumnConfig, type TableDataItem } from '@gravity-ui/uikit/legacy';
import {
  BookOpen,
  CirclePlay,
  CircleStop,
  Copy,
  Ellipsis,
  Eye,
  EyeSlash,
  Key,
  Plus,
  TrashBin,
} from '@gravity-ui/icons';
import { useRef, useState } from 'react';
import { useI18n } from '@/app/contexts/I18nContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { DrawerMenu } from '@/shared/ui/DrawerMenu';
import type { ApiKey, NewApiKey } from '../model/types';
import { useApiKeys, useApiKeysFormatters } from '../model/useApiKeys';
import { useOpenAiCredential, type OpenAiCredential, type OpenAiKeyResult } from '../model/useOpenAiCredential';
import '@/features/appearance/ui/AppearancePanel.css';
import './ApiKeysPanel.css';

const DOCS_URL = 'https://github.com/gareevart/supabase-upload-app/blob/main/docs/API_KEYS.md';

interface TableApiKey extends TableDataItem {
  id: string;
  type: 'access' | 'openai';
  name: string;
  key_prefix: string;
  status: string;
  created_at: string;
  last_used_at: string;
  actions: string;
}

export type ApiKeysPanelProps = {
  apiKeys: ApiKey[];
  loading?: boolean;
  creating?: boolean;
  showCreateModal?: boolean;
  onShowCreateModalChange?: (open: boolean) => void;
  newKeyName?: string;
  onNewKeyNameChange?: (value: string) => void;
  onCreateKey?: () => void;
  openAiCredential?: OpenAiCredential | null;
  onImportOpenAiKey?: (key: string) => Promise<OpenAiKeyResult>;
  onRemoveOpenAiKey?: () => Promise<boolean>;
  removingOpenAiKey?: boolean;
  showNewKey?: boolean;
  onCloseNewKey?: () => void;
  newKeyData?: NewApiKey | null;
  showNewKeyValue?: boolean;
  onToggleShowNewKeyValue?: () => void;
  onCopyKey?: (text: string) => void;
  onToggleStatus?: (keyId: string, keyName: string, isActive: boolean) => void;
  onDelete?: (keyId: string, keyName: string) => void;
  formatRelativeTime?: (dateString: string) => string;
  fullWidth?: boolean;
  className?: string;
};

export function ApiKeysPanel({
  apiKeys,
  loading = false,
  creating = false,
  showCreateModal = false,
  onShowCreateModalChange,
  newKeyName = '',
  onNewKeyNameChange,
  onCreateKey,
  openAiCredential,
  onImportOpenAiKey,
  onRemoveOpenAiKey,
  removingOpenAiKey,
  showNewKey = false,
  onCloseNewKey,
  newKeyData = null,
  showNewKeyValue = false,
  onToggleShowNewKeyValue,
  onCopyKey,
  onToggleStatus,
  onDelete,
  formatRelativeTime,
  fullWidth = false,
  className,
}: ApiKeysPanelProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [mode, setMode] = useState('create');
  const [openAiKey, setOpenAiKey] = useState('');
  const [importing, setImporting] = useState(false);
  const importInFlight = useRef(false);
  const [importError, setImportError] = useState<'invalid' | 'rejected' | 'unavailable' | null>(null);
  const [removeError, setRemoveError] = useState(false);
  const importingMode = mode === 'openai';
  const submitting = creating || importing;

  function closeAdd() {
    if (submitting) return;
    setMode('create');
    setOpenAiKey('');
    setImportError(null);
    onShowCreateModalChange?.(false);
  }

  function openAdd() {
    setMode('create');
    setOpenAiKey('');
    setImportError(null);
    onShowCreateModalChange?.(true);
  }

  async function submitImport() {
    if (!onImportOpenAiKey || importInFlight.current || !openAiKey.trim()) return;
    importInFlight.current = true;
    setImporting(true);
    setImportError(null);
    try {
      const result = await onImportOpenAiKey(openAiKey);
      if (result === 'saved' || result === 'unverified') {
        setOpenAiKey('');
        setMode('create');
        onShowCreateModalChange?.(false);
      } else {
        setImportError(result);
      }
    } catch {
      setImportError('unavailable');
    } finally {
      importInFlight.current = false;
      setImporting(false);
    }
  }

  const apply = importingMode ? () => void submitImport() : onCreateKey;
  const applyLabel = t(importingMode ? 'apiKeysPanel.openai.save' : 'apiKeysPanel.createKey');
  const applyDisabled = submitting || (importingMode && !openAiKey.trim());

  async function removeOpenAiKey() {
    if (!onRemoveOpenAiKey || removingOpenAiKey || !window.confirm(t('apiKeysPanel.openai.removeConfirm'))) return;
    setRemoveError(false);
    try { setRemoveError(!(await onRemoveOpenAiKey())); }
    catch { setRemoveError(true); }
  }

  const { formatRelativeTime: defaultFormatRelativeTime } = useApiKeysFormatters();
  const formatTime = formatRelativeTime ?? defaultFormatRelativeTime;

  const panelClassName = [
    'appearance-panel',
    'api-keys-panel',
    fullWidth ? 'appearance-panel--full-width api-keys-panel--full-width' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const tableData: TableApiKey[] = apiKeys.map((apiKey) => ({
    id: apiKey.id,
    type: 'access',
    name: apiKey.name,
    key_prefix: apiKey.key_prefix,
    status: apiKey.is_active
      ? t('apiKeysPanel.status.active')
      : t('apiKeysPanel.status.inactive'),
    created_at: formatTime(apiKey.created_at),
    last_used_at: apiKey.last_used_at
      ? formatTime(apiKey.last_used_at)
      : t('apiKeysPanel.date.never'),
    actions: apiKey.id,
  }));
  if (openAiCredential) {
    tableData.push({
      id: 'openai',
      type: 'openai',
      name: 'OpenAI',
      key_prefix: `•••• ${openAiCredential.suffix}`,
      status: t(openAiCredential.verified ? 'apiKeysPanel.status.verified' : 'apiKeysPanel.status.unverified'),
      created_at: '—',
      last_used_at: '—',
      actions: 'openai',
    });
  }

  const columns: TableColumnConfig<TableApiKey>[] = [
    {
      id: 'name',
      name: t('apiKeysPanel.column.name'),
      width: 150,
      template: (item) => <Text variant="body-1">{item.name}</Text>,
    },
    {
      id: 'type',
      name: t('apiKeysPanel.column.type'),
      width: 120,
      template: (item) => <Text variant="body-1">{item.type === 'openai' ? 'OpenAI' : t('apiKeysPanel.type.access')}</Text>,
    },
    {
      id: 'key_prefix',
      name: t('apiKeysPanel.column.key'),
      width: 180,
      template: (item) => (
        <Text variant="body-1" className="api-keys-panel__key-prefix">
          {item.key_prefix}{item.type === 'access' ? '...' : ''}
        </Text>
      ),
    },
    {
      id: 'status',
      name: t('apiKeysPanel.column.status'),
      width: 100,
      template: (item) => (
        <span className="api-keys-panel__status">
          <Label
            theme={item.type === 'openai'
              ? (openAiCredential?.verified ? 'success' : 'warning')
              : (item.status === t('apiKeysPanel.status.active') ? 'success' : 'normal')}
            size="s"
          >
            {item.status}
          </Label>
          {item.type === 'openai' && <HelpMark>
            <Text variant="body-1">{t('apiKeysPanel.openai.active')} {t(openAiCredential?.verified ? 'apiKeysPanel.openai.verified' : 'apiKeysPanel.openai.unverified')}</Text>
          </HelpMark>}
        </span>
      ),
    },
    {
      id: 'created_at',
      name: t('apiKeysPanel.column.created'),
      width: 100,
      template: (item) => (
        <Text variant="body-1" color="secondary">
          {item.created_at}
        </Text>
      ),
    },
    {
      id: 'last_used_at',
      name: t('apiKeysPanel.column.lastUsed'),
      width: 180,
      template: (item) => (
        <Text variant="body-1" color="secondary">
          {item.last_used_at}
        </Text>
      ),
    },
    {
      id: 'actions',
      name: '',
      width: 50,
      sticky: 'end',
      template: (item) => {
        if (item.type === 'openai') {
          if (!onRemoveOpenAiKey) return null;
          return <DropdownMenu
            items={[{action: () => void removeOpenAiKey(), text: t('apiKeysPanel.action.delete'), iconStart: <Icon data={TrashBin} size={16} />, theme: 'danger'}]}
            switcher={<Button view="flat" size="s" loading={removingOpenAiKey} aria-label={t('apiKeysPanel.openai.actions')}><Icon data={Ellipsis} size={16} /></Button>}
          />;
        }
        const apiKey = apiKeys.find((key) => key.id === item.actions);
        if (!apiKey || !onToggleStatus || !onDelete) {
          return null;
        }

        const menuItems = [
          {
            action: () => onToggleStatus(apiKey.id, apiKey.name, apiKey.is_active),
            text: apiKey.is_active
              ? t('apiKeysPanel.action.deactivate')
              : t('apiKeysPanel.action.activate'),
            iconStart: <Icon data={apiKey.is_active ? CircleStop : CirclePlay} size={16} />,
            theme: 'normal' as const,
          },
          {
            action: () => onDelete(apiKey.id, apiKey.name),
            text: t('apiKeysPanel.action.delete'),
            iconStart: <Icon data={TrashBin} size={16} />,
            theme: 'danger' as const,
          },
        ];

        return (
          <DropdownMenu
            items={menuItems}
            switcher={
              <Button view="flat" size="s">
                <Icon data={Ellipsis} size={16} />
              </Button>
            }
          />
        );
      },
    },
  ];

  const createKeyContent = (
    <div className="api-keys-panel__modal-stack">
      {onImportOpenAiKey && <SegmentedRadioGroup
        size="m"
        width="max"
        aria-label={t('apiKeysPanel.addKey')}
        value={mode}
        onUpdate={(value) => {setMode(value); setOpenAiKey(''); setImportError(null);}}
        disabled={submitting}
        options={[
          {value: 'create', content: t('apiKeysPanel.openai.createMode')},
          {value: 'openai', content: t('apiKeysPanel.openai.importMode')},
        ]}
      />}
      {importingMode ? <>
        <div className="api-keys-panel__modal-field">
          <Text variant="subheader-1">{t('apiKeysPanel.openai.keyLabel')}</Text>
          <TextInput type="password" size="l" value={openAiKey} placeholder="sk-…"
            onUpdate={(value) => {setOpenAiKey(value); setImportError(null);}}
            disabled={importing} autoComplete="off"
            controlProps={{'aria-label': t('apiKeysPanel.openai.keyLabel'), spellCheck: false, maxLength: 520}} />
        </div>
        <Alert theme="info" message={t('apiKeysPanel.openai.hint')} />
        {importError && <Alert theme="danger" message={t(`apiKeysPanel.openai.${importError}`)} />}
      </> : <>
      <div className="api-keys-panel__modal-field">

        <Text variant="subheader-1">{t('apiKeysPanel.createModal.keyName')}</Text>
        <TextInput
          size="l"
          placeholder={t('apiKeysPanel.createModal.placeholder')}
          value={newKeyName}
          onUpdate={onNewKeyNameChange}
          autoFocus
        />
      </div>

      <div className="api-keys-panel__modal-alert">
        <Alert
          theme="info"
          title={t('apiKeysPanel.createModal.alertTitle')}
          message={t('apiKeysPanel.createModal.alertMessage')}
        />
      </div>
      </>}
    </div>
  );

  const createKeyFooter = (
    <div className="api-keys-panel__modal-footer">
      <Button
        view="outlined"
        size="l"
        onClick={closeAdd}
        disabled={submitting}
      >
        {t('apiKeysPanel.createModal.cancel')}
      </Button>
      <Button
        view="action"
        size="l"
        onClick={apply}
        loading={submitting}
        disabled={applyDisabled}
      >
        {applyLabel}
      </Button>
    </div>
  );

  const newKeyContent = newKeyData ? (
    <div className="api-keys-panel__modal-stack">
      <div className="api-keys-panel__modal-field">
        <Text variant="subheader-1">{t('apiKeysPanel.newKeyModal.nameLabel')}</Text>
        <Text variant="body-1">{newKeyData.name}</Text>
      </div>

      <div className="api-keys-panel__modal-field">
        <Text variant="subheader-1">{t('apiKeysPanel.newKeyModal.keyLabel')}</Text>
        <Text variant="body-1" color="secondary">
          {t('apiKeysPanel.newKeyModal.keyHint')}
        </Text>
        <div className="api-keys-panel__key-display">
          <Text variant="body-2" className="api-keys-panel__key-value">
            {showNewKeyValue ? newKeyData.key : t('apiKeysPanel.newKeyModal.hiddenKey')}
          </Text>
          <Button view="flat" size="s" onClick={onToggleShowNewKeyValue}>
            <Icon data={showNewKeyValue ? EyeSlash : Eye} size={16} />
          </Button>
          <Button
            view="action"
            size="l"
            onClick={() => newKeyData.key && onCopyKey?.(newKeyData.key)}
          >
            <Icon data={Copy} size={16} />
            {t('apiKeysPanel.newKeyModal.copy')}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  const newKeyFooter = (
    <Button view="outlined" size="l" onClick={onCloseNewKey}>
      {t('apiKeysPanel.newKeyModal.close')}
    </Button>
  );

  if (loading) {
    return (
      <section className={panelClassName} aria-label={t('apiKeysPanel.title')}>
        <div className="api-keys-panel__title-group">
          <Text variant="subheader-3">{t('apiKeysPanel.title')}</Text>
          <Text variant="body-1" color="secondary">
            {t('apiKeysPanel.description')}
          </Text>
        </div>
        <div className="api-keys-panel__content">
          <div className="api-keys-panel__skeleton-stack">
            <Skeleton className="api-keys-panel__skeleton-row" />
            <Skeleton className="api-keys-panel__skeleton-row" />
          </div>
          <Skeleton className="api-keys-panel__skeleton-button" />
        </div>
      </section>
    );
  }

  return (
    <>
      <section className={panelClassName} aria-label={t('apiKeysPanel.title')}>
        <div className="api-keys-panel__header">
          <div className="api-keys-panel__title-group">
            <div className="api-keys-panel__title-row">
              <Text variant="subheader-3">{t('apiKeysPanel.title')}</Text>
              <HelpMark>
                <Text variant="body-1" color="secondary">
                  {t('apiKeysPanel.help')}
                </Text>
              </HelpMark>
            </div>
            <Text variant="body-1" color="secondary">
              {t('apiKeysPanel.description')}
            </Text>
          </div>
          <Button
            view="outlined"
            size="m"
            onClick={() => window.open(DOCS_URL, '_blank')}
          >
            <Icon data={BookOpen} size={16} />
            {t('apiKeysPanel.docs')}
          </Button>
        </div>

        <div className="api-keys-panel__content">
          {apiKeys.length === 0 && !openAiCredential ? (
            <div className="api-keys-panel__empty">
              <Text variant="subheader-1" color="secondary">
                <Icon data={Key} size={44} className="api-keys-panel__empty-icon" />
                {t('apiKeysPanel.empty')}
              </Text>
              <Button
                view="action"
                size="l"
                onClick={openAdd}
              >
                <Icon data={Plus} size={16} />
                {t('apiKeysPanel.addKey')}
              </Button>
            </div>
          ) : (
            <>
              <div className="api-keys-panel__table-container"><Table
                data={tableData}
                columns={columns}
                verticalAlign="middle"
                edgePadding={false}
                className="api-keys-panel__table"
              /></div>
              {removeError && <Text color="danger" role="alert">{t('apiKeysPanel.openai.removeFailed')}</Text>}
              <Button
                view="normal"
                size="l"
                onClick={openAdd}
                className="api-keys-panel__create-button"
              >
                <Icon data={Plus} size={16} />
                {t('apiKeysPanel.addKey')}
              </Button>
            </>
          )}
        </div>
      </section>

      {isMobile ? (
        <DrawerMenu
          open={showCreateModal}
          onClose={closeAdd}
          title={t('apiKeysPanel.addKey')}
          footer={createKeyFooter}
        >
          {createKeyContent}
        </DrawerMenu>
      ) : (
        <Dialog
          open={showCreateModal}
          onOpenChange={(nextOpen) => { if (!nextOpen) closeAdd(); }}
          aria-labelledby="create-api-key-dialog-title"
        >
          <Dialog.Header
            caption={t('apiKeysPanel.addKey')}
            id="create-api-key-dialog-title"
          />
          <Dialog.Body>
            <form id="create-api-key-form" onSubmit={(event) => {
              event.preventDefault();
              if (!applyDisabled) apply?.();
            }}>
              {createKeyContent}
            </form>
          </Dialog.Body>
          <Dialog.Footer
            textButtonApply={applyLabel}
            textButtonCancel={t('apiKeysPanel.createModal.cancel')}
            onClickButtonCancel={closeAdd}
            propsButtonApply={{ form: "create-api-key-form", loading: submitting, disabled: applyDisabled }}
            propsButtonCancel={{ disabled: submitting }}
          />
        </Dialog>
      )}

      {isMobile ? (
        <DrawerMenu
          open={showNewKey}
          onClose={() => onCloseNewKey?.()}
          title={t('apiKeysPanel.newKeyModal.title')}
          footer={newKeyFooter}
        >
          {newKeyContent}
        </DrawerMenu>
      ) : (
        <Dialog
          maxWidth="m" fullWidth
          open={showNewKey}
          onOpenChange={(nextOpen) => { if (!nextOpen) onCloseNewKey?.(); }}
          aria-labelledby="new-api-key-dialog-title"
        >
          <Dialog.Header
            caption={t('apiKeysPanel.newKeyModal.title')}
            id="new-api-key-dialog-title"
          />
          <Dialog.Body>{newKeyContent}</Dialog.Body>
          <Dialog.Footer
            textButtonCancel={t('apiKeysPanel.newKeyModal.close')}
            onClickButtonCancel={onCloseNewKey}
          />
        </Dialog>
      )}
    </>
  );
}

export function ApiKeysPanelConnected({
  fullWidth,
  className,
}: Pick<ApiKeysPanelProps, 'fullWidth' | 'className'>) {
  const apiKeysState = useApiKeys();
  const openAi = useOpenAiCredential();

  return (
    <ApiKeysPanel
      apiKeys={apiKeysState.apiKeys}
      loading={apiKeysState.loading}
      creating={apiKeysState.creating}
      showCreateModal={apiKeysState.showCreateModal}
      onShowCreateModalChange={apiKeysState.setShowCreateModal}
      newKeyName={apiKeysState.newKeyName}
      onNewKeyNameChange={apiKeysState.setNewKeyName}
      onCreateKey={apiKeysState.createApiKey}
      openAiCredential={openAi.credential}
      onImportOpenAiKey={openAi.importOpenAiKey}
      onRemoveOpenAiKey={openAi.removeOpenAiKey}
      removingOpenAiKey={openAi.removing}
      showNewKey={apiKeysState.showNewKey}
      onCloseNewKey={apiKeysState.closeNewKeyModal}
      newKeyData={apiKeysState.newKeyData}
      showNewKeyValue={apiKeysState.showNewKeyValue}
      onToggleShowNewKeyValue={() => apiKeysState.setShowNewKeyValue((value) => !value)}
      onCopyKey={apiKeysState.copyToClipboard}
      onToggleStatus={apiKeysState.toggleApiKeyStatus}
      onDelete={apiKeysState.deleteApiKey}
      formatRelativeTime={apiKeysState.formatRelativeTime}
      fullWidth={fullWidth}
      className={className}
    />
  );
}
