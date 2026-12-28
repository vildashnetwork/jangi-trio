import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  durationMonths: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['planned', 'active', 'completed', 'cancelled'], default: 'planned', index: true },
  settings: {
    allowPlanChangesAfterStart: { type: Boolean, default: false },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

export default mongoose.model('JangiCycle', schema);
