/**
 * QuickPostr composer entry point.
 *
 * Builds to build/quickpostr.js, the `geotagr-quickpostr` script handle that
 * GeoTagr\QuickPostr registers and QuickPostr enqueues wherever the composer
 * renders. It depends on `quickpostr-extensions`, so the registry exists by
 * the time this runs; whether the composer has mounted yet does not matter,
 * because it subscribes to the registry.
 */
import { registerGeoExtension } from './extension';

registerGeoExtension(window.quickpostr);
