<?php
/**
 * Stand-ins for QuickPostr's extension API, which exists only when that
 * plugin is active. PHPStan loads this to know the signatures; the
 * integration tests load it to record what GeoTagr registers.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

if ( ! function_exists( 'quickpostr_register_extension' ) ) {
	/**
	 * Record a registration in $GLOBALS['geotagr_test_quickpostr_extensions'].
	 *
	 * @param string               $name Extension name.
	 * @param array<string, mixed> $args Extension definition.
	 * @return bool
	 */
	function quickpostr_register_extension( string $name, array $args ): bool {
		$GLOBALS['geotagr_test_quickpostr_extensions'][ $name ] = $args;
		return true;
	}
}

if ( ! function_exists( 'quickpostr_get_extensions' ) ) {
	/**
	 * Every recorded registration, keyed by name.
	 *
	 * @return array<string, array<string, mixed>>
	 */
	function quickpostr_get_extensions(): array {
		return $GLOBALS['geotagr_test_quickpostr_extensions'] ?? array();
	}
}
