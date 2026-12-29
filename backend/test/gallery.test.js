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
});
