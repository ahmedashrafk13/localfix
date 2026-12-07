import mongoose from 'mongoose';

/**
 * The provider's last known position while they are on the way to a job (one document per job).
 * It exists only between "on the way" and "arrived"; it is deleted as soon as the provider arrives,
 * and expires by itself an hour after the last update, so no location history is kept.
 */
const liveLocationSchema = new mongoose.Schema(
  {
    request: { type: mongoose.Schema.Types.ObjectId, ref: 'ServiceRequest', required: true, unique: true },
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    accuracy: Number,
    heading: Number,
    speed: Number,
    at: { type: Date, required: true },
    // Road ETA from OSRM, refreshed every ~30 s or after the provider has moved a few hundred metres.
    etaMin: Number,
    distanceKm: Number,
    etaSource: { type: String, enum: ['osrm', 'estimate'] },
    route: { type: [[Number]], default: undefined },
    routeFrom: { lat: Number, lng: Number },
    straightKmAtRoute: Number,
    etaAt: Date,
    nearNotified: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false }
);

liveLocationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LiveLocation = mongoose.model('LiveLocation', liveLocationSchema);
