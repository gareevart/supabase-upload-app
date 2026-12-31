'use client';

import Image from 'next/image';
import {isValidElement, useEffect, useId, useRef, useState} from 'react';
import {ActionTooltip, Button, Dialog, Icon, Text, useToaster} from '@gravity-ui/uikit';
import {CloudArrowUpIn, Plus, Xmark} from '@gravity-ui/icons';
import {uploadFile} from '@/lib/yandexStorage';
import {supabase} from '@/lib/supabase';
import {useI18n} from '@/app/contexts/I18nContext';
import {fileSize, imageName, photoUrl} from './gallery';
import TagSelector from './TagSelector';

interface Job {
  file: File;
  path?: string;
  id?: string;
  error?: string;
}

type Props = {
  owner: string;
  names: string[];
  close: () => void;
  refresh: () => void;
};

async function storeImage(file: File, owner: string) {
  // Larger requests exceed the serverless request-body limit.
  if (file.size > 4 * 1024 * 1024) {
    const {upload} = await import('@vercel/blob/client');
    const ext = file.name.match(/\.[a-z0-9]+$/i)?.[0] || '';
    const path = 'profiles/' + owner + '/' + crypto.randomUUID() + ext;
    return (
      await upload(path, file, {
        access: 'private',
        handleUploadUrl: '/api/storage/gallery-upload',
        contentType: file.type,
      })
    ).pathname;
  }
  const result = await uploadFile(file, 'profiles', owner);
  if (result.error || !result.data?.path) throw new Error('Upload failed');
  return result.data.path as string;
}

function fileKey(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified]);
}

function Preview({file}: {file: File}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return url ? <Image unoptimized width={56} height={56} src={url} alt="" /> : null;
}

export default function FileUpload({owner, names, close, refresh}: Props) {
  const {t, language} = useI18n();
  const toaster = useToaster();
  const label = useId();
  const [jobs, setJobs] = useState<Job[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState(false);
  const [duplicates, setDuplicates] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [progress, setProgress] = useState(0);
  const busy = progress > 0;
  const running = useRef(false);
  const valid = jobs.every(({file}) => file.size > 0 && file.type.startsWith('image/'));
  const canUpload = jobs.length > 0 && !busy && valid && !editing;
  const action = jobs.some((job) => job.error) ? t('gallery.retry') : t('gallery.upload.button');

  function addFiles(files: FileList | null) {
    if (!files?.length || running.current) return;
    const seen = new Set(jobs.map((job) => fileKey(job.file)));
    const next = [...jobs];
    for (const file of Array.from(files)) {
      if (seen.has(fileKey(file))) continue;
      seen.add(fileKey(file));
      next.push({file});
    }
    setDuplicates(next.length < jobs.length + files.length);
    setJobs(next);
  }

  async function submit() {
    if (running.current || !canUpload) return;
    running.current = true;
    const taken = new Set(names);
    const failed: Job[] = [];
    for (const [index, job] of jobs.entries()) {
      setProgress(index + 1);
      const {file} = job;
      let {path, id} = job;
      try {
        path ??= await storeImage(file, owner);
        if (!id) {
          const name = imageName(file.name, taken);
          const result = await supabase
            .from('images')
            .insert([
              {
                user_id: owner,
                file_name: name,
                file_path: path,
                file_size: file.size,
                mime_type: file.type,
                public_url: photoUrl(path),
              },
            ])
            .select('id')
            .single();
          if (result.error) throw result.error;
          taken.add(name);
          id = result.data.id;
        }
        if (tags.length) {
          const links = tags.map((tag_id) => ({image_id: id!, tag_id}));
          const {error} = await supabase
            .from('image_tags')
            .upsert(links, {onConflict: 'image_id,tag_id', ignoreDuplicates: true});
          if (error) throw error;
        }
      } catch {
        // Preserve the completed steps for retry. Never upload a second copy.
        failed.push({file, path, id, error: id ? 'tags' : path ? 'metadata' : 'upload'});
      }
    }
    setProgress(0);
    running.current = false;
    if (failed.length !== jobs.length || failed.some((job) => job.path)) refresh();
    if (failed.length) {
      setJobs(failed);
    } else {
      toaster.add({
        name: 'gallery-upload',
        theme: 'success',
        title: t('gallery.upload.done').replace('{count}', String(jobs.length)),
      });
      close();
    }
  }

  return (
    <div
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && canUpload) {
          event.preventDefault();
          void submit();
        }
      }}
    >
      <Dialog
        open
        initialFocus={choose}
        maxWidth="s"
        fullWidth
        contentOverflow="auto"
        aria-labelledby={label}
        disableOutsideClick={busy || jobs.length > 0}
        hasCloseButton={!busy}
        onOpenChange={(open) => {
          if (!open && !busy) close();
        }}
      >
        <Dialog.Header id={label} caption={t('gallery.upload.title')} />
        <Dialog.Body>
          <div
            className="gallery-queue"
            onDragOver={(event) => {
              event.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              addFiles(event.dataTransfer.files);
            }}
          >
            <input
              ref={input}
              type="file"
              hidden
              multiple
              accept="image/*"
              disabled={busy}
              onChange={(event) => {
                addFiles(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />
            <div className="gallery-drop" data-dragging={dragging} data-filled={!!jobs.length}>
              {!jobs.length && <Icon data={CloudArrowUpIn} size={36} />}
              <Button
                ref={choose}
                size="l"
                view={jobs.length ? 'outlined' : 'action'}
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                {jobs.length > 0 && <Icon data={Plus} />}
                {t(jobs.length ? 'gallery.upload.more' : 'gallery.upload.choose')}
              </Button>
              <Text color="secondary" className="gallery-drop__hint">
                {t('gallery.upload.drop')}
              </Text>
              {jobs.length > 0 && (
                <Text variant="body-1" color="secondary" role="status">
                  {t('gallery.upload.count').replace('{count}', String(jobs.length))}
                </Text>
              )}
            </div>
            {duplicates && (
              <Text role="status" color="secondary">
                {t('gallery.upload.duplicate')}
              </Text>
            )}
            <div className="gallery-queue__list">
              {jobs.map(({file, error, path}) => {
                const remove = t('gallery.upload.remove').replace('{name}', file.name);
                const invalid = !file.type.startsWith('image/') || !file.size;
                return (
                  <div className="gallery-queue__item" key={fileKey(file)}>
                    <div className="gallery-queue__thumb">{!invalid && <Preview file={file} />}</div>
                    <div className="gallery-queue__name">
                      <Text variant="body-2" ellipsis ellipsisLines={2} title={file.name}>
                        {file.name}
                      </Text>
                      <Text color="secondary">{fileSize(file.size, language)}</Text>
                      {(error || invalid) && (
                        <Text color="danger" role="alert">
                          {t(invalid ? 'gallery.upload.error.notImage' : 'gallery.upload.error.' + error)}
                        </Text>
                      )}
                    </div>
                    {!path && (
                      <ActionTooltip title={remove}>
                        <Button
                          size="l"
                          view="flat"
                          aria-label={remove}
                          disabled={busy}
                          onClick={() => {
                            setJobs(jobs.filter((job) => job.file !== file));
                            setDuplicates(false);
                            if (jobs.length === 1) {
                              setEditing(false);
                              setTags([]);
                            }
                            choose.current?.focus();
                          }}
                        >
                          <Icon data={Xmark} />
                        </Button>
                      </ActionTooltip>
                    )}
                  </div>
                );
              })}
            </div>
            {jobs.length > 0 && (
              <TagSelector value={tags} onUpdate={setTags} disabled={busy} onEditing={setEditing} />
            )}
            <Text variant="body-1" color="secondary">
              {t('gallery.upload.visibility')}
            </Text>
          </div>
        </Dialog.Body>
        <Dialog.Footer
          loading={busy}
          propsButtonApply={{disabled: !canUpload}}
          textButtonApply={jobs.length ? action : undefined}
          renderButtons={(apply, cancel) => (
            <>
              {cancel}
              {jobs.length > 0 && isValidElement(apply) && (
                <ActionTooltip title={action} hotkey="mod+enter" disabled={!canUpload}>
                  {apply}
                </ActionTooltip>
              )}
            </>
          )}
          textButtonCancel={t('gallery.tags.cancel')}
          onClickButtonApply={submit}
          onClickButtonCancel={close}
        >
          {busy && (
            <Text role="status">
              {progress} / {jobs.length}
            </Text>
          )}
        </Dialog.Footer>
      </Dialog>
    </div>
  );
}
