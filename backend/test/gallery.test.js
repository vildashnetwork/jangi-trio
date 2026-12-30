import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { galleryPostSchema, galleryUpdateSchema } from '../src/routes/gallery.js';

const secret = 'g'.repeat(32);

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
  assert.equal(galleryPostSchema.safeParse({
    media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/one.jpg', mediaType: 'image' }],
    audioTitle: 'Missing file',
  }).success, false);
});

test('gallery updates allow captions and non-empty Cloudinary media lists only', () => {
  assert.equal(galleryUpdateSchema.safeParse({ caption: ' New caption ' }).data.caption, 'New caption');
  assert.equal(galleryUpdateSchema.safeParse({
    media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/one.jpg', mediaType: 'image' }],
  }).success, true);
  assert.equal(galleryUpdateSchema.safeParse({}).success, false);
  assert.equal(galleryUpdateSchema.safeParse({ media: [] }).success, false);
});

test('members can edit and delete only their own gallery albums', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const otherMemberId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const postId = '0123456789abcdef01234567';
  let saveCount = 0;
  let deleteCount = 0;
  const post = {
    _id: postId,
    member: memberId,
    caption: 'Old caption',
    media: [
      { mediaUrl: 'https://res.cloudinary.com/demo/image/upload/old.jpg', mediaType: 'image' },
      { mediaUrl: 'https://res.cloudinary.com/demo/image/upload/kept.jpg', mediaType: 'image' },
    ],
    mediaUrl: 'https://res.cloudinary.com/demo/image/upload/old.jpg',
    mediaType: 'image',
    save: async () => { saveCount += 1; },
    populate: async () => post,
    deleteOne: async () => { deleteCount += 1; },
  };
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, {
    galleryPosts: { findById: async (id) => (id === postId ? post : null) },
    loadGalleryUser: async (id) => ({
      _id: id,
      status: 'approved',
    }),
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/gallery/${postId}`;
    const headers = {
      Authorization: `Bearer ${jwt.sign({ sub: memberId, type: 'access' }, secret)}`,
      'Content-Type': 'application/json',
    };
    const updated = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        caption: 'Updated caption',
        media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/kept.jpg', mediaType: 'image' }],
      }),
    });
    const updatedPost = await updated.json();
    assert.equal(updated.status, 200);
    assert.equal(updatedPost.caption, 'Updated caption');
    assert.equal(updatedPost.media.length, 1);
    assert.equal(post.mediaUrl, updatedPost.mediaUrl);
    assert.equal(saveCount, 1);

    const removed = await fetch(url, { method: 'DELETE', headers });
    assert.equal(removed.status, 204);
    assert.equal(deleteCount, 1);

    const otherMemberPost = { ...post, member: memberId };
    const otherServer = createApp({
      NODE_ENV: 'test',
      CORS_ORIGIN: 'http://a',
      JWT_ACCESS_SECRET: secret,
    }, {
      galleryPosts: { findById: async () => otherMemberPost },
      loadGalleryUser: async (id) => ({ _id: id, status: 'approved' }),
    }).listen(0);
    try {
      const otherHeaders = {
        Authorization: `Bearer ${jwt.sign({ sub: otherMemberId, type: 'access' }, secret)}`,
        'Content-Type': 'application/json',
      };
      const forbiddenEdit = await fetch(`http://localhost:${otherServer.address().port}/api/gallery/${postId}`, {
        method: 'PATCH',
        headers: otherHeaders,
        body: JSON.stringify({ caption: 'Not mine' }),
      });
      const forbiddenDelete = await fetch(`http://localhost:${otherServer.address().port}/api/gallery/${postId}`, {
        method: 'DELETE',
        headers: otherHeaders,
      });
      assert.equal(forbiddenEdit.status, 404);
      assert.equal(forbiddenDelete.status, 404);
      assert.equal(saveCount, 1);
      assert.equal(deleteCount, 1);
    } finally {
      otherServer.close();
    }
  } finally {
    server.close();
  }
});

test('only admins curate public banners and signed-out responses include curated media only', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const adminId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const postId = '0123456789abcdef01234567';
  const post = {
    _id: postId,
    isPublicBanner: false,
    media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/banner.jpg', mediaType: 'image' }],
    mediaUrl: 'https://res.cloudinary.com/demo/image/upload/banner.jpg',
    mediaType: 'image',
    caption: 'Jangi community day',
    email: 'private@example.com',
    member: memberId,
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
    save: async () => {},
  };
  const galleryPosts = {
    find(filter) {
      assert.deepEqual(filter, { isPublicBanner: true });
      return {
        select() { return this; },
        sort() { return this; },
        limit() { return this; },
        lean: async () => post.isPublicBanner ? [post] : [],
      };
    },
    findById: async (id) => id === postId ? post : null,
  };
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, {
    galleryPosts,
    loadGalleryUser: async (id) => ({
      _id: id,
      status: 'approved',
      roles: id === adminId ? ['president_admin'] : ['ordinary_member'],
      permissions: id === adminId ? ['*'] : [],
    }),
  }).listen(0);

  try {
    const root = `http://localhost:${server.address().port}/api/gallery`;
    const publicResponse = await fetch(`${root}/public-banners`);
    assert.equal(publicResponse.status, 200);
    assert.deepEqual((await publicResponse.json()).posts, []);

    const memberResponse = await fetch(`${root}/${postId}/public-banner`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${jwt.sign({ sub: memberId, type: 'access' }, secret)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isPublicBanner: true }),
    });
    assert.equal(memberResponse.status, 403);

    const adminResponse = await fetch(`${root}/${postId}/public-banner`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${jwt.sign({ sub: adminId, type: 'access' }, secret)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isPublicBanner: true }),
    });
    assert.equal(adminResponse.status, 200);

    const curatedResponse = await fetch(`${root}/public-banners`);
    const curated = await curatedResponse.json();
    assert.equal(curated.posts.length, 1);
    assert.deepEqual(curated.posts[0].member, { name: 'Jangi community' });
    assert.equal(Object.hasOwn(curated.posts[0], 'email'), false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
