import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  plan: { type: mongoose.Schema.Types.ObjectId, ref: 'JangiPlan' },
  dateJoined: { type: Date, default: Date.now },
  status: { type: String, enum: ['pending', 'approved', 'suspended'], default: 'pending' },
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
}, { timestamps: true });

export default mongoose.model('Membership', schema);
