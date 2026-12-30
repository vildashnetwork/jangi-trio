import mongoose from 'mongoose';

const mediaSchema = new mongoose.Schema({
  mediaUrl: { type: String, required: true },
  mediaType: { type: String, enum: ['image', 'video'], required: true },
  thumbnailUrl: String,
}, { _id: false });

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  mediaUrl: { type: String, required: true },
  mediaType: { type: String, enum: ['image', 'video'], required: true },
  thumbnailUrl: String,
  media: { type: [mediaSchema], default: undefined },
  audioUrl: String,
  audioTitle: { type: String, maxlength: 120 },
  caption: { type: String, trim: true, maxlength: 500, default: '' },
  isPublicBanner: { type: Boolean, default: false },
}, { timestamps: true });

export default mongoose.model('GalleryPost', schema);
