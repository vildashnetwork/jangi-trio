import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, sparse: true },
  type: { type: String, enum: ['individual', 'collective', 'assistance'], required: true },
  balance: { type: Number, default: 0, min: 0 },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

schema.index({ type: 1, member: 1 }, { unique: true });
export default mongoose.model('SavingsAccount', schema);
