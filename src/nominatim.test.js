/**
 * Unit tests for nominatimFetch(): one request per second, page-wide.
 */
import { nominatimFetch, resetNominatimPacing } from './nominatim';

beforeEach(() => {
	jest.useFakeTimers();
	resetNominatimPacing();
	global.fetch = jest.fn(() => Promise.resolve({ ok: true }));
});

afterEach(() => {
	jest.useRealTimers();
	delete global.fetch;
});

describe('nominatimFetch()', () => {
	it('sends the first request at once, without a User-Agent header', () => {
		nominatimFetch('https://nominatim.example/a');
		expect(global.fetch).toHaveBeenCalledWith(
			'https://nominatim.example/a'
		);
	});

	it('spaces requests made together a second apart, in order', async () => {
		nominatimFetch('a');
		nominatimFetch('b');
		nominatimFetch('c');
		expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['a']);

		await jest.advanceTimersByTimeAsync(999);
		expect(global.fetch).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['a', 'b']);
		await jest.advanceTimersByTimeAsync(1000);
		expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
			'a',
			'b',
			'c',
		]);
	});

	it('sends at once again after a quiet second', async () => {
		nominatimFetch('a');
		await jest.advanceTimersByTimeAsync(1500);
		nominatimFetch('b');
		expect(global.fetch).toHaveBeenCalledTimes(2);
	});
});
