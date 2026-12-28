import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  codeHash: { type: String, required: true, unique: true },
  stateHash: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { versionKey: false });

export default mongoose.model('GoogleLoginCode', schema);
