/**
 * Unit tests for useLocationDraft(): parsing, invalidation and pacing.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { speak } from '@wordpress/a11y';
import { geocodeReverse, geocodeSearch } from '../geocoding';
import { resolveMapLink } from '../map-links';
import useLocationDraft, { parseCoords } from './useLocationDraft';

global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@wordpress/a11y', () => ({ speak: jest.fn() }));
jest.mock('../geocoding', () => ({
	geocodeReverse: jest.fn(),
	geocodeSearch: jest.fn(),
}));
jest.mock('../map-links', () => ({
	...jest.requireActual('../map-links'),
	resolveMapLink: jest.fn(),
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
	resolveMapLink.mockReset();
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

	it('announces a point with no place name', async () => {
		geocodeReverse.mockResolvedValue(null);
		mount();
		act(() => draft.pickPoint(10, 20));
		await flush(0);
		expect(speak).toHaveBeenCalledWith(
			'Coordinates set. No place name found.'
		);
		expect(draft.reversing).toBe(false);
	});

	it('shows a translated geolocation error', () => {
		navigator.geolocation = {
			getCurrentPosition: (ok, fail) =>
				fail({ code: 3, message: 'Timeout expired' }),
		};
		mount();
		act(() => draft.locate());
		expect(draft.error).toBe('Location request timed out.');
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

	it('spaces requests queued in the same second', async () => {
		geocodeReverse.mockResolvedValue(null);
		geocodeSearch.mockResolvedValue([]);
		mount();

		act(() => draft.pickPoint(10, 20));
		act(() => draft.search('cafe'));
		await flush(0);
		expect(geocodeReverse).toHaveBeenCalledTimes(1);
		expect(geocodeSearch).not.toHaveBeenCalled();
		await flush(1000);
		expect(geocodeSearch).toHaveBeenCalledTimes(1);
	});

	it('never sends a search superseded while queued', async () => {
		geocodeSearch.mockResolvedValue([]);
		mount();

		act(() => draft.search('a'));
		act(() => draft.search('b'));
		await flush(2000);
		expect(geocodeSearch).toHaveBeenCalledTimes(1);
		expect(geocodeSearch).toHaveBeenCalledWith('b');
	});

	it('keeps an address typed while the reverse lookup runs', async () => {
		const lookup = deferred();
		geocodeReverse.mockReturnValue(lookup.promise);
		mount();

		act(() => draft.pickPoint(10, 20));
		await flush(0);
		act(() => draft.setAddress('My address'));
		expect(draft.reversing).toBe(false);
		await act(async () =>
			lookup.resolve({ name: 'Theirs', address: 'Their st' })
		);
		expect(draft.address).toBe('My address');
		expect(draft.place).toBe('');
		expect(draft.isReady).toBe(true);
		expect(speak).not.toHaveBeenCalledWith('Location found: Theirs');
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

describe('useLocationDraft() search box links and coordinates', () => {
	const SHORT = 'https://maps.app.goo.gl/x1';
	const TARGET =
		'https://www.google.com/maps/place/x/@41.31957,-81.62014,18z/data=!3d41.319722!4d-81.619444';

	beforeEach(() => {
		geocodeReverse.mockResolvedValue({ name: 'Rock', address: 'Woods' });
	});

	it('reads coordinates without searching, then looks up the point', async () => {
		mount();
		act(() => draft.search('41.3197, -81.6194'));
		expect(draft.latText).toBe('41.3197');
		expect(draft.lngText).toBe('-81.6194');
		expect(speak).toHaveBeenCalledWith(
			'Location read from the coordinates.'
		);
		await flush();
		expect(geocodeSearch).not.toHaveBeenCalled();
		expect(geocodeReverse).toHaveBeenCalledWith(41.3197, -81.6194);
		expect(draft.place).toBe('Rock');
	});

	it('reads the pin from a full Google Maps URL without any request', async () => {
		mount();
		act(() => draft.search(TARGET));
		expect(draft.latText).toBe('41.31972');
		expect(draft.lngText).toBe('-81.61944');
		await flush();
		expect(geocodeSearch).not.toHaveBeenCalled();
		expect(resolveMapLink).not.toHaveBeenCalled();
	});

	it('never sends a URL to the geocoder', async () => {
		mount();
		act(() => draft.search('https://example.com/rock'));
		expect(draft.error).toBe('Only Google Maps links are supported.');
		act(() => draft.search('https://www.google.com/maps/@41.3,-81.6,15z'));
		expect(draft.error).toMatch('no pin');
		await flush();
		expect(geocodeSearch).not.toHaveBeenCalled();
		expect(draft.latText).toBe('');
	});

	it('resolves a short link on the server, then picks its pin', async () => {
		const link = deferred();
		resolveMapLink.mockReturnValue(link.promise);
		mount();
		act(() => draft.search(SHORT));
		expect(resolveMapLink).toHaveBeenCalledWith(SHORT);
		expect(draft.searching).toBe(true);
		await act(async () => link.resolve(TARGET));
		expect(draft.searching).toBe(false);
		expect(draft.latText).toBe('41.31972');
		expect(speak).toHaveBeenCalledWith('Location read from the link.');
		await flush();
		expect(geocodeReverse).toHaveBeenCalledWith(41.31972, -81.61944);
	});

	it('shows an error when the short link cannot be opened', async () => {
		resolveMapLink.mockRejectedValue(new Error('down'));
		mount();
		await act(async () => draft.search(SHORT));
		expect(draft.error).toBe('Could not open that link.');
		expect(draft.searching).toBe(false);
	});

	it('still applies a short link after a place name is typed', async () => {
		const link = deferred();
		resolveMapLink.mockReturnValue(link.promise);
		mount();
		act(() => draft.search(SHORT));
		act(() => draft.setPlace('Typed'));
		await act(async () => link.resolve(TARGET));
		expect(draft.latText).toBe('41.31972');
		expect(draft.searching).toBe(false);
	});

	it('drops a short-link answer after a newer map pick', async () => {
		const link = deferred();
		resolveMapLink.mockReturnValue(link.promise);
		mount();
		act(() => draft.search(SHORT));
		act(() => draft.pickPoint(10, 20));
		await act(async () => link.resolve(TARGET));
		expect(draft.latText).toBe('10');
	});

	it('drops a short-link answer after a newer text search', async () => {
		const link = deferred();
		resolveMapLink.mockReturnValue(link.promise);
		geocodeSearch.mockResolvedValue([{ lat: 1, lng: 2, name: 'Cafe' }]);
		mount();
		act(() => draft.search(SHORT));
		act(() => draft.search('Cafe'));
		await act(async () => link.resolve(TARGET));
		expect(draft.latText).toBe('');
		await flush();
		expect(draft.results).toHaveLength(1);
	});

	it('drops a slow text search after a link is read', async () => {
		const found = deferred();
		geocodeSearch.mockReturnValue(found.promise);
		mount();
		act(() => draft.search('Cafe'));
		await flush();
		act(() => draft.search('41.3, -81.6'));
		await act(async () =>
			found.resolve([{ lat: 1, lng: 2, name: 'Cafe' }])
		);
		expect(draft.results).toEqual([]);
		expect(draft.searching).toBe(false);
		expect(draft.latText).toBe('41.3');
	});

	it('fills out-of-range coordinates so the field errors, and looks nothing up', async () => {
		mount();
		act(() => draft.search('91, 10'));
		expect(draft.latText).toBe('91');
		expect(draft.coords.latError).toMatch('-90 and 90');
		expect(draft.reversing).toBe(false);
		await flush();
		expect(geocodeReverse).not.toHaveBeenCalled();
	});
});
