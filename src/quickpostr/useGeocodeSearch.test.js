/**
 * Unit tests for the QuickPostr chip's search hook.
 *
 * search() maps Google proxy or Nominatim results to { lat, lng, place,
 * address }, spaces requests at least a second apart, and empties the list
 * on failure; hasSearched turns true only once a search completes.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import useGeocodeSearch from './useGeocodeSearch';
import { resetNominatimPacing } from '../nominatim';

global.IS_REACT_ACT_ENVIRONMENT = true;

const PROXY = 'https://example.test/wp-json/geotagr/v1/geocode';

function renderHook(geocoding) {
	const result = {};
	function Harness() {
		Object.assign(result, useGeocodeSearch(geocoding));
		return null;
	}
	const root = createRoot(document.createElement('div'));
	act(() => root.render(<Harness />));
	return { result, unmount: () => act(() => root.unmount()) };
}

function mockFetch(...bodies) {
	global.fetch = jest.fn(() =>
		Promise.resolve({
			ok: true,
			json: () => Promise.resolve(bodies.shift()),
		})
	);
}

/**
 * Start a search and let its timer and fetch settle.
 *
 * @param {Object}      result Hook result.
 * @param {string}      query  Query.
 * @param {Object|null} bias   Optional bias.
 */
async function runSearch(result, query, bias = null) {
	act(() => result.search(query, bias));
	await act(async () => {
		jest.runOnlyPendingTimers();
	});
}

beforeEach(() => {
	resetNominatimPacing();
	jest.useFakeTimers();
});

afterEach(() => {
	jest.useRealTimers();
	delete global.fetch;
});

describe('useGeocodeSearch().search()', () => {
	it('maps Nominatim results and asks for five', async () => {
		mockFetch([
			{
				lat: '41.5',
				lon: '-81.7',
				name: 'Cafe',
				display_name: 'Cafe, Main St, Cleveland',
			},
			{
				lat: '1',
				lon: '2',
				name: '',
				display_name: 'Main St, Cleveland',
			},
		]);
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		act(() => result.search('cafe'));
		expect(result.loading).toBe(true);
		expect(result.hasSearched).toBe(false);
		await act(async () => {
			jest.runOnlyPendingTimers();
		});

		expect(global.fetch.mock.calls[0][0]).toBe(
			'https://nominatim.openstreetmap.org/search?q=cafe&format=json&limit=5'
		);
		expect(result.results).toEqual([
			{
				lat: 41.5,
				lng: -81.7,
				place: 'Cafe',
				address: 'Cafe, Main St, Cleveland',
			},
			{ lat: 1, lng: 2, place: 'Main St', address: 'Main St, Cleveland' },
		]);
		expect(result.loading).toBe(false);
		expect(result.hasSearched).toBe(true);
		unmount();
	});

	it('routes google through the proxy with the bias and nonce', async () => {
		mockFetch(
			[{ lat: 41.5, lng: -81.7, name: 'Cafe', address: '1 Main St' }],
			{ lat: 3, lng: 4, name: '', address: '' }
		);
		const { result, unmount } = renderHook({
			provider: 'google',
			proxyUrl: PROXY,
			nonce: 'n1',
		});

		await runSearch(result, 'cafe', { lat: 41, lng: -81 });

		const [url, options] = global.fetch.mock.calls[0];
		expect(url).toBe(`${PROXY}?type=forward&query=cafe&lat=41&lng=-81`);
		expect(options).toEqual({ headers: { 'X-WP-Nonce': 'n1' } });
		expect(result.results).toEqual([
			{ lat: 41.5, lng: -81.7, place: 'Cafe', address: '1 Main St' },
		]);

		// A single object answer is wrapped; no bias leaves lat/lng off.
		await runSearch(result, 'x');
		expect(global.fetch.mock.calls[1][0]).toBe(
			`${PROXY}?type=forward&query=x`
		);
		expect(result.results).toEqual([
			{ lat: 3, lng: 4, place: '', address: '' },
		]);
		unmount();
	});

	it('treats a proxy error body as no results', async () => {
		mockFetch({ code: 'rest_forbidden', message: 'no' });
		const { result, unmount } = renderHook({
			provider: 'google',
			proxyUrl: PROXY,
		});

		await runSearch(result, 'cafe');

		expect(result.results).toEqual([]);
		expect(result.hasSearched).toBe(true);
		unmount();
	});

	it('empties the results when the request fails', async () => {
		global.fetch = jest.fn(() => Promise.reject(new Error('offline')));
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		await runSearch(result, 'cafe');

		expect(result.results).toEqual([]);
		expect(result.loading).toBe(false);
		expect(result.hasSearched).toBe(true);
		unmount();
	});

	it.each([
		['Nominatim', { provider: 'nominatim' }],
		[
			'the Google proxy',
			{ provider: 'google', proxyUrl: PROXY, nonce: 'n1' },
		],
	])(
		'marks a 502 from %s as failed, not as no results',
		async (_, config) => {
			global.fetch = jest.fn(() =>
				Promise.resolve({
					ok: false,
					status: 502,
					statusText: 'Bad Gateway',
					json: () => Promise.resolve({ code: 'geotagr_upstream' }),
				})
			);
			const { result, unmount } = renderHook(config);

			await runSearch(result, 'cafe');

			expect(result.results).toEqual([]);
			expect(result.failed).toBe(true);
			expect(result.hasSearched).toBe(true);

			mockFetch([]);
			await runSearch(result, 'cafe');
			expect(result.failed).toBe(false);
			unmount();
		}
	);

	it('waits out the minimum interval between requests', async () => {
		mockFetch([], []);
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		await runSearch(result, 'a');
		act(() => result.search('b'));
		expect(global.fetch).toHaveBeenCalledTimes(1);
		await act(async () => {
			jest.advanceTimersByTime(999);
		});
		expect(global.fetch).toHaveBeenCalledTimes(1);
		await act(async () => {
			jest.advanceTimersByTime(1);
		});
		expect(global.fetch).toHaveBeenCalledTimes(2);
		unmount();
	});

	it('a blank query and clearResults() reset the state without a request', async () => {
		mockFetch([{ lat: '1', lon: '2', name: 'A', display_name: 'A' }]);
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		await runSearch(result, 'a');
		expect(result.results).toHaveLength(1);

		act(() => result.search('   '));
		expect(result.results).toEqual([]);
		expect(result.hasSearched).toBe(false);

		act(() => result.search('b'));
		act(() => result.clearResults());
		await act(async () => {
			jest.runOnlyPendingTimers();
		});
		expect(global.fetch).toHaveBeenCalledTimes(1);
		expect(result.loading).toBe(false);
		expect(result.hasSearched).toBe(false);
		unmount();
	});
});
