import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  mediaUrl: { type: String, required: true },
  mediaType: { type: String, enum: ['image', 'video'], required: true },
  thumbnailUrl: String,
  caption: { type: String, trim: true, maxlength: 500, default: '' },
}, { timestamps: true });

schema.index({ createdAt: -1, _id: -1 });

export default mongoose.model('GalleryPost', schema);
