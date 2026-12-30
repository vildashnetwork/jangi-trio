import { Router } from 'express';
import { z } from 'zod';
import GalleryPost from '../models/GalleryPost.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { isChatAdmin } from '../services/chatAccess.js';

const cloudinaryUrl = z.string().url().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
}, 'Media must be hosted on Cloudinary');

const galleryMediaSchema = z.object({
  mediaUrl: cloudinaryUrl,
  mediaType: z.enum(['image', 'video']),
  thumbnailUrl: cloudinaryUrl.optional(),
}).strict();

const soundtrackSchema = {
  audioUrl: cloudinaryUrl.optional(),
  audioTitle: z.string().trim().max(120).optional(),
};

const legacyGalleryPostSchema = z.object({
  mediaUrl: cloudinaryUrl,
  mediaType: z.enum(['image', 'video']),
  thumbnailUrl: cloudinaryUrl.optional(),
  ...soundtrackSchema,
  caption: z.string().trim().max(500).default(''),
}).strict().refine((post) => !post.audioTitle || post.audioUrl, {
  message: 'A soundtrack URL is required when a title is provided',
  path: ['audioUrl'],
});

const albumGalleryPostSchema = z.object({
  media: z.array(galleryMediaSchema).min(1).max(10),
  ...soundtrackSchema,
  caption: z.string().trim().max(500).default(''),
}).strict().refine((post) => !post.audioTitle || post.audioUrl, {
  message: 'A soundtrack URL is required when a title is provided',
  path: ['audioUrl'],
});

export const galleryPostSchema = z.union([albumGalleryPostSchema, legacyGalleryPostSchema]).transform((post) => {
  const media = post.media || [{
    mediaUrl: post.mediaUrl,
    mediaType: post.mediaType,
    ...(post.thumbnailUrl ? { thumbnailUrl: post.thumbnailUrl } : {}),
  }];
  const first = media[0];
  return {
    ...post,
    media,
    mediaUrl: first.mediaUrl,
    mediaType: first.mediaType,
    ...(first.thumbnailUrl ? { thumbnailUrl: first.thumbnailUrl } : {}),
  };
});

export const galleryUpdateSchema = z.object({
  media: z.array(galleryMediaSchema).min(1).max(10).optional(),
  caption: z.string().trim().max(500).optional(),
}).strict().refine((post) => Object.keys(post).length > 0, {
  message: 'Provide a caption or media update',
});

export function isGalleryPostOwner(post, memberId) {
  return String(post.member?._id || post.member) === String(memberId);
}

const PAGE_SIZE = 24;

export function createGalleryRouter(env, dependencies = {}) {
  const router = Router();
  const galleryPosts = dependencies.galleryPosts || GalleryPost;
  const loadUser = dependencies.loadGalleryUser
    || ((id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  const auth = requireAuth(env.JWT_ACCESS_SECRET, loadUser);

  router.get('/public-banners', async (_req, res) => {
    const posts = await galleryPosts.find({ isPublicBanner: true })
      .select('media mediaUrl mediaType thumbnailUrl caption createdAt')
      .sort({ updatedAt: -1 })
      .limit(12)
      .lean();
    res.json({
      posts: posts.map((post) => ({
        _id: String(post._id),
        media: post.media,
        mediaUrl: post.mediaUrl,
        mediaType: post.mediaType,
        thumbnailUrl: post.thumbnailUrl,
        caption: post.caption,
        createdAt: post.createdAt,
        member: { name: 'Jangi community' },
      })),
    });
  });

  router.use(auth);

  router.get('/', async (req, res) => {
    let filter = {};
    if (req.query.before !== undefined) {
      const parsed = z.string().regex(/^[\da-f]{24}$/i, 'Invalid gallery cursor').safeParse(req.query.before);
      if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
      filter = { _id: { $lt: parsed.data } };
    }

    const records = await galleryPosts.find(filter)
      .sort({ _id: -1 })
      .limit(PAGE_SIZE + 1)
      .populate('member', 'name picture')
      .lean();
    const hasMore = records.length > PAGE_SIZE;
    const posts = records.slice(0, PAGE_SIZE);
    res.json({
      posts,
      nextCursor: hasMore ? String(posts[posts.length - 1]._id) : null,
    });
  });

  router.post('/', async (req, res) => {
    const parsed = galleryPostSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const post = await galleryPosts.create({ ...parsed.data, member: req.user._id });
    await post.populate('member', 'name picture');
    res.status(201).json(post);
  });

  router.patch('/:id/public-banner', async (req, res) => {
    if (!isChatAdmin(req.user)) throw new AppError(403, 'Only a Jangi administrator can curate public banner media');
    const parsedId = z.string().regex(/^[\da-f]{24}$/i, 'Invalid gallery post ID').safeParse(req.params.id);
    if (!parsedId.success) throw new AppError(400, parsedId.error.issues[0].message);
    const parsed = z.object({ isPublicBanner: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const post = await galleryPosts.findById(parsedId.data);
    if (!post) throw new AppError(404, 'Gallery post not found');
    post.isPublicBanner = parsed.data.isPublicBanner;
    await post.save();
    res.json({ id: String(post._id), isPublicBanner: post.isPublicBanner });
  });

  router.patch('/:id', async (req, res) => {
    const parsedId = z.string().regex(/^[\da-f]{24}$/i, 'Invalid gallery post ID').safeParse(req.params.id);
    if (!parsedId.success) throw new AppError(400, parsedId.error.issues[0].message);
    const parsed = galleryUpdateSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    const post = await galleryPosts.findById(parsedId.data);
    if (!post || !isGalleryPostOwner(post, req.user._id)) throw new AppError(404, 'Gallery post not found');
    if (parsed.data.caption !== undefined) post.caption = parsed.data.caption;
    if (parsed.data.media) {
      post.media = parsed.data.media;
      post.mediaUrl = parsed.data.media[0].mediaUrl;
      post.mediaType = parsed.data.media[0].mediaType;
      post.thumbnailUrl = parsed.data.media[0].thumbnailUrl;
    }
    await post.save();
    await post.populate('member', 'name picture');
    res.json(post);
  });

  router.delete('/:id', async (req, res) => {
    const parsedId = z.string().regex(/^[\da-f]{24}$/i, 'Invalid gallery post ID').safeParse(req.params.id);
    if (!parsedId.success) throw new AppError(400, parsedId.error.issues[0].message);
    const post = await galleryPosts.findById(parsedId.data);
    if (!post || !isGalleryPostOwner(post, req.user._id)) throw new AppError(404, 'Gallery post not found');
    await post.deleteOne();
    res.status(204).end();
  });

  return router;
}
