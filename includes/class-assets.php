<?php
/**
 * Script registration for the wp-scripts build output.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers a compiled script from build/ with its generated dependencies
 * and its translations.
 */
class Assets {

	/**
	 * Register build/{entry}.js under a handle, with translations.
	 *
	 * Callers enqueue the handle themselves, or leave it registered for
	 * another script or block to pull in.
	 *
	 * @param string   $handle     Script handle.
	 * @param string   $entry      Webpack entry name, e.g. 'panel' for build/panel.js.
	 * @param string[] $extra_deps Handles to load before the generated dependencies.
	 * @return array{dependencies: string[], version: string}|null The build's asset data, or null when the build is missing and nothing was registered.
	 */
	public static function register_script( string $handle, string $entry, array $extra_deps = array() ): ?array {
		$asset_file = GEOTAGR_PLUGIN_DIR . 'build/' . $entry . '.asset.php';

		if ( ! file_exists( $asset_file ) ) {
			return null;
		}

		$asset = require $asset_file;

		wp_register_script(
			$handle,
			GEOTAGR_PLUGIN_URL . 'build/' . $entry . '.js',
			array_merge( $extra_deps, $asset['dependencies'] ),
			$asset['version'],
			true
		);
		wp_set_script_translations( $handle, 'geotagr', GEOTAGR_PLUGIN_DIR . 'languages' );

		return $asset;
	}
}
