/**
 * The OpenStreetMap Foundation's public Nominatim service, and the one
 * fetch every GeoTagr editor uses to reach it.
 *
 * The usage policy allows one request per second from a client. Pacing
 * lives here, at the single place requests leave, so a forward lookup's
 * retries, the classic metabox and the QuickPostr chip all share it.
 */
export const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';

/** Minimum spacing between Nominatim requests, from the usage policy. */
export const NOMINATIM_INTERVAL_MS = 1000;

// The earliest time the next request may leave. Shared by the whole page.
let nextSlot = 0;

/**
 * Fetch a Nominatim URL no sooner than a second after the previous one.
 *
 * The slot is reserved when the call is made, so calls made together are
 * spaced out rather than sent at once. A call that may go now is sent
 * synchronously.
 *
 * Browsers refuse to set User-Agent, so none is sent; Nominatim identifies
 * browser clients by the Referer the browser adds.
 *
 * @param {string} url Nominatim URL.
 * @return {Promise<Response>} The fetch response.
 */
export function nominatimFetch(url) {
	const now = Date.now();
	const at = Math.max(now, nextSlot);
	nextSlot = at + NOMINATIM_INTERVAL_MS;
	if (at === now) {
		return fetch(url);
	}
	return new Promise((resolve) => setTimeout(resolve, at - now)).then(() =>
		fetch(url)
	);
}

/**
 * Forget the reserved slot. Tests only.
 */
export function resetNominatimPacing() {
	nextSlot = 0;
}
