import { z } from 'zod';

const cloudinaryUrl = z.string().url().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
}, 'Media must be hosted on Cloudinary');

export const chatMessageInputSchema = z.object({
  text: z.string().trim().max(2000).default(''),
  media: z.array(z.object({
    mediaUrl: cloudinaryUrl,
    mediaType: z.enum(['image', 'video']),
    thumbnailUrl: cloudinaryUrl.optional(),
  }).strict()).max(5).default([]),
}).strict().refine((message) => message.text.length > 0 || message.media.length > 0, {
  message: 'A message needs text or media',
});
