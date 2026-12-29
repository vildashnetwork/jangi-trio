import mongoose from 'mongoose';

const drawResultSchema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  position: { type: Number, required: true, min: 1 },
  drawnAt: { type: Date, required: true },
  attempts: { type: Number, required: true, min: 1, max: 2, default: 1 },
  finalized: { type: Boolean, default: false },
  finalizedAt: Date,
}, { _id: false });

const drawHistorySchema = new mongoose.Schema({
  resetAt: { type: Date, required: true },
  resetBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  results: [drawResultSchema],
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
  drawRulesVersion: { type: Number, default: 1 },
  drawHistory: [drawHistorySchema],
  settings: {
    allowPlanChangesAfterStart: { type: Boolean, default: false },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

export default mongoose.model('JangiCycle', schema);
