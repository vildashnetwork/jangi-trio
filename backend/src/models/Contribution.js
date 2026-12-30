import mongoose from 'mongoose';

const positiveInt = { type: Number, required: true, min: 0,
  validate: { validator: Number.isInteger, message: '{PATH} must be a whole FCFA amount' } };

const schema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  cycle: { type: mongoose.Schema.Types.ObjectId, ref: 'JangiCycle', required: true, index: true },
  month: { type: Date, required: true },
  dueDate: Date,
  dueReminderSentAt: Date,
  expectedAmount: positiveInt,
  amountPaid: { ...positiveInt, default: 0 },
  lateFeeAmount: { ...positiveInt, default: 0 },
  lateFeePaid: { ...positiveInt, default: 0 },
  paymentReference: { type: String, trim: true },
  paymentDate: Date,
  evidenceUrl: String,
  status: { type: String, enum: ['pending', 'submitted', 'confirmed', 'rejected', 'overdue'], default: 'pending', index: true },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  verifiedAt: Date,
  rejectionReason: String,
  adminNote: String,
}, { timestamps: true });

schema.index({ member: 1, cycle: 1, month: 1 }, { unique: true });

export default mongoose.model('Contribution', schema);
