import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  ticketId: { type: String, required: true, unique: true },
  token: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

schema.index({ createdAt: 1 });

export default mongoose.model('ExpoPushReceipt', schema);
