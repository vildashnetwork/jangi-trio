import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  cycle: { type: mongoose.Schema.Types.ObjectId, ref: 'JangiCycle', required: true },
  ballot: { type: mongoose.Schema.Types.ObjectId, ref: 'Ballot' },
  position: { type: Number, required: true },
  amount: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger } },
  status: { type: String, enum: ['scheduled', 'approved', 'disbursed', 'cancelled'], default: 'scheduled' },
  scheduledDate: Date,
  recipientConfirmedAt: Date,
  recipientConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  disbursementReference: String,
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  disbursedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  disbursedAt: Date,
}, { timestamps: true });

schema.index({ cycle: 1, member: 1 }, { unique: true });
export default mongoose.model('Payout', schema);
