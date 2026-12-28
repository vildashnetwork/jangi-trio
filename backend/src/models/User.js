import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  googleSubject: { type: String, required: true, unique: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  name: { type: String, required: true, trim: true },
  picture: String,
  phone: { type: String, trim: true },
  status: { type: String, enum: ['pending', 'approved', 'suspended'], default: 'pending', index: true },
  roles: [{ type: String, enum: ['ordinary_member', 'minutes_secretary', 'financial_keeper', 'custodian_admin', 'president_admin'] }],
  permissions: [{ type: String }],
  notificationPreferences: {
    contributions: { type: Boolean, default: true },
    payouts: { type: Boolean, default: true },
    meetings: { type: Boolean, default: true },
    savings: { type: Boolean, default: true },
  },
  biometricEnabled: { type: Boolean, default: false },
}, { timestamps: true });

export default mongoose.model('User', schema);
