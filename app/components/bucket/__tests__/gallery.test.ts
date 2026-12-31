import {filterPhotos, galleryLocation, galleryPhotos, imageName} from '../gallery';

const tag = {id: '1', name: 'Поездка', color: '#333333'};
const photos = galleryPhotos(
  [
    {name: 'random.png', metadata: {size: 4200}, created_at: '2026-10-01'},
    {
      name: 'me/old.jpg',
      pathname: 'profiles/me/me/old.jpg',
      metadata: {size: 1200},
      created_at: '2026-11-01',
    },
    {name: 'other.png', pathname: 'profiles/other/other.png'},
    {name: 'wrong.png', pathname: 'profiles/me/other/wrong.png'},
    {name: 'file.pdf'},
  ],
  [
    {
      id: '2',
      file_path: 'profiles/me/random.png',
      file_name: 'Фото.png',
      mime_type: 'image/png',
      image_tags: [{tags: tag}, {tags: null}],
    },
  ],
  'me',
);

it('joins names and tags by storage path and keeps legacy images in the same account', () => {
  expect(photos).toHaveLength(2);
  expect(photos[0]).toMatchObject({
    name: 'Фото.png',
    tags: [tag],
    url: '/api/storage/file?path=profiles%2Fme%2Frandom.png',
  });
  expect(photos[1]).toMatchObject({name: 'old.jpg', tags: [], path: 'profiles/me/me/old.jpg'});
});

it('filters on both name and tags and sorts without mutating the original list', () => {
  expect(filterPhotos(photos, ' ПОЕЗД ', '', 'name')).toEqual([photos[0]]);
  expect(filterPhotos(photos, 'фото', tag.id, 'name')).toEqual([photos[0]]);
  expect(filterPhotos(photos, 'old', tag.id, 'name')).toEqual([]);
  expect(filterPhotos(photos, '', '', 'newest')[0].name).toBe('old.jpg');
  expect(filterPhotos(photos, '', '', 'largest')[0].name).toBe('Фото.png');
  expect(photos[0].name).toBe('Фото.png');
});

it('normalizes invalid navigation parameters', () => {
  expect(galleryLocation(new URLSearchParams('sort=oldest&page=2&size=50'))).toEqual({
    order: 'oldest',
    page: 2,
    size: 50,
  });
  expect(galleryLocation(new URLSearchParams('sort=bad&page=-3&size=0'))).toEqual({
    order: 'newest',
    page: 1,
    size: 30,
  });
});

it('keeps the file extension and fits the database column for duplicate filenames', () => {
  expect(imageName('photo.jpg', new Set(['photo.jpg', 'photo (2).jpg']))).toBe('photo (3).jpg');
  const longName = 'a'.repeat(251) + '.jpg';
  const next = imageName(longName, new Set([longName]));
  expect(next).toHaveLength(255);
  expect(next.endsWith(' (2).jpg')).toBe(true);
});
