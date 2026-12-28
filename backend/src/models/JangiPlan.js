import mongoose from 'mongoose';

const positiveInt = { type: Number, required: true, min: 1,
  validate: { validator: Number.isInteger, message: '{PATH} must be a whole number' } };

// Admin-configurable. Amounts are integer FCFA.
const schema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  monthlyAmount: positiveInt,
  durationMonths: positiveInt,
  payoutEveryMonths: positiveInt,
}, { timestamps: true });

schema.virtual('totalContribution').get(function () {
  return this.monthlyAmount * this.durationMonths;
});

export default mongoose.model('JangiPlan', schema);
