import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { pickMapFactory } from './maps';
import { LOCATED_ZOOM, WORLD_ZOOM } from './maps/constants';

/**
 * Create the map for a container once any earlier creation on the same
 * hook has settled, and keep it only while its generation is current.
 *
 * Starting only after the previous map has started and, if superseded,
 * been destroyed matters under React's StrictMode, which attaches the same
 * element twice in a row: otherwise the second map would be created on top
 * of the first one's still-pending setup.
 *
 * @param {HTMLElement}                                             node             Map container.
 * @param {Object}                                                  args
 * @param {(node: HTMLElement, options: Object) => Promise<Object>} args.factory     Map factory from pickMapFactory().
 * @param {boolean}                                                 args.interactive Whether clicks and drags pick a point.
 * @param {number}                                                  args.generation  Generation this creation belongs to.
 * @param {Object}                                                  args.refs        The hook's refs: generationRef, queueRef, latestRef, handleRef, observerRef.
 * @param {(status: string) => void}                                args.setStatus   Status setter.
 */
function startMap(node, { factory, interactive, generation, refs, setStatus }) {
	const { generationRef, queueRef, latestRef, handleRef, observerRef } = refs;
	const isCurrent = () => generation === generationRef.current;

	const creation = queueRef.current.then(() => {
		if (!isCurrent()) {
			return null;
		}
		const current = latestRef.current;
		return factory(node, {
			center: current.hasPoint ? [current.lat, current.lng] : [0, 0],
			zoom: current.hasPoint ? LOCATED_ZOOM : WORLD_ZOOM,
			point: current.hasPoint ? [current.lat, current.lng] : null,
			interactive,
			onPick: (pickedLat, pickedLng) =>
				latestRef.current.onPick?.(pickedLat, pickedLng),
		});
	});
	queueRef.current = creation.then(
		(handle) => {
			if (handle && !isCurrent()) {
				handle.destroy();
			}
		},
		() => {}
	);

	creation.then(
		(handle) => {
			if (!handle || !isCurrent()) {
				return;
			}
			handleRef.current = handle;
			// A modal animates in from zero size: re-measure on resize.
			if (typeof window.ResizeObserver === 'function') {
				observerRef.current = new window.ResizeObserver(() =>
					handle.resize()
				);
				observerRef.current.observe(node);
			}
			setStatus('ready');
		},
		() => {
			if (isCurrent()) {
				setStatus('error');
			}
		}
	);
}

/**
 * A provider-aware map that follows a point.
 *
 * The map is created when the container mounts and destroyed when it
 * detaches, so a container that comes and goes (the panel preview, the
 * modal) always gets a fresh map. Later point changes move the marker.
 *
 * @param {Object}                             args
 * @param {?number}                            args.lat           Latitude, or null.
 * @param {?number}                            args.lng           Longitude, or null.
 * @param {boolean}                            args.hasPoint      Whether lat/lng are a real location.
 * @param {boolean}                            [args.interactive] Whether clicks and drags pick a point.
 * @param {(lat: number, lng: number) => void} [args.onPick]      Called with a picked point.
 * @return {{containerRef: (node: ?HTMLElement) => void, status: 'loading'|'ready'|'unavailable'|'error'}}
 *   containerRef for the map element; status of the map.
 */
export default function useLocationMap({
	lat,
	lng,
	hasPoint,
	interactive = false,
	onPick,
}) {
	const factory = pickMapFactory();
	const [status, setStatus] = useState(factory ? 'loading' : 'unavailable');
	const handleRef = useRef(null);
	const observerRef = useRef(null);
	// Bumped on every attach and detach, so a map that finishes loading
	// after its container is gone is destroyed instead of kept.
	const generationRef = useRef(0);
	// Settles once the latest map creation has started and been cleaned up.
	const queueRef = useRef(Promise.resolve());

	// The latest values, read when the map is created asynchronously.
	const latestRef = useRef({});
	latestRef.current = { lat, lng, hasPoint, onPick };

	const detach = useCallback(() => {
		generationRef.current++;
		observerRef.current?.disconnect();
		observerRef.current = null;
		handleRef.current?.destroy();
		handleRef.current = null;
	}, []);

	const containerRef = useCallback(
		(node) => {
			detach();
			if (!node || !factory) {
				return;
			}
			setStatus('loading');
			startMap(node, {
				factory,
				interactive,
				generation: generationRef.current,
				refs: {
					generationRef,
					queueRef,
					latestRef,
					handleRef,
					observerRef,
				},
				setStatus,
			});
		},
		[factory, interactive, detach]
	);

	useEffect(() => {
		const handle = handleRef.current;
		if (!handle) {
			return;
		}
		if (hasPoint) {
			handle.setPoint(lat, lng);
		} else {
			handle.clearPoint();
		}
	}, [lat, lng, hasPoint, status]);

	// No unmount effect: React calls containerRef with null on unmount,
	// which detaches. An effect cleanup would also run during StrictMode's
	// extra effect cycle and cancel the map being created.

	return { containerRef, status };
}
