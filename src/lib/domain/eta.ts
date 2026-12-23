export const EARTH_RADIUS_KM = 6371;
export const DEFAULT_ETA_SPEED_KMPH = 20;

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface DeliveryEta {
  etaMinutes: number;
  prepMinutes: number;
  travelMinutes: number;
  distanceKm: number;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function getEtaSpeedKmph(override?: number): number {
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return override;
  }
  const envVal = Number(process.env.ETA_SPEED_KMPH);
  if (Number.isFinite(envVal) && envVal > 0) {
    return envVal;
  }
  return DEFAULT_ETA_SPEED_KMPH;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  if (lat1 === lat2 && lng1 === lng2) return 0;

  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const rLat1 = toRadians(lat1);
  const rLat2 = toRadians(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) *
      Math.cos(rLat2) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_KM * c;
}

export function calculateTravelMinutes(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  speedKmph?: number
): number {
  const km = haversineKm(fromLat, fromLng, toLat, toLng);
  if (km === 0) return 0;
  return Math.ceil((km / getEtaSpeedKmph(speedKmph)) * 60);
}

export function calculateDeliveryEta(
  prepMinutesList: readonly number[],
  restaurantCoords: Coordinates,
  userCoords: Coordinates,
  speedKmph?: number
): DeliveryEta {
  const prepMinutes =
    prepMinutesList.length > 0 ? Math.max(...prepMinutesList) : 0;
  const rawKm = haversineKm(
    restaurantCoords.lat,
    restaurantCoords.lng,
    userCoords.lat,
    userCoords.lng
  );
  const speed = getEtaSpeedKmph(speedKmph);
  const travelMinutes = rawKm === 0 ? 0 : Math.ceil((rawKm / speed) * 60);
  const distanceKm = Math.round(rawKm * 100) / 100;

  return {
    etaMinutes: prepMinutes + travelMinutes,
    prepMinutes,
    travelMinutes,
    distanceKm,
  };
}
