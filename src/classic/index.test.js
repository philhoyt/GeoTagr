/**
 * Unit tests for the classic editor metabox script.
 *
 * Pins what each button writes into the four fields, what it announces, and
 * the busy state that keeps a second lookup from starting.
 */
import { speak } from '@wordpress/a11y';
import { geocodeForward, geocodeReverse } from '../geocoding';

jest.mock('@wordpress/a11y', () => ({ speak: jest.fn() }));
jest.mock('../geocoding', () => ({
	geocodeForward: jest.fn(),
	geocodeReverse: jest.fn(),
}));

const MARKUP = `
	<input id="geo_tagr_address" value="">
	<button type="button" id="geo-tagr-use-location">Use my location</button>
	<button type="button" id="geo-tagr-search-address">Search on Address</button>
	<span id="geo-tagr-location-error" role="alert"></span>
	<input id="geo_tagr_lat" value="">
	<input id="geo_tagr_lng" value="">
	<input id="geo_tagr_place" value="">
`;

const el = (id) => document.getElementById(id);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// The script binds to fresh markup on DOMContentLoaded; capture that
// callback so each test can run it against its own copy of the fields.
let init;

beforeAll(() => {
	const spy = jest
		.spyOn(document, 'addEventListener')
		.mockImplementation((type, callback) => {
			init = callback;
		});
	require('./index');
	spy.mockRestore();
});

beforeEach(() => {
	document.body.innerHTML = MARKUP;
	init();
	speak.mockClear();
	geocodeForward.mockReset();
	geocodeReverse.mockReset();
});

afterEach(() => {
	delete navigator.geolocation;
});

describe('Search on Address', () => {
	it('asks for an address when the field is empty', () => {
		el('geo-tagr-search-address').click();
		expect(el('geo-tagr-location-error').textContent).toBe(
			'Enter an address to search.'
		);
		// The span is role="alert"; a speak() too would read it twice.
		expect(speak).not.toHaveBeenCalled();
		expect(geocodeForward).not.toHaveBeenCalled();
	});

	it('fills every field and announces the result', async () => {
		geocodeForward.mockResolvedValue({
			lat: 41.5,
			lng: -81.7,
			name: 'Cafe',
			address: '1 Main St',
		});
		el('geo_tagr_address').value = ' 1 main ';

		el('geo-tagr-search-address').click();
		expect(el('geo-tagr-search-address').textContent).toBe('Searching…');
		expect(
			el('geo-tagr-search-address').getAttribute('aria-disabled')
		).toBe('true');
		expect(el('geo-tagr-use-location').getAttribute('aria-busy')).toBe(
			'true'
		);

		// A second click while busy starts nothing.
		el('geo-tagr-search-address').click();
		el('geo-tagr-use-location').click();
		await flush();

		expect(geocodeForward).toHaveBeenCalledTimes(1);
		expect(geocodeForward).toHaveBeenCalledWith('1 main');
		expect(el('geo_tagr_lat').value).toBe('41.5');
		expect(el('geo_tagr_lng').value).toBe('-81.7');
		expect(el('geo_tagr_place').value).toBe('Cafe');
		expect(el('geo_tagr_address').value).toBe('1 Main St');
		expect(speak).toHaveBeenCalledWith('Location found: Cafe');
		expect(el('geo-tagr-search-address').textContent).toBe(
			'Search on Address'
		);
		expect(
			el('geo-tagr-search-address').getAttribute('aria-disabled')
		).toBe('false');
	});

	it('reports no result and a failed lookup', async () => {
		el('geo_tagr_address').value = 'nowhere';
		geocodeForward.mockResolvedValue(null);
		el('geo-tagr-search-address').click();
		await flush();
		expect(el('geo-tagr-location-error').textContent).toBe(
			'No results found for that address.'
		);

		geocodeForward.mockRejectedValue(new Error('x'));
		el('geo-tagr-search-address').click();
		await flush();
		expect(el('geo-tagr-location-error').textContent).toBe(
			'Address lookup failed. Please try again.'
		);
		expect(el('geo_tagr_lat').value).toBe('');
	});
});

describe('Use my location', () => {
	it('explains a browser without geolocation', () => {
		el('geo-tagr-use-location').click();
		expect(el('geo-tagr-location-error').textContent).toBe(
			'Geolocation is not supported by your browser.'
		);
	});

	it('writes the position, rounded, then the reverse-geocoded names', async () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve) =>
				resolve({ coords: { latitude: 41.1234567, longitude: -81.5 } }),
		};
		geocodeReverse.mockResolvedValue({ name: '', address: 'Main St' });

		el('geo-tagr-use-location').click();
		expect(el('geo-tagr-use-location').textContent).toBe('Detecting…');
		await flush();

		expect(geocodeReverse).toHaveBeenCalledWith(41.12346, -81.5);
		expect(el('geo_tagr_lat').value).toBe('41.12346');
		expect(el('geo_tagr_lng').value).toBe('-81.5');
		expect(el('geo_tagr_place').value).toBe('');
		expect(el('geo_tagr_address').value).toBe('Main St');
		expect(speak).toHaveBeenCalledWith('Location found: Main St');
		expect(el('geo-tagr-use-location').textContent).toBe('Use my location');
	});

	it('says so when the point has no place name', async () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve) =>
				resolve({ coords: { latitude: 1, longitude: 2 } }),
		};
		geocodeReverse.mockResolvedValue(null);

		el('geo-tagr-use-location').click();
		await flush();

		expect(el('geo_tagr_lat').value).toBe('1');
		expect(speak).toHaveBeenCalledWith(
			'Coordinates set. No place name found.'
		);
	});

	it('keeps the position when reverse geocoding fails', async () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve) =>
				resolve({ coords: { latitude: 1, longitude: 2 } }),
		};
		geocodeReverse.mockRejectedValue(new Error('x'));

		el('geo-tagr-use-location').click();
		await flush();

		expect(el('geo_tagr_lat').value).toBe('1');
		expect(el('geo-tagr-location-error').textContent).toBe(
			'Could not look up this point. Enter the place name and address by hand.'
		);
		expect(el('geo-tagr-use-location').getAttribute('aria-disabled')).toBe(
			'false'
		);
	});

	it('shows a translated geolocation error, never the browser message', () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve, reject) =>
				reject({ code: 1, message: 'User denied Geolocation' }),
		};
		el('geo-tagr-use-location').click();
		expect(el('geo-tagr-location-error').textContent).toBe(
			'Location permission denied.'
		);
		expect(el('geo-tagr-use-location').textContent).toBe('Use my location');
	});
});
