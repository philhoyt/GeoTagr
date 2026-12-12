<?php
/**
 * Block editor asset enqueue.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Enqueues the sidebar panel script and Leaflet CSS for the block editor.
 */
class BlockEditor {

	/**
	 * Enqueue the classic metabox script on classic editor post screens.
	 *
	 * @param string $hook Current admin page hook.
	 */
	public function enqueue_classic( string $hook ): void {
		if ( ! in_array( $hook, array( 'post.php', 'post-new.php' ), true ) ) {
			return;
		}

		$post_type = get_post_type();
		if ( $post_type && ! in_array( $post_type, Settings::allowed_post_types(), true ) ) {
			return;
		}

		// The block editor has its own sidebar panel; the classic metabox is hidden there.
		if ( $post_type && use_block_editor_for_post_type( $post_type ) ) {
			return;
		}

		if ( null === Assets::register_script( 'geo-tagr-classic', 'classic' ) ) {
			return;
		}

		wp_enqueue_script( 'geo-tagr-classic' );
		$this->add_inline_data( 'geo-tagr-classic' );
	}

	/**
	 * Enqueue block editor assets.
	 */
	public function enqueue(): void {
		// Only on post-editor screens for enabled post types — not the Site
		// Editor, widgets screen, or post types GeoTagr is not enabled for.
		$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
		if ( ! $screen || ! $screen->is_block_editor() || ! in_array( $screen->post_type, Settings::allowed_post_types(), true ) ) {
			return;
		}

		$asset = Assets::register_script( 'geo-tagr-panel', 'panel' );
		if ( null === $asset ) {
			return;
		}

		wp_enqueue_script( 'geo-tagr-panel' );
		wp_enqueue_style(
			'geo-tagr-panel',
			GEOTAGR_PLUGIN_URL . 'build/panel.css',
			array(),
			$asset['version']
		);
		$this->add_inline_data( 'geo-tagr-panel' );
	}

	/**
	 * Print window.geoTagrData before a script, for src/geocoding.js.
	 *
	 * A Google key is withheld: Google is called through the server-side
	 * proxy, so the browser only learns whether a key is saved. A Mapbox
	 * token is sent because the browser calls Mapbox directly.
	 *
	 * @param string $handle Script handle the data is printed before.
	 */
	private function add_inline_data( string $handle ): void {
		$provider = Settings::get( 'geocoding_provider' );

		wp_add_inline_script(
			$handle,
			'window.geoTagrData = ' . wp_json_encode(
				array(
					'version'           => GEOTAGR_VERSION,
					'geocodingProvider' => $provider,
					'geocodingApiKey'   => 'google' !== $provider ? (string) Settings::get( 'geocoding_api_key' ) : '',
					'geocodingHasKey'   => Settings::has_api_key(),
					'proxyUrl'          => GeocodeProxy::url(),
					'nonce'             => wp_create_nonce( 'wp_rest' ),
				)
			) . ';',
			'before'
		);
	}
}
