import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  stateHash: { type: String, required: true, unique: true },
  nonce: { type: String, required: true },
  nonceHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { versionKey: false });

export default mongoose.model('GoogleOAuthAttempt', schema);
