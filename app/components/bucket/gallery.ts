import {isPublicGalleryAssetPath} from '@/lib/blobUrl';
import type {FileObject} from '@/lib/yandexStorage';

export type Tag = {id: string; name: string; color: string};
export type Metadata = {
  id: string;
  file_path: string;
  file_name: string;
  mime_type: string | null;
  image_tags: {tags: Tag | null}[];
};
export type Photo = {
  path: string;
  name: string;
  url: string;
  created?: string;
  bytes?: number;
  tags: Tag[];
};

export const orders = ['newest', 'oldest', 'name', 'largest'] as const;
export type Order = (typeof orders)[number];
export const pageSizes = [30, 50, 100];

export function photoUrl(path: string) {
  return '/api/storage/file?path=' + encodeURIComponent(path);
}

export function galleryPhotos(files: FileObject[], records: Metadata[], owner: string): Photo[] {
  const metadata = new Map(records.map((row) => [row.file_path, row]));
  return files.flatMap((file) => {
    const path = file.pathname ?? 'profiles/' + owner + '/' + file.name;
    if (!isPublicGalleryAssetPath(path) || path.split('/')[1] !== owner) return [];
    const record = metadata.get(path);
    if (
      !record?.mime_type?.startsWith('image/') &&
      !/\.(avif|bmp|gif|heic|heif|ico|jpe?g|jfif|png|svg|tiff?|webp)$/i.test(path)
    )
      return [];
    return [
      {
        path,
        url: photoUrl(path),
        name: record?.file_name || path.split('/').at(-1)!,
        bytes: file.metadata?.size,
        created: file.created_at,
        tags: (record?.image_tags ?? []).flatMap((link) => (link.tags ? [link.tags] : [])),
      },
    ];
  });
}

export function filterPhotos(photos: Photo[], query: string, tag: string, order: Order) {
  const match = query.trim().toLowerCase();
  const items = photos.filter(
    (photo) =>
      (!tag || photo.tags.some((item) => item.id === tag)) &&
      (!match ||
        [photo.name, ...photo.tags.map((item) => item.name)].some((name) =>
          name.toLowerCase().includes(match),
        )),
  );
  return items.sort((a, b) => {
    if (order === 'name') return a.name.localeCompare(b.name, undefined, {numeric: true});
    if (order === 'largest') return (b.bytes ?? -1) - (a.bytes ?? -1);
    const newest = (b.created ?? '').localeCompare(a.created ?? '');
    return order === 'newest' ? newest : -newest;
  });
}

export function galleryLocation(params: URLSearchParams) {
  const size = Number(params.get('size'));
  const page = Number(params.get('page'));
  return {
    order: orders.find((key) => key === params.get('sort')) ?? orders[0],
    size: pageSizes.includes(size) ? size : pageSizes[0],
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

export function imageName(name: string, taken: Set<string>) {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot) : '';
  const base = dot > 0 ? name.slice(0, dot) : name;
  for (let index = 1; ; index++) {
    const suffix = (index === 1 ? '' : ' (' + index + ')') + extension;
    const candidate = base.slice(0, 255 - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

export function fileSize(bytes: number, language: string) {
  const unit = bytes >= 1048576 ? 'megabyte' : 'kilobyte';
  return new Intl.NumberFormat(language, {style: 'unit', unit, maximumFractionDigits: 1}).format(
    bytes / (unit === 'megabyte' ? 1048576 : 1024),
  );
}
