export const MAX_DISTANCE_METRES = 200;

/** Haversine distance between two coordinates, in metres */
export function distanceInMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const a =
        Math.sin(rad(lat2 - lat1) / 2) ** 2 +
        Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(a));
}