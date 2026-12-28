import mongoose from 'mongoose';

const resultSchema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  position: { type: Number, required: true, min: 1 },
  expectedPayoutDate: Date,
}, { _id: false });

const schema = new mongoose.Schema({
  cycle: { type: mongoose.Schema.Types.ObjectId, ref: 'JangiCycle', required: true, index: true },
  name: { type: String, required: true },
  eligibleMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
  results: [resultSchema],
  status: { type: String, enum: ['draft', 'conducted', 'published', 'locked'], default: 'draft' },
  randomSeedHash: String,
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  lockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  lockedAt: Date,
}, { timestamps: true });

schema.index({ cycle: 1, 'results.member': 1 });
export default mongoose.model('Ballot', schema);
