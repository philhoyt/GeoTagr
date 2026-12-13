<?php
/**
 * Uninstall: remove all GeoTagr data from the database.
 *
 * Runs without the plugin loaded, so the taxonomy is registered here
 * just long enough for the term API to recognise it.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

// Meta::keys() names the post meta to delete; the class needs nothing else
// from the plugin to load.
require_once __DIR__ . '/includes/class-meta.php';

/**
 * Delete GeoTagr post meta, location terms, and options for the current site.
 */
function geotagr_uninstall_site(): void {
	foreach ( \GeoTagr\Meta::keys() as $key ) {
		delete_post_meta_by_key( $key );
	}

	// get_terms() and wp_delete_term() refuse unregistered taxonomies.
	if ( ! taxonomy_exists( 'geo_tagr_location' ) ) {
		register_taxonomy( 'geo_tagr_location', array(), array( 'public' => false ) );
	}

	$terms = get_terms(
		array(
			'taxonomy'   => 'geo_tagr_location',
			'hide_empty' => false,
			'fields'     => 'ids',
		)
	);

	if ( is_array( $terms ) ) {
		foreach ( $terms as $term_id ) {
			wp_delete_term( (int) $term_id, 'geo_tagr_location' );
		}
	}

	delete_option( 'geotagr_settings' );
	delete_option( 'geotagr_flush_rewrite' );
	delete_option( 'geotagr_mapbox_removed_notice' );
	delete_option( 'external_updates-geotagr' ); // Plugin Update Checker state.

	geotagr_uninstall_transients();
}

/**
 * Delete GeoTagr's transients for the current site: cached geocoding
 * results, which hold editors' coordinates, and the per-user rate counters.
 *
 * A prefix delete, because the keys are hashes no option lists. With a
 * persistent object cache the transients are not in the options table
 * and expire on their own within a day.
 */
function geotagr_uninstall_transients(): void {
	global $wpdb;

	foreach ( array( '_transient_geotagr_', '_transient_timeout_geotagr_' ) as $prefix ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One-off prefix delete on uninstall; no API deletes by prefix.
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like( $prefix ) . '%' ) );
	}
}

if ( is_multisite() ) {
	$geotagr_site_ids = get_sites(
		array(
			'fields' => 'ids',
			'number' => 0,
		)
	);

	foreach ( $geotagr_site_ids as $geotagr_site_id ) {
		switch_to_blog( (int) $geotagr_site_id );
		geotagr_uninstall_site();
		restore_current_blog();
	}
} else {
	geotagr_uninstall_site();
}
