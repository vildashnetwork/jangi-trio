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

export const galleryPostSchema = z.object({
  mediaUrl: cloudinaryUrl,
  mediaType: z.enum(['image', 'video']),
  thumbnailUrl: cloudinaryUrl.optional(),
  caption: z.string().trim().max(500).default(''),
}).strict();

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
