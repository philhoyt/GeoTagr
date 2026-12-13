/**
 * Unit tests for the provider-aware geocoding module.
 */

import {
	config,
	createGeocoder,
	geocodeForward,
	geocodeReverse,
	geocodeSearch,
} from './geocoding';

// Pacing has its own tests (nominatim.test.js); here every call goes at once.
jest.mock('./nominatim', () => ({
	...jest.requireActual('./nominatim'),
	nominatimFetch: (url) => global.fetch(url),
}));

function mockFetch(responses) {
	const calls = [];
	global.fetch = jest.fn((url) => {
		calls.push(String(url));
		const body = responses.shift();
		return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
	});
	return calls;
}

describe('config()', () => {
	afterEach(() => {
		delete window.geoTagrData;
	});

	it('defaults to nominatim when nothing is configured', () => {
		expect(config().provider).toBe('nominatim');
	});

	it('uses google when the server reports a saved key, even with no browser key', () => {
		window.geoTagrData = {
			geocodingProvider: 'google',
			geocodingApiKey: '',
			geocodingHasKey: true,
		};
		expect(config().provider).toBe('google');
	});

	it('falls back to nominatim for google without a saved key', () => {
		window.geoTagrData = {
			geocodingProvider: 'google',
			geocodingApiKey: '',
			geocodingHasKey: false,
		};
		expect(config().provider).toBe('nominatim');
	});

	it('falls back to nominatim for a saved mapbox setting (removed provider)', () => {
		window.geoTagrData = {
			geocodingProvider: 'mapbox',
			geocodingApiKey: 'pk.test',
			geocodingHasKey: true,
		};
		expect(config()).toEqual({ provider: 'nominatim' });
	});
});

describe('google proxy routing', () => {
	beforeEach(() => {
		window.geoTagrData = {
			geocodingProvider: 'google',
			geocodingApiKey: '',
			geocodingHasKey: true,
			proxyUrl: 'https://example.test/wp-json/geotagr/v1/geocode',
			nonce: 'abc',
		};
	});

	afterEach(() => {
		delete window.geoTagrData;
		delete global.fetch;
	});

	it('forward: calls the proxy and unwraps the first result', async () => {
		const calls = mockFetch([
			[
				{ lat: 41.5, lng: -81.7, name: 'Place', address: 'Addr' },
				{ lat: 1, lng: 2, name: 'Other', address: 'Other' },
			],
		]);
		const result = await geocodeForward('  Cleveland   Ohio ');
		expect(calls[0]).toContain('/wp-json/geotagr/v1/geocode');
		expect(calls[0]).toContain('type=forward');
		expect(calls[0]).toContain('query=Cleveland+Ohio');
		expect(result).toEqual({
			lat: 41.5,
			lng: -81.7,
			name: 'Place',
			address: 'Addr',
		});
	});

	it('forward: returns null for an empty result set', async () => {
		mockFetch([{ results: [], google_status: 'ZERO_RESULTS' }]);
		expect(await geocodeForward('nowhere')).toBeNull();
	});

	it('reverse: rejects on an error response instead of returning it as a place', async () => {
		global.fetch = jest.fn(() =>
			Promise.resolve({
				ok: false,
				status: 403,
				statusText: 'Forbidden',
				json: () =>
					Promise.resolve({
						code: 'rest_cookie_invalid_nonce',
						message: 'Cookie check failed',
						data: { status: 403 },
					}),
			})
		);
		await expect(geocodeReverse(41.5, -81.7)).rejects.toThrow(
			'Cookie check failed'
		);
	});

	it('forward: rejects on an upstream 502', async () => {
		global.fetch = jest.fn(() =>
			Promise.resolve({
				ok: false,
				status: 502,
				statusText: 'Bad Gateway',
				json: () => Promise.reject(new SyntaxError('not JSON')),
			})
		);
		await expect(geocodeForward('anywhere')).rejects.toThrow('Bad Gateway');
	});

	it('reverse: passes lat/lng to the proxy', async () => {
		const calls = mockFetch([
			{ lat: 41.5, lng: -81.7, name: 'POI', address: 'Addr' },
		]);
		const result = await geocodeReverse(41.5, -81.7);
		expect(calls[0]).toContain('type=reverse');
		expect(calls[0]).toContain('lat=41.5');
		expect(result.name).toBe('POI');
	});
});

describe('nominatim', () => {
	afterEach(() => {
		delete window.geoTagrData;
		delete global.fetch;
	});

	it('retries without a unit number when the first search is empty', async () => {
		const calls = mockFetch([
			[],
			[
				{
					lat: '41.1',
					lon: '-81.1',
					name: 'Shop',
					display_name: '1 Main St',
				},
			],
		]);
		const result = await geocodeForward('1 Main St Suite 200');
		expect(calls).toHaveLength(2);
		expect(calls[1]).toContain('q=1%20Main%20St');
		expect(calls[1]).not.toContain('Suite');
		expect(result).toEqual({
			lat: 41.1,
			lng: -81.1,
			name: 'Shop',
			address: '1 Main St',
		});
	});

	it('reverse: drops highway names', async () => {
		mockFetch([
			{ name: 'I-90', category: 'highway', display_name: 'I-90, Ohio' },
		]);
		const result = await geocodeReverse(41, -81);
		expect(result).toEqual({
			lat: 41,
			lng: -81,
			name: '',
			address: 'I-90, Ohio',
		});
	});
});

describe('geocodeSearch()', () => {
	afterEach(() => {
		delete window.geoTagrData;
		delete global.fetch;
	});

	function respondWith(status, body) {
		const calls = [];
		global.fetch = jest.fn((url) => {
			calls.push(String(url));
			return Promise.resolve({
				ok: status >= 200 && status < 300,
				status,
				statusText: `HTTP ${status}`,
				json: () => Promise.resolve(body),
			});
		});
		return calls;
	}

	it('nominatim: asks for five results in one request and maps them', async () => {
		const calls = respondWith(200, [
			{
				lat: '41.48',
				lon: '-81.70',
				name: 'West Side Market',
				display_name: 'West Side Market, Cleveland, Ohio',
			},
			{ lat: '1', lon: '2', name: '', display_name: 'Lorain Ave, Ohio' },
		]);
		const results = await geocodeSearch('West Side  Market');
		expect(calls).toHaveLength(1);
		expect(calls[0]).toContain('limit=5');
		expect(calls[0]).toContain('q=West%20Side%20Market');
		expect(results).toEqual([
			{
				lat: 41.48,
				lng: -81.7,
				name: 'West Side Market',
				address: 'West Side Market, Cleveland, Ohio',
			},
			{ lat: 1, lng: 2, name: 'Lorain Ave', address: 'Lorain Ave, Ohio' },
		]);
	});

	it('nominatim: does not retry without a unit number', async () => {
		const calls = respondWith(200, []);
		expect(await geocodeSearch('1 Main St Suite 200')).toEqual([]);
		expect(calls).toHaveLength(1);
	});

	it.each([429, 500])('nominatim: rejects on HTTP %i', async (status) => {
		respondWith(status, { error: 'nope' });
		await expect(geocodeSearch('x')).rejects.toThrow();
	});

	it('nominatim: rejects on a non-array body', async () => {
		respondWith(200, { error: 'Unable to geocode' });
		await expect(geocodeSearch('x')).rejects.toThrow();
	});

	describe('google', () => {
		beforeEach(() => {
			window.geoTagrData = {
				geocodingProvider: 'google',
				geocodingHasKey: true,
				proxyUrl: 'https://example.test/wp-json/geotagr/v1/geocode',
				nonce: 'abc',
			};
		});

		it('returns the proxy array', async () => {
			const calls = respondWith(200, [
				{ lat: 1, lng: 2, name: 'A', address: 'A st' },
			]);
			expect(await geocodeSearch('a')).toEqual([
				{ lat: 1, lng: 2, name: 'A', address: 'A st' },
			]);
			expect(calls[0]).toContain('type=forward');
		});

		it('maps the ZERO_RESULTS object to an empty list', async () => {
			respondWith(200, { results: [], google_status: 'ZERO_RESULTS' });
			expect(await geocodeSearch('nowhere')).toEqual([]);
		});

		it('rejects on an error body', async () => {
			respondWith(502, { message: 'Upstream failed' });
			await expect(geocodeSearch('a')).rejects.toThrow('Upstream failed');
		});
	});

	it('uses nominatim for google without a saved key', async () => {
		window.geoTagrData = {
			geocodingProvider: 'google',
			geocodingHasKey: false,
		};
		const calls = respondWith(200, []);
		await geocodeSearch('a');
		expect(calls[0]).toContain('nominatim.openstreetmap.org/search');
	});
});

describe('createGeocoder()', () => {
	const PROXY = 'https://example.test/wp-json/geotagr/v1/geocode';

	function respond(status, body) {
		const calls = [];
		global.fetch = jest.fn((url, options) => {
			calls.push({ url: String(url), options });
			return Promise.resolve({
				ok: status >= 200 && status < 300,
				status,
				statusText: 'Error',
				json: () => Promise.resolve(body),
			});
		});
		return calls;
	}

	afterEach(() => {
		delete global.fetch;
	});

	it('uses Nominatim unless Google has a proxy URL', () => {
		expect(createGeocoder().usesNominatim).toBe(true);
		expect(createGeocoder({ provider: 'google' }).usesNominatim).toBe(true);
		expect(
			createGeocoder({ provider: 'google', proxyUrl: PROXY })
				.usesNominatim
		).toBe(false);
	});

	it('takes its settings as given, not from window.geoTagrData', async () => {
		const calls = respond(200, []);
		await createGeocoder({
			provider: 'google',
			proxyUrl: PROXY,
			nonce: 'n1',
		}).search('cafe', { lat: 41, lng: -81 });

		expect(calls[0].url).toBe(
			`${PROXY}?type=forward&query=cafe&lat=41&lng=-81`
		);
		expect(calls[0].options).toEqual({ headers: { 'X-WP-Nonce': 'n1' } });
	});

	it('keeps the asked-for point on a Google reverse lookup', async () => {
		respond(200, {
			lat: 41.50001,
			lng: -81.7,
			name: 'Cafe',
			address: '1 Main St',
		});
		const geocoder = createGeocoder({
			provider: 'google',
			proxyUrl: PROXY,
		});

		expect(await geocoder.reverse(41.5, -81.7)).toEqual({
			lat: 41.5,
			lng: -81.7,
			name: 'Cafe',
			address: '1 Main St',
		});
	});

	it('rejects a Nominatim error status instead of reading it as a place', async () => {
		respond(403, { error: 'Access blocked' });
		const geocoder = createGeocoder();

		await expect(geocoder.reverse(1, 2)).rejects.toThrow();
		await expect(geocoder.forward('cafe')).rejects.toThrow();
	});
});
