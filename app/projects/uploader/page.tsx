'use client';

import {Suspense, useEffect} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import {useAuth} from '@/app/contexts/AuthContext';
import {useI18n} from '@/app/contexts/I18nContext';
import FileView from '@/app/components/bucket/FileView';
import {PageActionBar} from '@/shared/ui/PageActionBar';
import {GalleryPageSkeleton} from './GalleryPageSkeleton';
import './page.css';

function GalleryPage() {
  const {user, loading} = useAuth();
  const {t} = useI18n();
  const router = useRouter();
  const image = useSearchParams().get('image');

  useEffect(() => {
    if (image === null && !loading && !user) {
      sessionStorage.setItem('returnUrl', window.location.pathname + window.location.search);
      router.replace('/auth');
    }
  }, [loading, image, router, user]);

  if (image === null && (loading || !user)) return <GalleryPageSkeleton />;
  return (
    <div className="hub-page uploader-page">
      <PageActionBar
        ariaLabel={t('gallery.pageActions')}
        items={[
          {label: t('gallery.breadcrumb.projects'), href: '/projects'},
          {label: t('gallery.breadcrumb.gallery'), href: '/projects/uploader'},
        ]}
        favorite={
          image === null
            ? {href: '/projects/uploader', title: t('gallery.title'), kind: 'gallery'}
            : undefined
        }
      />
      <main className="hub-page__main uploader-page__main">
        <FileView
          key={image === null ? user?.id : 'shared-' + image}
          owner={image === null ? user?.id : undefined}
          sharedPath={image}
        />
      </main>
    </div>
  );
}

export default function Uploader() {
  return (
    <Suspense fallback={<GalleryPageSkeleton />}>
      <GalleryPage />
    </Suspense>
  );
}
