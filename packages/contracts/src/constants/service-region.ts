// Service region (Requirement 2.5): `[minLon, minLat, maxLon, maxLat]` in WGS84.
// Covers the Tijuana municipality and the San Ysidro / El Chaparral crossing.
// Provisional: to be checked against the INEGI municipal boundary. A
// `[latitude, longitude]` swap of any Tijuana position puts "longitude" near
// 32.5, outside this box.

export const SERVICE_REGION_BBOX_WGS84 = Object.freeze([-117.13, 32.27, -116.55, 32.58] as const);
