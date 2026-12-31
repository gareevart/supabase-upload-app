'use client';

import {Skeleton} from '@gravity-ui/uikit';
import {PageActionBar} from '@/shared/ui/PageActionBar';
import {useI18n} from '@/app/contexts/I18nContext';

export function GalleryGridSkeleton() {
  return (
    <div className="gallery-grid" aria-hidden="true">
      {Array.from({length: 8}, (_, index) => (
        <div key={index}>
          <Skeleton className="gallery-tile__preview" />
          <Skeleton className="gallery-skeleton-name" />
        </div>
      ))}
    </div>
  );
}

export function GalleryPageSkeleton() {
  const {t} = useI18n();
  return (
    <div className="hub-page uploader-page" aria-busy="true">
      <PageActionBar
        ariaLabel={t('gallery.pageActions')}
        breadcrumbs={<Skeleton className="page-action-bar__skeleton" />}
      />
      <main className="hub-page__main uploader-page__main">
        <Skeleton className="gallery-skeleton-title" />
        <Skeleton className="gallery-skeleton-toolbar" />
        <GalleryGridSkeleton />
      </main>
    </div>
  );
}
