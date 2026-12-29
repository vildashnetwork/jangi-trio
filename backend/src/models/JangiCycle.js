import mongoose from 'mongoose';

const drawResultSchema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  position: { type: Number, required: true, min: 1 },
  drawnAt: { type: Date, required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  durationMonths: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['planned', 'active', 'completed', 'cancelled'], default: 'planned', index: true },
  participants: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  rosterLockedAt: Date,
  drawResults: [drawResultSchema],
  settings: {
    allowPlanChangesAfterStart: { type: Boolean, default: false },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

export default mongoose.model('JangiCycle', schema);
