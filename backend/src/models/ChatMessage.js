import mongoose from 'mongoose';

const mediaSchema = new mongoose.Schema({
  mediaUrl: { type: String, required: true },
  mediaType: { type: String, enum: ['image', 'video'], required: true },
  thumbnailUrl: String,
}, { _id: false });

const pollOptionSchema = new mongoose.Schema({
  id: { type: String, required: true },
  text: { type: String, required: true, maxlength: 80 },
}, { _id: false });

const pollSchema = new mongoose.Schema({
  question: { type: String, required: true, maxlength: 160 },
  options: { type: [pollOptionSchema], required: true },
  allowMultiple: { type: Boolean, default: false },
  votes: { type: Map, of: [String], default: () => new Map() },
  closedAt: Date,
}, { _id: false });

const replySchema = new mongoose.Schema({
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage', required: true },
  memberName: { type: String, required: true },
  text: { type: String, default: '' },
  hasMedia: { type: Boolean, default: false },
}, { _id: false });

const readReceiptSchema = new mongoose.Schema({
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  readAt: { type: Date, required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['text', 'poll'], default: 'text' },
  text: { type: String, trim: true, maxlength: 2000, default: '' },
  media: { type: [mediaSchema], default: [] },
  poll: { type: pollSchema, default: undefined },
  replyTo: { type: replySchema, default: undefined },
  reactions: { type: Map, of: String, default: () => new Map() },
  readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  readReceipts: { type: [readReceiptSchema], default: [] },
  hiddenFor: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  deletedAt: Date,
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

export default mongoose.model('ChatMessage', schema);
