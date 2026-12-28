import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  requestedAmount: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger } },
  reason: { type: String, required: true, trim: true },
  explanation: { type: String, required: true, trim: true },
  evidenceUrls: [String],
  status: { type: String, enum: ['submitted', 'approved', 'rejected', 'disbursed'], default: 'submitted', index: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewNote: String,
  disbursedAt: Date,
  disbursementReference: String,
}, { timestamps: true });

export default mongoose.model('AssistanceRequest', schema);
