import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  googleSubject: { type: String, unique: true, sparse: true },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  name: { type: String, required: true, trim: true },
  passwordHash: { type: String, select: false },
  passwordResetTokenHash: { type: String, select: false },
  passwordResetExpiresAt: { type: Date, select: false },
  authVersion: { type: Number, default: 0 },
  picture: String,
  lastSeenAt: Date,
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
}, { timestamps: true, autoIndex: false });

export default mongoose.model('User', schema);
