/**
 * Unit tests for useLocationMap(): map lifecycle across container changes.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { pickMapFactory } from './maps';
import useLocationMap from './useLocationMap';

global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('./maps', () => ({ pickMapFactory: jest.fn() }));

function fakeHandle() {
	return {
		setPoint: jest.fn(),
		clearPoint: jest.fn(),
		resize: jest.fn(),
		destroy: jest.fn(),
	};
}

let container;
let root;
let latest;

function Harness({ show, ...args }) {
	latest = useLocationMap(args);
	return show ? <div ref={latest.containerRef} /> : null;
}

async function render(props) {
	await act(async () => root.render(<Harness {...props} />));
}

beforeEach(() => {
	container = document.createElement('div');
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

it('reports unavailable and draws nothing when no map may be drawn', async () => {
	pickMapFactory.mockReturnValue(null);
	await render({ show: true, lat: 1, lng: 2, hasPoint: true });
	expect(latest.status).toBe('unavailable');
});

it('creates a map with the point, and a fresh one after the container returns', async () => {
	const handles = [];
	const factory = jest.fn(() => {
		const handle = fakeHandle();
		handles.push(handle);
		return Promise.resolve(handle);
	});
	pickMapFactory.mockReturnValue(factory);

	await render({ show: true, lat: 1, lng: 2, hasPoint: true });
	expect(latest.status).toBe('ready');
	expect(factory).toHaveBeenCalledTimes(1);
	expect(factory.mock.calls[0][1]).toMatchObject({
		center: [1, 2],
		zoom: 12,
		point: [1, 2],
		interactive: false,
	});

	await render({ show: false, lat: 1, lng: 2, hasPoint: true });
	expect(handles[0].destroy).toHaveBeenCalled();

	await render({ show: true, lat: 3, lng: 4, hasPoint: true });
	expect(factory).toHaveBeenCalledTimes(2);
	expect(factory.mock.calls[1][1].point).toEqual([3, 4]);
	expect(handles[1].destroy).not.toHaveBeenCalled();
});

it('moves and clears the marker as the point changes', async () => {
	const handle = fakeHandle();
	pickMapFactory.mockReturnValue(() => Promise.resolve(handle));

	await render({ show: true, lat: null, lng: null, hasPoint: false });
	await render({ show: true, lat: 5, lng: 6, hasPoint: true });
	expect(handle.setPoint).toHaveBeenLastCalledWith(5, 6);

	await render({ show: true, lat: null, lng: null, hasPoint: false });
	expect(handle.clearPoint).toHaveBeenCalled();
});

it('destroys a map that finishes loading after its container left', async () => {
	const handle = fakeHandle();
	let resolve;
	pickMapFactory.mockReturnValue(
		() =>
			new Promise((r) => {
				resolve = r;
			})
	);

	await render({ show: true, lat: 1, lng: 2, hasPoint: true });
	expect(latest.status).toBe('loading');
	await render({ show: false, lat: 1, lng: 2, hasPoint: true });
	await act(async () => resolve(handle));
	expect(handle.destroy).toHaveBeenCalled();
});

it('survives StrictMode attaching the same element twice', async () => {
	const handles = [];
	let overlapped = false;
	const factory = jest.fn(() => {
		// A second map must never start while an earlier one is alive.
		if (handles.some((h) => !h.destroy.mock.calls.length)) {
			overlapped = true;
		}
		const handle = fakeHandle();
		handles.push(handle);
		return Promise.resolve(handle);
	});
	pickMapFactory.mockReturnValue(factory);
	const { StrictMode } = require('react');

	await act(async () =>
		root.render(
			<StrictMode>
				<Harness show lat={1} lng={2} hasPoint />
			</StrictMode>
		)
	);

	expect(overlapped).toBe(false);
	// One live map; any map started for the discarded attach is destroyed.
	const live = handles.filter((h) => !h.destroy.mock.calls.length);
	expect(live).toHaveLength(1);
	expect(latest.status).toBe('ready');
});

it('destroys the map when the component unmounts', async () => {
	const handle = fakeHandle();
	pickMapFactory.mockReturnValue(() => Promise.resolve(handle));
	await render({ show: true, lat: 1, lng: 2, hasPoint: true });
	act(() => root.unmount());
	root = createRoot(container);
	expect(handle.destroy).toHaveBeenCalled();
});

it('reports an error when the map fails to load', async () => {
	pickMapFactory.mockReturnValue(() => Promise.reject(new Error('x')));
	await render({ show: true, lat: 1, lng: 2, hasPoint: true });
	expect(latest.status).toBe('error');
});

it('passes picks to the latest onPick', async () => {
	let options;
	pickMapFactory.mockReturnValue((node, opts) => {
		options = opts;
		return Promise.resolve(fakeHandle());
	});
	const first = jest.fn();
	const second = jest.fn();

	await render({ show: true, interactive: true, onPick: first });
	await render({ show: true, interactive: true, onPick: second });
	options.onPick(7, 8);
	expect(first).not.toHaveBeenCalled();
	expect(second).toHaveBeenCalledWith(7, 8);
});
