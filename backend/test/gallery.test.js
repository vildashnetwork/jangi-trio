import test from 'node:test';
import assert from 'node:assert/strict';
import { galleryPostSchema } from '../src/routes/gallery.js';

test('gallery posts accept Cloudinary images and videos and trim captions', () => {
  const image = galleryPostSchema.parse({
    mediaUrl: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    mediaType: 'image',
    caption: '  Jangi meetup  ',
  });
  const video = galleryPostSchema.parse({
    mediaUrl: 'https://res.cloudinary.com/demo/video/upload/dog.mp4',
    mediaType: 'video',
    thumbnailUrl: 'https://res.cloudinary.com/demo/video/upload/so_0,f_jpg/dog.jpg',
  });

  assert.equal(image.caption, 'Jangi meetup');
  assert.equal(video.mediaType, 'video');
  assert.equal(video.caption, '');
  assert.equal(image.media.length, 1);
  assert.equal(image.media[0].mediaUrl, image.mediaUrl);
});

test('gallery albums accept multiple media and an optional Cloudinary soundtrack', () => {
  const album = galleryPostSchema.parse({
    media: [
      { mediaUrl: 'https://res.cloudinary.com/demo/image/upload/one.jpg', mediaType: 'image' },
      {
        mediaUrl: 'https://res.cloudinary.com/demo/video/upload/two.mp4',
        mediaType: 'video',
        thumbnailUrl: 'https://res.cloudinary.com/demo/image/upload/two.jpg',
      },
    ],
    audioUrl: 'https://res.cloudinary.com/demo/video/upload/song.mp3',
    audioTitle: 'Jangi celebration',
  });

  assert.equal(album.media.length, 2);
  assert.equal(album.mediaUrl, album.media[0].mediaUrl);
  assert.equal(album.audioTitle, 'Jangi celebration');
});

test('gallery posts reject external media URLs and invalid media types', () => {
  assert.equal(galleryPostSchema.safeParse({
    mediaUrl: 'https://example.com/photo.jpg',
    mediaType: 'image',
  }).success, false);
  assert.equal(galleryPostSchema.safeParse({
    mediaUrl: 'not-a-url',
    mediaType: 'image',
  }).success, false);
  assert.equal(galleryPostSchema.safeParse({
    mediaUrl: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    mediaType: 'audio',
  }).success, false);
  assert.equal(galleryPostSchema.safeParse({
    media: [],
  }).success, false);
  assert.equal(galleryPostSchema.safeParse({
    media: Array.from({ length: 11 }, (_, i) => ({
      mediaUrl: `https://res.cloudinary.com/demo/image/upload/${i}.jpg`,
      mediaType: 'image',
    })),
  }).success, false);
  assert.equal(galleryPostSchema.safeParse({
    media: [{ mediaUrl: 'https://example.com/image.jpg', mediaType: 'image' }],
  }).success, false);
  assert.equal(galleryPostSchema.safeParse({
    media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/one.jpg', mediaType: 'image' }],
    audioUrl: 'https://example.com/music.mp3',
  }).success, false);
});
