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
	 * The geocoding key is never sent: Google is called through the
	 * server-side proxy, so the browser only learns whether a key is saved.
	 * The separate browser Maps key is sent, when Google is in use, because
	 * the Google map runs in the browser.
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
					'geocodingHasKey'   => Settings::has_api_key(),
					'proxyUrl'          => GeocodeProxy::url(),
					'linkResolverUrl'   => MapLinkResolver::url(),
					'nonce'             => wp_create_nonce( 'wp_rest' ),
				) + self::google_map_data()
			) . ';',
			'before'
		);
	}

	/**
	 * Settings the browser needs to draw a Google map.
	 *
	 * Empty unless Google is the effective provider: a Nominatim site never
	 * receives a Google key. The settings link is only for users who can
	 * open the settings page.
	 *
	 * @return array{googleMapsKey?: string, googleMapId?: string, settingsUrl?: string}
	 */
	private static function google_map_data(): array {
		if ( 'google' !== Settings::effective_provider() ) {
			return array();
		}
		$data = array(
			'googleMapsKey' => (string) Settings::get( 'google_maps_key', '' ),
			'googleMapId'   => (string) Settings::get( 'google_map_id', '' ),
		);
		if ( current_user_can( 'manage_options' ) ) {
			$data['settingsUrl'] = admin_url( 'options-general.php?page=' . Settings::OPTION_GROUP );
		}
		return $data;
	}
}
