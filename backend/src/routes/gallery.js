import { Router } from 'express';
import { z } from 'zod';
import GalleryPost from '../models/GalleryPost.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';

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

const PAGE_SIZE = 24;

export function createGalleryRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => {
    let filter = {};
    if (req.query.before !== undefined) {
      const parsed = z.string().regex(/^[\da-f]{24}$/i, 'Invalid gallery cursor').safeParse(req.query.before);
      if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
      filter = { _id: { $lt: parsed.data } };
    }

    const records = await GalleryPost.find(filter)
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
    const post = await GalleryPost.create({ ...parsed.data, member: req.user._id });
    await post.populate('member', 'name picture');
    res.status(201).json(post);
  });

  return router;
}
