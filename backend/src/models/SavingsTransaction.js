import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'SavingsAccount', required: true, index: true },
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['deposit', 'withdrawal', 'assistance_disbursement'], required: true },
  amount: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger } },
  reference: { type: String, trim: true },
  evidenceUrl: String,
  status: { type: String, enum: ['pending', 'confirmed', 'rejected'], default: 'confirmed' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewNote: String,
  note: String,
}, { timestamps: true });

export default mongoose.model('SavingsTransaction', schema);
