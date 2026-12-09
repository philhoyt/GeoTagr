<?php
/**
 * PHPStan bootstrap: constants whose values are computed at runtime in geotagr.php.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

define( 'GEOTAGR_PLUGIN_DIR', __DIR__ . '/../' );
define( 'GEOTAGR_PLUGIN_URL', 'https://example.test/wp-content/plugins/geotagr/' );

require_once __DIR__ . '/stubs/quickpostr-functions.php';
