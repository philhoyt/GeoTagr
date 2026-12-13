/**
 * Coordinate limits and stored precision, shared by every editor.
 *
 * GeoTagr\Meta::MAX_LAT, MAX_LNG and STORED_PRECISION on the PHP side,
 * which rounds again on save.
 */

/** Largest absolute latitude, in degrees. */
export const MAX_LAT = 90;

/** Largest absolute longitude, in degrees. */
export const MAX_LNG = 180;

/** Stored precision: 5 decimals ≈ 1 m, more than the taxonomy's 4 needs. */
const COORD_PRECISION = 1e5;

/**
 * Round a coordinate to the stored precision.
 *
 * A device fix carries more digits than a location needs; dropping them
 * keeps an author's exact position out of the post.
 *
 * @param {number} value Degrees.
 * @return {number} Rounded degrees.
 */
export function roundCoord(value) {
	return Math.round(value * COORD_PRECISION) / COORD_PRECISION;
}
