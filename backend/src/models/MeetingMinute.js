import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  content: { type: String, required: true, maxlength: 100000 },
  rawTranscript: { type: String, default: '', maxlength: 100000 },
  summary: { type: String, default: '', maxlength: 12000 },
}, { timestamps: true });

schema.index({ author: 1, updatedAt: -1 });

export default mongoose.model('MeetingMinute', schema);
