'use client';

import Image from 'next/image';
import {
  useContext,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {useSearchParams} from 'next/navigation';
import {
  ArrowDownToLine,
  ArrowRotateRight,
  ArrowUpFromLine,
  Ellipsis,
  Link,
  Magnifier,
  Picture,
  TrashBin,
} from '@gravity-ui/icons';
import {
  ActionTooltip,
  Button,
  Dialog,
  Icon,
  MobileContext,
  Pagination,
  PlaceholderContainer,
  Select,
  Text,
  TextInput,
  usePortalContainer,
  useToaster,
} from '@gravity-ui/uikit';
import {Gallery, GalleryItem, getGalleryItemImage} from '@gravity-ui/components';
import {useI18n} from '@/app/contexts/I18nContext';
import ActionMenuButton from '@/app/playground/ActionMenuButton';
import {GalleryGridSkeleton} from '@/app/projects/uploader/GalleryPageSkeleton';
import {useIsMobile} from '@/hooks/use-mobile';
import {deleteFile, listFiles} from '@/lib/yandexStorage';
import {getGalleryShareUrl, isPublicGalleryAssetPath} from '@/lib/blobUrl';
import {supabase} from '@/lib/supabase';
import FileUpload from './FileUpload';
import {
  fileSize,
  filterPhotos,
  galleryLocation,
  galleryPhotos,
  orders,
  pageSizes,
  photoUrl,
  type Metadata,
  type Photo,
} from './gallery';

function download(photo: Photo) {
  const link = document.createElement('a');
  link.href = photo.url;
  link.download = photo.name;
  link.click();
}

function Thumbnail({photo}: {photo: Photo}) {
  const {t} = useI18n();
  const [failed, setFailed] = useState<Photo | null>(null);
  return (
    <span className="gallery-tile__preview">
      {failed === photo ? (
        <Text color="secondary">{t('gallery.missing')}</Text>
      ) : (
        <Image
          unoptimized
          width={320}
          height={240}
          src={photo.url}
          alt=""
          loading="lazy"
          onError={() => setFailed(photo)}
        />
      )}
    </span>
  );
}

function navigateGrid(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const grid = event.currentTarget.closest('ul');
  if (!grid) return;
  const buttons = grid.querySelectorAll<HTMLButtonElement>('.gallery-tile__open');
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const target: Record<string, number> = {
    ArrowLeft: index - 1,
    ArrowRight: index + 1,
    ArrowUp: index - columns,
    ArrowDown: index + columns,
    Home: 0,
    End: buttons.length - 1,
  };
  if (event.key in target) {
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, target[event.key]))]?.focus();
  }
}

export default function FileView({owner, sharedPath}: {owner?: string; sharedPath: string | null}) {
  const {t, language} = useI18n();
  const toaster = useToaster();
  const mobile = useIsMobile();
  const mobileContext = useContext(MobileContext);
  const container = usePortalContainer();
  const shared = sharedPath !== null;
  const [photos, setPhotos] = useState<Photo[]>(() =>
    shared && isPublicGalleryAssetPath(sharedPath)
      ? [{path: sharedPath, url: photoUrl(sharedPath), name: sharedPath.split('/').at(-1)!, tags: []}]
      : [],
  );
  const [loading, setLoading] = useState(!shared);
  const [error, setError] = useState(shared && !photos.length ? 'gallery.fileView.error.urlNotFound' : '');
  const [upload, setUpload] = useState(false);
  const [removing, setRemoving] = useState<Photo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [active, setActive] = useState<number | null>(shared && photos.length ? 0 : null);
  const dialogId = useId();
  const request = useRef(0);
  const grid = useRef<HTMLUListElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const params = useSearchParams();
  const {size, page: requestedPage, order} = galleryLocation(new URLSearchParams(params.toString()));
  const tags = useMemo(
    () =>
      Array.from(
        new Map(photos.flatMap((photo) => photo.tags.map((item) => [item.id, item.name] as const))).entries(),
      ).sort((a, b) => a[1].localeCompare(b[1])),
    [photos],
  );
  const filtered = useMemo(() => filterPhotos(photos, query, tag, order), [photos, query, tag, order]);
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(filtered.length / size)));
  const offset = (page - 1) * size;
  const current = filtered.slice(offset, offset + size);
  const date = useMemo(
    () => new Intl.DateTimeFormat(language, {day: 'numeric', month: 'short', year: 'numeric'}),
    [language],
  );

  function setView(changes: {page?: number; size?: number; sort?: string}, replace = false) {
    const url = new URL(location.href);
    const defaults = {page: 1, size: pageSizes[0], sort: orders[0]};
    for (const [key, value] of Object.entries(changes)) {
      if (value === defaults[key as keyof typeof defaults]) url.searchParams.delete(key);
      else url.searchParams.set(key, String(value));
    }
    if (url.href !== location.href) {
      if (replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
  }

  function resetFilters() {
    setQuery('');
    setTag('');
    setView({page: 1}, true);
  }

  const refresh = useCallback(async () => {
    if (!owner) return;
    const id = ++request.current;
    setLoading(true);
    setError('');
    try {
      const [files, metadata] = await Promise.all([
        listFiles('profiles/' + owner + '/', 'gareev-blob', owner),
        supabase
          .from('images')
          .select('id, file_name, file_path, mime_type, image_tags(tags(id, name, color))')
          .eq('user_id', owner)
          .overrideTypes<Metadata[], {merge: false}>(),
      ]);
      if (id !== request.current) return;
      if (files.error || !files.data) throw new Error('List unavailable');
      const next = galleryPhotos(files.data, metadata.data ?? [], owner);
      setPhotos(next);
      setTag((value) => (next.some((photo) => photo.tags.some((item) => item.id === value)) ? value : ''));
      if (metadata.error) setError('gallery.metadataError');
    } catch {
      if (id === request.current) setError('gallery.fileView.error.loadList');
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [owner]);

  const invalidate = useCallback(() => {
    request.current++;
  }, []);
  useEffect(() => {
    void refresh();
    return invalidate;
  }, [invalidate, refresh]);

  async function copy(photo: Photo) {
    try {
      await navigator.clipboard.writeText(getGalleryShareUrl(photo.path, window.location.origin));
      toaster.add({name: 'gallery-copy', theme: 'success', title: t('gallery.toast.linkCopied')});
    } catch {
      toaster.add({name: 'gallery-copy', theme: 'danger', title: t('gallery.fileView.error.copyFailed')});
    }
  }

  function focusPhoto(index: number) {
    requestAnimationFrame(() => {
      const buttons = grid.current?.querySelectorAll<HTMLButtonElement>('.gallery-tile__open');
      (buttons?.[Math.min(index, buttons.length - 1)] ?? uploadButton.current)?.focus();
    });
  }

  async function remove() {
    if (!owner || !removing || deleting) return;
    setDeleting(true);
    setDeleteError(false);
    const index = current.indexOf(removing);
    try {
      const result = await deleteFile(removing.path, owner);
      if (result.error) throw result.error;
      invalidate();
      setLoading(false);
      setPhotos((prev) => prev.filter((photo) => photo.path !== removing.path));
      setRemoving(null);
      if (tag && !photos.some((photo) => photo !== removing && photo.tags.some((item) => item.id === tag)))
        setTag('');
      if (current.length === 1 && page > 1) setView({page: page - 1}, true);
      focusPhoto(index);
      const {error: dbError} = await supabase
        .from('images')
        .delete()
        .eq('user_id', owner)
        .eq('file_path', removing.path);
      toaster.add({
        name: 'gallery-delete',
        theme: dbError ? 'warning' : 'success',
        title: t(dbError ? 'gallery.delete.metadataError' : 'gallery.toast.imageDeleted'),
      });
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  }

  const uploadLabel = t('gallery.upload.button');
  const refreshLabel = t('gallery.fileView.refresh');
  const heading = t('gallery.title');
  const copyLabel = t('gallery.fileView.copyUrlTitle');
  const downloadLabel = t('gallery.download');
  return (
    <>
      <header className="hub-page__header gallery-header">
        <Text as="h1" variant="display-1" className="hub-page__title">
          {heading}
        </Text>
        {owner && (
          <div className="gallery-actions">
            <ActionTooltip title={refreshLabel}>
              <Button size="l" view="flat" aria-label={refreshLabel} onClick={refresh} loading={loading}>
                <Icon data={ArrowRotateRight} />
              </Button>
            </ActionTooltip>
            <Button ref={uploadButton} size="l" view="action" onClick={() => setUpload(true)}>
              <Icon data={ArrowUpFromLine} />
              {uploadLabel}
            </Button>
          </div>
        )}
      </header>

      {owner && photos.length > 0 && (
        <div className="gallery-toolbar">
          <TextInput
            size="l"
            hasClear
            type="search"
            value={query}
            placeholder={t('gallery.search')}
            controlProps={{'aria-label': t('gallery.search')}}
            startContent={<Icon className="gallery-search-icon" data={Magnifier} />}
            onUpdate={(next) => {
              setQuery(next);
              setView({page: 1}, true);
            }}
          />
          {tags.length > 0 && (
            <Select
              size="l"
              width="max"
              hasClear
              value={tag ? [tag] : []}
              placeholder={t('gallery.tags.all')}
              aria-label={t('gallery.tags.title')}
              options={tags.map(([value, content]) => ({value, content}))}
              onUpdate={(values) => {
                setTag(values[0] ?? '');
                setView({page: 1}, true);
              }}
            />
          )}
          <Select
            size="l"
            width="max"
            aria-label={t('gallery.sort')}
            value={[order]}
            options={orders.map((value) => ({value, content: t('gallery.sort.' + value)}))}
            onUpdate={([sort]) => setView({sort, page: 1})}
          />
        </div>
      )}

      {error && (
        <div role="alert" className="gallery-notice">
          <Text color="danger">{t(error)}</Text>
          {owner && (
            <Button view="outlined" size="l" onClick={refresh}>
              {t('gallery.retry')}
            </Button>
          )}
        </div>
      )}
      {loading && !photos.length ? (
        <GalleryGridSkeleton />
      ) : !photos.length && !error ? (
        <PlaceholderContainer
          size="m"
          direction="column"
          align="center"
          image={<Icon data={Picture} size={40} />}
          title={t('gallery.fileView.empty')}
          description={t('gallery.emptyHint')}
        />
      ) : !filtered.length && photos.length ? (
        <PlaceholderContainer
          size="m"
          direction="column"
          align="center"
          image={<Icon data={Magnifier} size={32} />}
          title={t('gallery.noMatches')}
          actions={[{text: t('gallery.reset'), onClick: resetFilters}]}
        />
      ) : (
        <ul
          ref={grid}
          className="gallery-grid"
          data-shared={shared}
          aria-label={t('gallery.fileView.gridLabel')}
          aria-busy={loading}
        >
          {current.map((photo, index) => {
            const details = [
              photo.created && Number.isFinite(Date.parse(photo.created))
                ? date.format(new Date(photo.created))
                : '',
              photo.bytes !== undefined ? fileSize(photo.bytes, language) : '',
            ]
              .filter(Boolean)
              .join(' · ');
            const menu = t('gallery.actions').replace('{name}', photo.name);
            return (
              <li className="gallery-tile" key={photo.path}>
                <button
                  type="button"
                  className="gallery-tile__open"
                  onClick={() => setActive(offset + index)}
                  aria-label={t('gallery.fileView.openImage').replace('{name}', photo.name)}
                  onKeyDown={(event) => navigateGrid(event, index)}
                >
                  <Thumbnail photo={photo} />
                  <span className="gallery-tile__label" title={photo.name}>
                    {photo.name}
                  </span>
                </button>
                <div className="gallery-tile__menu">
                  <ActionMenuButton
                    size="l"
                    label={menu}
                    icon={<Icon data={Ellipsis} size={18} />}
                    popupProps={{placement: 'bottom-end', disableTransition: true}}
                    items={[
                      [
                        {text: copyLabel, iconStart: <Icon data={Link} />, action: () => void copy(photo)},
                        {
                          text: downloadLabel,
                          iconStart: <Icon data={ArrowDownToLine} />,
                          action: () => download(photo),
                        },
                      ],
                      ...(owner
                        ? [
                            [
                              {
                                text: t('gallery.fileView.deleteTitle'),
                                theme: 'danger' as const,
                                iconStart: <Icon data={TrashBin} />,
                                action: () => {
                                  setDeleteError(false);
                                  setRemoving(photo);
                                },
                              },
                            ],
                          ]
                        : []),
                    ]}
                  />
                </div>
                {details && (
                  <Text variant="caption-2" color="secondary">
                    {details}
                  </Text>
                )}
                {photo.tags.length > 0 && (
                  <div className="gallery-tile__tags">
                    {photo.tags.map((item) => (
                      <Button
                        key={item.id}
                        view="normal"
                        size="s"
                        selected={tag === item.id}
                        aria-pressed={tag === item.id}
                        onClick={() => {
                          setTag(tag === item.id ? '' : item.id);
                          setView({page: 1}, true);
                        }}
                      >
                        {item.name}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {filtered.length > pageSizes[0] && (
        <div className="gallery-pagination">
          <Select
            size="l"
            label={t('gallery.fileView.pageSize')}
            value={[String(size)]}
            options={pageSizes.map((value) => ({value: String(value), content: String(value)}))}
            onUpdate={([next]) => setView({size: Number(next), page: 1})}
          />
          <Pagination
            compact={mobile}
            pageSize={size}
            total={filtered.length}
            page={page}
            onUpdate={(next) => {
              setView({page: next});
              focusPhoto(0);
            }}
          />
        </div>
      )}

      {upload && owner && (
        <FileUpload
          owner={owner}
          names={photos.map((photo) => photo.name)}
          close={() => setUpload(false)}
          refresh={() => {
            resetFilters();
            setView({sort: 'newest', page: 1}, true);
            void refresh();
          }}
        />
      )}

      {removing && (
        <Dialog
          open
          maxWidth="s"
          initialFocus="cancel"
          aria-labelledby={dialogId}
          onOpenChange={(open) => {
            if (!open && !deleting) setRemoving(null);
          }}
        >
          <Dialog.Header id={dialogId} caption={t('gallery.delete.question')} />
          <Dialog.Body>
            <div className="gallery-delete">
              <Image unoptimized width={400} height={160} src={removing.url} alt="" />
              <Text variant="subheader-2">{removing.name}</Text>
              <Text>{t('gallery.delete.warning')}</Text>
              {deleteError && (
                <Text role="alert" color="danger">
                  {t('gallery.fileView.error.deleteImage')}
                </Text>
              )}
            </div>
          </Dialog.Body>
          <Dialog.Footer
            preset="danger"
            propsButtonApply={{view: 'outlined-danger'}}
            loading={deleting}
            textButtonApply={t('gallery.delete.apply')}
            textButtonCancel={t('gallery.tags.cancel')}
            onClickButtonApply={remove}
            onClickButtonCancel={() => setRemoving(null)}
          />
        </Dialog>
      )}

      {active !== null && filtered.length > 0 && (
        <MobileContext.Provider value={{...mobileContext, mobile}}>
          <Gallery
            className="gallery-viewer"
            open
            initialItemIndex={active}
            onOpenChange={(open) => {
              if (!open) {
                setActive(null);
                focusPhoto(active - offset);
              }
            }}
            container={container || undefined}
            emptyMessage={t('gallery.fileView.modalEmpty')}
          >
            {filtered.map((photo) => (
              <GalleryItem
                key={photo.path}
                {...getGalleryItemImage({
                  src: photo.url,
                  name: photo.name,
                  alt: photo.name,
                })}
                actions={[
                  {id: 'copy', title: copyLabel, icon: <Icon data={Link} />, onClick: () => void copy(photo)},
                  {
                    id: 'download',
                    title: downloadLabel,
                    icon: <Icon data={ArrowDownToLine} />,
                    onClick: () => download(photo),
                  },
                ]}
              />
            ))}
          </Gallery>
        </MobileContext.Provider>
      )}
    </>
  );
}
