// Must fail: an ambient pedestrian module importing the vehicle layer (linted as
// src/features/playback/layers/pedestrian-layer.ts).
import { createVehicleLayer } from './vehicle-layer';
export const result = createVehicleLayer;
