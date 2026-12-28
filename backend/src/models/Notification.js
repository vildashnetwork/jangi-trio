import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, required: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  data: mongoose.Schema.Types.Mixed,
  readAt: Date,
  pushSentAt: Date,
}, { timestamps: true });

export default mongoose.model('Notification', schema);
