"use client";

import { useState, useCallback, useEffect, useId, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChatContainer, ActionButton, ContextIndicator } from "@gravity-ui/aikit";
import type { ChatType, PromptCommandSource, PromptDraftSelection, TChatMessage, TSubmitData } from "@gravity-ui/aikit";
import { ActionTooltip, Button, Dialog, Icon, Select, Text, TextArea } from "@gravity-ui/uikit";
import { DropdownMenu } from "@gravity-ui/uikit/legacy";
import { PageActionBar } from "@/shared/ui/PageActionBar";
import { Circles3Plus, ClockArrowRotateLeft, Display, Ellipsis, Plus, Sliders, TrashBin } from "@gravity-ui/icons";
import { useChat, GenerationRetry } from "@/hooks/useChat";
import { useChats } from "@/hooks/useChats";
import { useModelSelection } from "@/app/contexts/ModelSelectionContext";
import { useI18n } from "@/app/contexts/I18nContext";
import { useAuth } from "@/app/contexts/AuthContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { DrawerMenu } from "@/shared/ui/DrawerMenu";
import { FileUploader, FileAttachment } from "@/app/components/chat/FileUploader";
import { useOpenAiCredential } from "@/features/api-keys/model/useOpenAiCredential";
import { fileKind, MAX_CHAT_FILES, MAX_CHAT_FILE_BYTES } from "@/lib/chat-attachments";
import { requestsPresentation } from "@/lib/artifacts/presentationIntent";
import { getModelContextLength } from "@/lib/chatModels";
import { useChatViewport } from "../model/useChatViewport";
import { useOpenAiChatCatalog } from "../model/useOpenAiChatCatalog";
import { useOpenAiChatModel } from "../model/useOpenAiChatModel";
import { toAikitMessages, toAikitChats, toChatStatus } from "../model/adapters";
import { getContextUsage } from "../model/contextUsage";
import { matchingTools, resolveToolRequest, selectedTool, TOOL_SOURCE } from "../model/promptTools";
import { chatMessageRegistry } from "./ArtifactMessagePart";
import "./AikitChatPanel.css";

export function AikitChatPanel({ chatId }: { chatId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPrompt = searchParams.get("prompt")?.trim();
  const initialPromptHandledRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const presentationScrollTop = useRef<number | null>(null);
  const isMobile = useIsMobile();
  useChatViewport();
  const { t } = useI18n();
  const { user } = useAuth();

  const {
    chat,
    messages,
    sendMessage,
    updateSystemPrompt,
    isMessageSending,
    isAssistantTyping,
    error,
  } = useChat(chatId);
  const { chats, createChat, deleteChat } = useChats();
  const { selectedModel, setSelectedModel, availableModels } = useModelSelection();

  const [uploading, setUploading] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<FileAttachment[]>([]);
  const [selections, setSelections] = useState<PromptDraftSelection[]>([]);
  const activeTool = selectedTool(selections);
  const toolLabels = useMemo(() => selections.map(item =>
    item.id === 'presentation' ? {...item, title: t('slides.selectedMode')} : item
  ), [selections, t]);
  const toolSource = useMemo<PromptCommandSource>(() => ({
    id: TOOL_SOURCE,
    title: t('chatTools.title'),
    trigger: '@',
    buttonLabel: '@',
    getItems: async query => matchingTools(query).map(tool => ({
      id: tool.id,
      title: t(tool.title),
      description: t(tool.description),
      icon: <Icon data={tool.id === 'presentation' ? Display : Circles3Plus} size={16} />,
    })),
  }), [t]);
  const [failure, setFailure] = useState<GenerationRetry | null>(null);
  const {credential: personalOpenAi} = useOpenAiCredential();
  const {catalog, failed: catalogFailed, retry: retryCatalog} = useOpenAiChatCatalog(user?.id, personalOpenAi?.updatedAt);
  const {model: savedOpenAiModel, loaded: openAiModelLoaded, saveModel: saveOpenAiModel} = useOpenAiChatModel(user?.id, chatId, personalOpenAi?.model);
  const openAiModel = savedOpenAiModel && catalog?.models.includes(savedOpenAiModel)
    ? savedOpenAiModel : catalog?.defaultModel ?? undefined;
  const usingOpenAi = !!personalOpenAi;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const deleteDialogTitleId = useId();
  const [systemPrompt, setSystemPrompt] = useState("");
  const [draftOpenAiModel, setDraftOpenAiModel] = useState("");

  useEffect(() => {
    setSystemPrompt(chat?.system_prompt ?? "");
  }, [chat?.system_prompt]);

  const aikitMessages = toAikitMessages(messages);
  const aikitChats = toAikitChats(chats);
  const activeChat = chat
    ? { id: chat.id, name: chat.title || t('chatView.breadcrumbNewChat'), createTime: chat.created_at }
    : null;
  const chatTitle = activeChat?.name || t('chatView.breadcrumbNewChat');
  const breadcrumbChatTitle = chatTitle.length > 100 ? `${chatTitle.slice(0, 97)}...` : chatTitle;
  const status = toChatStatus(isMessageSending, isAssistantTyping, !!error);
  const pending = sendMessage.isPending ? sendMessage.variables : undefined;
  const creatingPresentation = pending && (pending.mode
    ? pending.mode === 'presentation'
    : requestsPresentation(pending.content));
  const latest = messages.at(-1);
  const newPresentation = Boolean(sendMessage.data?.userMessage.id &&
    messages.at(-2)?.id === sendMessage.data.userMessage.id &&
    latest?.metadata?.artifacts?.some(item => item.type === 'presentation'));

  // AIKit follows new messages inside its own scrollable list on touch screens.
  // Only the desktop page needs to follow a newly generated presentation.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || (!creatingPresentation && !newPresentation)) return;
    if (isMobile || window.matchMedia('(pointer: coarse)').matches) return;
    const frame = requestAnimationFrame(() => {
      const previousTop = presentationScrollTop.current;
      if (!creatingPresentation && (previousTop === null || panel.getBoundingClientRect().top > previousTop + 24)) return;
      if (panel.getBoundingClientRect().bottom > window.innerHeight) {
        panel.scrollIntoView({block: 'end', behavior: 'instant'});
      }
      presentationScrollTop.current = creatingPresentation ? panel.getBoundingClientRect().top : null;
    });
    return () => cancelAnimationFrame(frame);
  }, [creatingPresentation, newPresentation, latest?.id, isMobile]);

  const contextUsage = getContextUsage(messages);
  const contextMaxTokens = usingOpenAi
    ? (!openAiModel || openAiModel === personalOpenAi.model ? personalOpenAi.contextTokens : null)
    : getModelContextLength(selectedModel);
  const contextUsageText = [
    `${t('chatView.contextUsage')}: ${contextUsage.tokens.toLocaleString()}${contextMaxTokens ? ' / ' + contextMaxTokens.toLocaleString() : ''}`,
    contextUsage.isEstimate ? `(${t('chatView.contextUsageEstimate')})` : null,
  ].filter(Boolean).join(' ');

  const needsVision = !usingOpenAi && selectedModel === 'deepseek-v4-pro' &&
    attachedFiles.some(file => fileKind(file) === 'image');
  const handleSendMessage = useCallback(
    async (data: TSubmitData): Promise<void | false> => {
      if (uploading || needsVision) return false;
      setFailure(null);
      try {
        await sendMessage.mutateAsync({
          ...resolveToolRequest(data),
          attachments: attachedFiles.length > 0 ? attachedFiles : undefined,
          openAiModel,
        });
        setAttachedFiles([]);
      } catch (error) {
        if (error instanceof GenerationRetry) setFailure(error);
        else return false;
      }
    },
    [sendMessage, attachedFiles, openAiModel, uploading, needsVision],
  );

  useEffect(() => {
    if (!chat || !initialPrompt || !openAiModelLoaded || initialPromptHandledRef.current) return;

    initialPromptHandledRef.current = true;
    void handleSendMessage({ content: initialPrompt } as TSubmitData).then(() => {
      router.replace(`/chat/${chatId}`, { scroll: false });
    });
  }, [chat, chatId, handleSendMessage, initialPrompt, openAiModelLoaded, router]);

  const handleSelectChat = useCallback(
    (c: ChatType) => router.push(`/chat/${c.id}`),
    [router],
  );

  const handleCreateChat = useCallback(async () => {
    const newChat = await createChat.mutateAsync();
    if (newChat?.id) router.push(`/chat/${newChat.id}`);
  }, [createChat, router]);

  const handleDeleteChat = useCallback(
    async (c: ChatType) => {
      deleteChat.mutate(c.id);
    },
    [deleteChat],
  );

  const handleDeleteCurrentChat = async () => {
    try {
      await deleteChat.mutateAsync(chatId);
      setDeleteDialogOpen(false);
      router.push("/chat/history");
    } catch {
      // Error toast is handled in useChats
    }
  };

  const handleSaveSettings = async () => {
    await updateSystemPrompt.mutateAsync(systemPrompt);
    if (usingOpenAi && catalog?.models.includes(draftOpenAiModel)) saveOpenAiModel(draftOpenAiModel);
    setSettingsOpen(false);
  };

  const handleOpenSettings = () => {
    setSystemPrompt(chat?.system_prompt ?? "");
    setDraftOpenAiModel(openAiModel ?? "");
    setSettingsOpen(true);
  };

  const retryGeneration = async () => {
    if (!failure || sendMessage.isPending) return;
    const {userMessage} = failure;
    try {
      await sendMessage.mutateAsync({
        content: userMessage.content,
        attachments: userMessage.attachments,
        mode: failure.mode,
        openAiModel,
        retryMessage: userMessage,
      });
      setFailure(null);
      setAttachedFiles(current => {
        const used = userMessage.attachments ?? [];
        return current.length === used.length && current.every((file, index) => file.url === used[index]?.url) ? [] : current;
      });
    } catch (error) {
      if (error instanceof GenerationRetry) setFailure(error);
    }
  };

  const footerTools = (
    <div className="aikit-chat-panel__tools">
      <FileUploader
        files={attachedFiles}
        onFilesChange={setAttachedFiles}
        disabled={isMessageSending}
        onUploadingChange={setUploading}
        compact
        buttonView="flat"
        tooltipTitle={t('chatView.attachFile')}
        maxFiles={MAX_CHAT_FILES}
        maxFileSize={MAX_CHAT_FILE_BYTES}
      />
      <ActionButton
        size="m"
        view="flat"
        onClick={handleOpenSettings}
        aria-label={t('chatView.settingsTooltip')}
        tooltipTitle={t('chatView.settingsTooltip')}
      >
        <Icon data={Sliders} size={16} />
      </ActionButton>
      {contextMaxTokens && <ContextIndicator
        className="aikit-chat-panel__context"
        type="number"
        usedContext={contextUsage.tokens}
        maxContext={contextMaxTokens}
        tooltipContent={contextUsageText}
      />}
    </div>
  );

  const settingsContent = (
    <div className="aikit-chat-panel__settings">
      <div>
        <Text variant="body-1">{t('chatView.modelLabel')}</Text>
        {usingOpenAi ? <div>
          {catalog?.models.length ? <Select
            aria-label={t('chatView.modelLabel')}
            value={catalog.models.includes(draftOpenAiModel) ? [draftOpenAiModel] : openAiModel ? [openAiModel] : []}
            options={catalog.models.map((model) => ({value: model, content: model}))}
            onUpdate={(value) => {if (value[0]) setDraftOpenAiModel(value[0]);}}
            size="m"
            width="max"
          /> : <>
            <Text as="p" variant="body-2" color="secondary">
              {t(catalogFailed ? 'chatView.openaiModelCatalogUnavailable' : catalog ? 'chatView.openaiNoModels' : 'chatView.openaiModelsLoading')}
            </Text>
            {(catalog || catalogFailed) && <Button size="m" onClick={retryCatalog}>{t('chatView.openaiRetryModels')}</Button>}
          </>}
          <Text as="p" variant="body-2" color="secondary">{t('chatView.personalOpenAiModel')}</Text>
        </div> : <>
        <Text variant="body-2" color="secondary">{t('chatView.modelDescription')}</Text>
        <Select
          value={[selectedModel]}
          options={[
            ...availableModels.map((model) => ({ value: model, content: model })),
          ]}
          onUpdate={(value) => {
            if (value[0]) setSelectedModel(value[0] as Parameters<typeof setSelectedModel>[0]);
          }}
          size="m"
          width="max"
        />
        </>}
      </div>
      <div>
        <Text variant="body-1">{t('chatView.systemPromptLabel')}</Text>
        <Text variant="body-2" color="secondary">{t('chatView.systemPromptDescription')}</Text>
        <TextArea
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          rows={5}
          placeholder={t('chatView.systemPromptPlaceholder')}
        />
      </div>
    </div>
  );

  return (
    <div className="aikit-chat-panel">
      <PageActionBar
        ariaLabel={t('chatView.chatActions')}
        items={[
          { label: t('gallery.breadcrumb.projects'), href: '/projects' },
          { label: t('chatView.breadcrumbChat'), href: '/chat/history' },
          { label: breadcrumbChatTitle, href: `/chat/${chatId}` },
        ]}
        favorite={{
          href: `/chat/${chatId}`,
          title: breadcrumbChatTitle,
          kind: 'chat',
        }}
        actions={
          <>
            <ActionTooltip title={t('chatView.newChatTooltip')} openDelay={150}>
              <Button
                view="flat"
                onClick={handleCreateChat}
                loading={createChat.isPending}
                aria-label={t('chatView.newChatTooltip')}
              >
                <Icon data={Plus} size={16} />
              </Button>
            </ActionTooltip>
            <DropdownMenu
              renderSwitcher={(props) => (
                <ActionTooltip title={t('chatView.chatActions')} openDelay={150}>
                  <Button {...props} view="flat" size="s" aria-label={t('chatView.chatActions')}>
                    <Icon data={Ellipsis} size={16} />
                  </Button>
                </ActionTooltip>
              )}
              items={[
                {
                  text: t('chatView.chatHistory'),
                  iconStart: <Icon data={ClockArrowRotateLeft} size={16} />,
                  action: () => router.push('/chat/history'),
                },
                {
                  text: t('chatView.deleteChat'),
                  theme: 'danger',
                  iconStart: <Icon data={TrashBin} size={16} />,
                  action: () => setDeleteDialogOpen(true),
                },
              ]}
            />
          </>
        }
      />

      <div ref={panelRef} className="aikit-chat-panel__body-shell">
      <ChatContainer
        chats={aikitChats}
        activeChat={activeChat}
        // ChatContainer is not generic over custom message content; the
        // Custom widget and artifact parts are handled by chatMessageRegistry.
        messages={aikitMessages as unknown as TChatMessage[]}
        status={status}
        onSendMessage={handleSendMessage}
        onSelectChat={handleSelectChat}
        onCreateChat={handleCreateChat}
        onDeleteChat={handleDeleteChat}
        showNewChat={false}
        showHistory={false}
        headerProps={{ showTitle: false }}
        shouldParseIncompleteMarkdown
        showActionsOnHover
        messageListConfig={{
          messageRendererRegistry: chatMessageRegistry,
          ...(creatingPresentation && {
            loaderMessage: t('slides.creating'),
            loaderStatuses: ['submitted', 'streaming', 'streaming_loading'],
          }),
        }}
        promptInputProps={{
          view: "full",
          className: activeTool?.id === 'presentation' ? 'aikit-chat-panel__presentation-mode' : undefined,
          disabled: uploading || needsVision,
          commands: {
            sources: [toolSource],
            selections: toolLabels,
            onSelectionsChange: next => setSelections(next.slice(-1)),
          },
          topPanel:
            attachedFiles.length > 0
              ? {
                  isOpen: true,
                  children: (
                    <FileUploader
                      files={attachedFiles}
                      onFilesChange={setAttachedFiles}
                      disabled={isMessageSending || uploading}
                      maxFiles={MAX_CHAT_FILES}
                      maxFileSize={MAX_CHAT_FILE_BYTES}
                    />
                  ),
                }
              : { isOpen: false },
          footerProps: {
            bottomContent: <div className="aikit-chat-panel__footer-content">
              {uploading && <Text role="status" variant="caption-2">{t('chatView.uploading')}</Text>}
              {needsVision && <Text role="alert" variant="caption-2">{t('chatView.attachmentNeedsVision')}</Text>}
              {failure && <div role="alert">
                <Text variant="body-1" color="danger">{failure.message}</Text>{' '}
                <Button size="m" view="flat" disabled={sendMessage.isPending} onClick={() => void retryGeneration()}>
                  {t('chatView.retryGeneration')}
                </Button>
              </div>}
              {footerTools}
            </div>,
          },
          bodyProps: {
            placeholder: t(activeTool?.placeholder ?? 'chatView.messagePlaceholder'),
            minRows: 1,
            maxRows: 8,
          },
        }}
        texts={{
          headerTitle: t('chatView.defaultTitle'),
          headerNewChatTooltip: t('chatView.newChatTooltip'),
          headerHistoryTooltip: t('chatView.historyTooltip'),
          historyEmptyPlaceholder: t('chatView.emptyPlaceholder'),
          historyEmptyFilteredPlaceholder: t('chatView.emptyFilteredPlaceholder'),
          historySearchPlaceholder: t('chatView.searchPlaceholder'),
        }}
      />
      </div>

      <Dialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        aria-labelledby={deleteDialogTitleId}
      >
        <Dialog.Header id={deleteDialogTitleId} caption={t('chatView.deleteTitle')} />
        <Dialog.Body>{t('chatView.deleteText')}</Dialog.Body>
        <Dialog.Footer
          onClickButtonCancel={() => setDeleteDialogOpen(false)}
          onClickButtonApply={handleDeleteCurrentChat}
          textButtonApply={t('chatView.deleteConfirm')}
          textButtonCancel={t('chatView.cancel')}
          propsButtonApply={{ view: 'outlined-danger', loading: deleteChat.isPending }}
        />
      </Dialog>

      {isMobile ? (
        <DrawerMenu
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          title={t('chatView.settingsTooltip')}
          footer={
            <>
              <Button view="outlined" size="l" onClick={() => setSettingsOpen(false)}>
                {t('chatView.cancel')}
              </Button>
              <Button view="action" size="l" onClick={handleSaveSettings}>
                {t('chatView.save')}
              </Button>
            </>
          }
        >
          {settingsContent}
        </DrawerMenu>
      ) : (
        <Dialog maxWidth="s" fullWidth open={settingsOpen} onOpenChange={setSettingsOpen}>
          <Dialog.Header caption={t('chatView.settingsTitle')} />
          <Dialog.Body>{settingsContent}</Dialog.Body>
          <Dialog.Footer
            onClickButtonCancel={() => setSettingsOpen(false)}
            onClickButtonApply={handleSaveSettings}
            textButtonApply={t('chatView.save')}
            textButtonCancel={t('chatView.cancel')}
          />
        </Dialog>
      )}
    </div>
  );
}
