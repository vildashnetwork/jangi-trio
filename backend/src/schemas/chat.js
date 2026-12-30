import { z } from 'zod';

export const chatMessageIdSchema = z.string().regex(/^[\da-f]{24}$/i, 'Invalid chat message ID');

const cloudinaryUrl = z.string().url().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
}, 'Media must be hosted on Cloudinary');

const pollInputSchema = z.object({
  question: z.string().trim().min(1).max(160),
  options: z.array(z.string().trim().min(1).max(80)).min(2).max(10),
  allowMultiple: z.boolean().default(false),
}).strict().refine((poll) => new Set(poll.options.map((option) => option.toLocaleLowerCase('en'))).size === poll.options.length, {
  message: 'Poll options must be different',
  path: ['options'],
});

export const chatMessageInputSchema = z.object({
  type: z.enum(['text', 'poll']).default('text'),
  text: z.string().trim().max(2000).default(''),
  media: z.array(z.object({
    mediaUrl: cloudinaryUrl,
    mediaType: z.enum(['image', 'video']),
    thumbnailUrl: cloudinaryUrl.optional(),
  }).strict()).max(5).default([]),
  poll: pollInputSchema.optional(),
  replyToId: chatMessageIdSchema.optional(),
}).strict().refine((message) => (
  message.type === 'poll'
    ? Boolean(message.poll)
    : message.text.length > 0 || message.media.length > 0
), {
  message: 'A message needs text or media',
}).refine((message) => (
  message.type === 'poll'
    ? Boolean(message.poll) && message.text.length === 0 && message.media.length === 0
    : message.poll === undefined
), {
  message: 'Poll messages need poll options and cannot include text or media',
});

export const chatVoteSchema = z.object({
  messageId: chatMessageIdSchema,
  optionIds: z.array(z.string().min(1).max(64)).min(1).max(10),
}).strict().refine((vote) => new Set(vote.optionIds).size === vote.optionIds.length, {
  message: 'Choose each poll option only once',
});

export const chatReactionSchema = z.object({
  messageId: chatMessageIdSchema,
  emoji: z.enum(['❤️', '😂', '👍', '😮', '😢', '🙏']),
}).strict();
