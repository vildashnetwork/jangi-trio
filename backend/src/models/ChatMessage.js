import mongoose from 'mongoose';

const mediaSchema = new mongoose.Schema({
  mediaUrl: { type: String, required: true },
  mediaType: { type: String, enum: ['image', 'video'], required: true },
  thumbnailUrl: String,
}, { _id: false });

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, trim: true, maxlength: 2000, default: '' },
  media: { type: [mediaSchema], default: [] },
}, { timestamps: true });

export default mongoose.model('ChatMessage', schema);
