/**
 * Unit tests for useLocationDraft(): parsing, invalidation and pacing.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { speak } from '@wordpress/a11y';
import { geocodeReverse, geocodeSearch } from '../geocoding';
import useLocationDraft, { parseCoords } from './useLocationDraft';

global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@wordpress/a11y', () => ({ speak: jest.fn() }));
jest.mock('../geocoding', () => ({
	geocodeReverse: jest.fn(),
	geocodeSearch: jest.fn(),
}));

let container;
let root;
let draft;
let clockOffset = 0;

function Harness({ initial }) {
	draft = useLocationDraft(initial);
	return null;
}

const EMPTY = { lat: null, lng: null, place: '', address: '' };

function mount(initial = EMPTY) {
	act(() => root.render(<Harness initial={initial} />));
}

/** Resolve a promise we control, from inside act. */
function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function flush(ms = 1000) {
	await act(async () => {
		jest.advanceTimersByTime(ms);
	});
}

beforeEach(() => {
	jest.useFakeTimers();
	// Later than any earlier test's request (the pacing clock is shared
	// across drafts), so each test's first request runs at once.
	clockOffset += 60000;
	jest.setSystemTime(Date.now() + clockOffset);
	container = document.createElement('div');
	root = createRoot(container);
	geocodeReverse.mockReset();
	geocodeSearch.mockReset();
	speak.mockClear();
});

afterEach(() => {
	act(() => root.unmount());
	jest.useRealTimers();
	delete navigator.geolocation;
});

describe('parseCoords()', () => {
	it('treats empty and malformed text as invalid, never 0', () => {
		expect(parseCoords('', '').valid).toBe(false);
		expect(parseCoords('', '').latError).toBe('');
		expect(parseCoords('abc', '1').latError).toBe('Enter a number.');
		expect(parseCoords('1e2', '1').latError).toBe('Enter a number.');
		expect(parseCoords('-', '1').valid).toBe(false);
	});

	it('checks ranges and rejects the 0,0 sentinel', () => {
		expect(parseCoords('91', '1').latError).toMatch('-90 and 90');
		expect(parseCoords('1', '-180.5').lngError).toMatch('-180 and 180');
		expect(parseCoords('0', '0').valid).toBe(false);
		expect(parseCoords('0', '0').latError).toMatch('0, 0');
		expect(parseCoords('0', '5')).toMatchObject({
			valid: true,
			lat: 0,
			lng: 5,
		});
	});
});

describe('useLocationDraft()', () => {
	it('starts from the initial values', () => {
		mount({ lat: 41.5, lng: -81.7, place: 'Cafe', address: '1 Main' });
		expect(draft.latText).toBe('41.5');
		expect(draft.lngText).toBe('-81.7');
		expect(draft.place).toBe('Cafe');
		expect(draft.isReady).toBe(true);
	});

	it('selectResult fills every field, rounded', () => {
		mount();
		act(() =>
			draft.selectResult({
				lat: 41.123456789,
				lng: -81.987654321,
				name: 'Market',
				address: 'W 25th St',
			})
		);
		expect(draft.latText).toBe('41.12346');
		expect(draft.lngText).toBe('-81.98765');
		expect(draft.place).toBe('Market');
		expect(draft.address).toBe('W 25th St');
		expect(speak).toHaveBeenCalledWith('Location found: Market');
	});

	it('pickPoint rounds, clears old names, and is not ready until the lookup ends', async () => {
		const lookup = deferred();
		geocodeReverse.mockReturnValue(lookup.promise);
		mount({ lat: 1, lng: 2, place: 'Old', address: 'Old st' });

		act(() => draft.pickPoint(10.1234567, 20.7654321));
		expect(draft.latText).toBe('10.12346');
		expect(draft.place).toBe('');
		expect(draft.isReady).toBe(false);

		await flush(0);
		expect(geocodeReverse).toHaveBeenCalledWith(10.12346, 20.76543);
		await act(async () =>
			lookup.resolve({ name: 'New', address: 'New st' })
		);
		expect(draft.place).toBe('New');
		expect(draft.isReady).toBe(true);
	});

	it('drops a reverse answer that arrives after a newer search pick', async () => {
		const lookup = deferred();
		geocodeReverse.mockReturnValue(lookup.promise);
		mount();

		act(() => draft.pickPoint(10, 20));
		await flush(0);
		act(() =>
			draft.selectResult({ lat: 30, lng: 40, name: 'B', address: 'B' })
		);
		await act(async () => lookup.resolve({ name: 'A', address: 'A' }));

		expect(draft.latText).toBe('30');
		expect(draft.place).toBe('B');
		expect(draft.isReady).toBe(true);
	});

	it('drops a reverse answer after the latitude is typed', async () => {
		const lookup = deferred();
		geocodeReverse.mockReturnValue(lookup.promise);
		mount();

		act(() => draft.pickPoint(10, 20));
		await flush(0);
		act(() => draft.setLatText('11'));
		await act(async () => lookup.resolve({ name: 'A', address: 'A' }));
		expect(draft.place).toBe('');
		expect(draft.latText).toBe('11');
	});

	it('keeps typed names when coordinates are typed, clears looked-up ones', () => {
		mount();
		act(() => draft.setPlace('My spot'));
		act(() => draft.setLatText('5'));
		expect(draft.place).toBe('My spot');

		act(() =>
			draft.selectResult({ lat: 1, lng: 2, name: 'X', address: 'Y' })
		);
		act(() => draft.setLngText('3'));
		expect(draft.place).toBe('');
		expect(draft.address).toBe('');
	});

	it('drops a geolocation answer after a newer pick', async () => {
		let succeed;
		navigator.geolocation = {
			getCurrentPosition: (ok) => {
				succeed = ok;
			},
		};
		geocodeReverse.mockResolvedValue(null);
		mount();

		act(() => draft.locate());
		expect(draft.isReady).toBe(false);
		act(() =>
			draft.selectResult({ lat: 7, lng: 8, name: 'Z', address: 'Z' })
		);
		act(() => succeed({ coords: { latitude: 1, longitude: 2 } }));
		expect(draft.latText).toBe('7');
	});

	it('only shows the newest of two searches', async () => {
		const first = deferred();
		const second = deferred();
		geocodeSearch
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise);
		mount();

		act(() => draft.search('one'));
		await flush(0);
		act(() => draft.search('two'));
		await flush(1000);
		await act(async () => second.resolve([{ name: 'Two' }]));
		await act(async () => first.resolve([{ name: 'One' }]));

		expect(draft.results).toEqual([{ name: 'Two' }]);
		expect(speak).toHaveBeenCalledWith('1 result found.');
	});

	it('spaces requests at least a second apart', async () => {
		geocodeSearch.mockResolvedValue([]);
		mount();

		act(() => draft.search('a'));
		await flush(0);
		expect(geocodeSearch).toHaveBeenCalledTimes(1);

		act(() => draft.search('b'));
		await flush(500);
		expect(geocodeSearch).toHaveBeenCalledTimes(1);
		await flush(500);
		expect(geocodeSearch).toHaveBeenCalledTimes(2);
	});

	it('sends nothing after the draft is closed', async () => {
		geocodeSearch.mockResolvedValue([]);
		mount();
		act(() => draft.search('a'));
		await flush(0);
		act(() => draft.search('b'));
		act(() => root.unmount());
		root = createRoot(container);
		await flush(2000);
		expect(geocodeSearch).toHaveBeenCalledTimes(1);
	});

	it('asks for a query and reports a failed search', async () => {
		geocodeSearch.mockRejectedValue(new Error('x'));
		mount();
		act(() => draft.search('  '));
		expect(draft.error).toBe('Enter a place or address to search.');

		act(() => draft.search('q'));
		await flush(1000);
		expect(draft.error).toBe('Search failed. Please try again.');
		expect(draft.searching).toBe(false);
	});
});
