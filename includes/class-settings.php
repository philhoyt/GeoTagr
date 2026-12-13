<?php
/**
 * The geotagr_settings option: defaults, sanitizing, and the values other
 * classes read from it (post types, taxonomy visibility, REST visibility,
 * geocoding provider and key).
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers and reads the geotagr_settings option. The admin screen that
 * edits it is SettingsPage.
 */
class Settings {

	/**
	 * Option name.
	 */
	public const OPTION = 'geotagr_settings';

	/**
	 * Settings API option group; also the settings page slug.
	 */
	public const OPTION_GROUP = 'geotagr-settings';

	/**
	 * Option flag set when rewrite rules need flushing on the next admin load.
	 */
	public const FLUSH_FLAG = 'geotagr_flush_rewrite';

	/**
	 * Option flag set when a Mapbox setting was switched to Nominatim.
	 */
	public const MAPBOX_NOTICE_FLAG = 'geotagr_mapbox_removed_notice';

	/**
	 * Geocoding providers that accept an API key.
	 *
	 * @var string[]
	 */
	private const KEYED_PROVIDERS = array( 'google' );

	/**
	 * Valid rest_location_visibility values (see Meta::gate_rest_response()).
	 *
	 * @var string[]
	 */
	public const VISIBILITY_MODES = Meta::VISIBILITY_MODES;

	/**
	 * Defaults used when the option has never been saved.
	 *
	 * @var array{allowed_post_types: string[], taxonomy_public: bool, rest_location_visibility: string, geocoding_provider: string, geocoding_api_key: string, google_maps_key: string, google_map_id: string}
	 */
	private const DEFAULTS = array(
		'allowed_post_types'       => array( 'post' ),
		'taxonomy_public'          => false,
		'rest_location_visibility' => 'private',
		'geocoding_provider'       => 'nominatim',
		'geocoding_api_key'        => '',
		'google_maps_key'          => '',
		'google_map_id'            => '',
	);

	/**
	 * Register the geotagr_settings option with its sanitizer and defaults.
	 *
	 * Hooked to admin_menu, alongside SettingsPage::register().
	 */
	public function register(): void {
		register_setting(
			self::OPTION_GROUP,
			self::OPTION,
			array(
				'sanitize_callback' => array( $this, 'sanitize' ),
				'default'           => self::DEFAULTS,
			)
		);
	}

	/**
	 * Register suggested privacy policy text (Settings › Privacy › Policy Guide).
	 */
	public static function add_privacy_policy_content(): void {
		if ( ! function_exists( 'wp_add_privacy_policy_content' ) ) {
			return;
		}

		$content  = '<p class="privacy-policy-tutorial">' . esc_html__( 'GeoTagr attaches a location to posts. Review this text and adjust it for the geocoding provider you use.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'For posts that have been tagged with a location, this site stores latitude and longitude coordinates (to about one metre), a place name, and a formatted address with the post. A location can be added in the post editor, the classic editor, or, when the QuickPostr plugin is active, its post composer.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'The place name is public to anyone who can read the post, including through the site\'s REST API. By default the coordinates and address are given through the REST API only to users who can edit the post; the site can instead publish the coordinates rounded to about 110 metres, or publish the coordinates and address exactly. Published posts are also grouped by place in a location term; if the site makes those terms public, they reveal the post\'s coordinates to about 11 metres.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'When an editor uses "Use my location", their browser asks for permission and then shares the device\'s current position with the editor screen. Depending on the browser and operating system, the device may ask its own location service (for example Google, Apple or Microsoft) to work out that position. If the editor accepts the result, the coordinates are saved with the post as described above.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'To turn a search or a position into an address, GeoTagr sends the search text, or the coordinates, to a geocoding service. Which service receives it depends on the provider chosen in GeoTagr\'s settings:', 'geotagr' ) . '</p>';
		$content .= '<ul>';
		$content .= '<li>' . esc_html__( 'OpenStreetMap Nominatim (the default, run by the OpenStreetMap Foundation, openstreetmap.org): called directly from the editor\'s browser, so it receives the search text or coordinates, the editor\'s IP address, browser details and the address of the page making the request.', 'geotagr' ) . '</li>';
		$content .= '<li>' . esc_html__( 'Google Maps Platform (google.com): called from this site\'s server, not the browser, so Google receives the search text or coordinates and this site\'s address, but not the editor\'s IP address. Results are kept in this site\'s cache for up to one day.', 'geotagr' ) . '</li>';
		$content .= '</ul>';
		$content .= '<p>' . esc_html__( 'If Google is selected but has no API key saved, OpenStreetMap Nominatim is used instead.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'The editor\'s location map follows the provider. With OpenStreetMap Nominatim, the editor\'s browser loads map tiles from OpenStreetMap, which receives the editor\'s IP address. With Google, the editor\'s browser loads Google Maps directly from Google, so Google receives the editor\'s IP address, browser details and the parts of the map being viewed. These requests happen only while an editor is working on a post; visitors to the site do not send any data to these services.', 'geotagr' ) . '</p>';

		wp_add_privacy_policy_content( __( 'GeoTagr', 'geotagr' ), wp_kses_post( $content ) );
	}

	/**
	 * Flag a rewrite flush when the taxonomy visibility changes.
	 *
	 * Hooked to add_option_/update_option_geotagr_settings. The flush itself
	 * runs on the next admin request after the taxonomy has been re-registered.
	 *
	 * @param mixed $old_value Previous option value (or the option name on add).
	 * @param mixed $new_value New option value.
	 */
	public static function schedule_flush_on_change( mixed $old_value, mixed $new_value ): void {
		$was = is_array( $old_value ) && ! empty( $old_value['taxonomy_public'] );
		$now = is_array( $new_value ) && ! empty( $new_value['taxonomy_public'] );

		if ( $was !== $now ) {
			update_option( self::FLUSH_FLAG, 1 );
		}
	}

	/**
	 * Flush rewrite rules once if a change has been flagged.
	 *
	 * Runs on init after the taxonomy is registered, admin requests only.
	 */
	public static function maybe_flush_rewrite_rules(): void {
		if ( ! is_admin() || ! get_option( self::FLUSH_FLAG ) ) {
			return;
		}

		delete_option( self::FLUSH_FLAG );
		flush_rewrite_rules();
	}

	/**
	 * Read a single value from the saved option, falling back to the default.
	 *
	 * @param string $key      Option key (`allowed_post_types` or `taxonomy_public`).
	 * @param mixed  $fallback Value to return when the key is absent.
	 * @return mixed
	 */
	public static function get( string $key, mixed $fallback = null ): mixed {
		$option = get_option( self::OPTION, array() );

		if ( isset( $option[ $key ] ) ) {
			return $option[ $key ];
		}

		return array_key_exists( $key, self::DEFAULTS ) ? self::DEFAULTS[ $key ] : $fallback;
	}

	/**
	 * Whether a geocoding API key is saved.
	 *
	 * @return bool
	 */
	public static function has_api_key(): bool {
		return '' !== (string) self::get( 'geocoding_api_key' );
	}

	/**
	 * The geocoding provider a caller should actually use.
	 *
	 * A keyed provider without a saved key falls back to Nominatim, as does
	 * any value that is no longer a provider (such as `mapbox`, removed in
	 * 0.13.0). src/geocoding.js config() makes the same choice in the browser.
	 *
	 * @return string 'nominatim' or 'google'.
	 */
	public static function effective_provider(): string {
		$provider = (string) self::get( 'geocoding_provider' );
		$usable   = in_array( $provider, self::KEYED_PROVIDERS, true ) && self::has_api_key();

		return $usable ? $provider : 'nominatim';
	}

	/**
	 * Switch a site still set to the removed Mapbox provider to Nominatim.
	 *
	 * Clears the saved Mapbox token too, so it is never sent to Google if
	 * the site later picks Google. Flags a one-time admin notice.
	 *
	 * Hooked to admin_init.
	 *
	 * @since 0.13.0
	 */
	public static function migrate_removed_mapbox(): void {
		$option = get_option( self::OPTION );

		if ( ! is_array( $option ) || 'mapbox' !== ( $option['geocoding_provider'] ?? '' ) ) {
			return;
		}

		$option['geocoding_provider'] = 'nominatim';
		$option['geocoding_api_key']  = '';
		update_option( self::OPTION, $option );
		update_option( self::MAPBOX_NOTICE_FLAG, 1, false );
	}

	/**
	 * Tell administrators, once, that the Mapbox setting was switched.
	 *
	 * Hooked to admin_notices.
	 *
	 * @since 0.13.0
	 */
	public static function mapbox_removed_notice(): void {
		if ( ! current_user_can( 'manage_options' ) || ! get_option( self::MAPBOX_NOTICE_FLAG ) ) {
			return;
		}

		delete_option( self::MAPBOX_NOTICE_FLAG );

		wp_admin_notice(
			esc_html__( 'GeoTagr no longer supports Mapbox, because Mapbox\'s terms do not allow its results to be stored or shown on OpenStreetMap maps. Your site now uses OpenStreetMap Nominatim, and the saved Mapbox token was removed. You can choose Google under Settings > GeoTagr.', 'geotagr' ),
			array(
				'type'        => 'warning',
				'dismissible' => true,
			)
		);
	}

	/**
	 * Post types GeoTagr is enabled on.
	 *
	 * @return string[] The saved post types, as filtered by geo_tagr_allowed_post_types.
	 */
	public static function allowed_post_types(): array {
		/**
		 * Filters the post types GeoTagr adds location fields to.
		 *
		 * GeoTagr hooks this itself to return the saved setting.
		 *
		 * @param string[] $post_types Post type names. Default array( 'post' ).
		 */
		return (array) apply_filters( 'geo_tagr_allowed_post_types', array( 'post' ) );
	}

	/**
	 * Sanitize and validate the incoming settings array.
	 *
	 * @param mixed $input Raw POST input.
	 * @return array{allowed_post_types: string[], taxonomy_public: bool, rest_location_visibility: string, geocoding_provider: string, geocoding_api_key: string, google_maps_key: string, google_map_id: string}
	 */
	public function sanitize( mixed $input ): array {
		$input = is_array( $input ) ? $input : array();

		// Validate post types against those actually registered.
		$valid_types   = array_keys( get_post_types( array( 'public' => true ) ) );
		$submitted     = isset( $input['allowed_post_types'] ) ? (array) $input['allowed_post_types'] : array();
		$allowed_types = array_values( array_intersect( $submitted, $valid_types ) );

		// An unchecked checkbox sends nothing — treat absence as false.
		$taxonomy_public = ! empty( $input['taxonomy_public'] );

		// Validate visibility against the known modes; fall back to private.
		$submitted_vis            = isset( $input['rest_location_visibility'] ) ? (string) $input['rest_location_visibility'] : 'private';
		$rest_location_visibility = in_array( $submitted_vis, self::VISIBILITY_MODES, true ) ? $submitted_vis : 'private';

		// Validate provider against known list; fall back to nominatim.
		$valid_providers    = array_merge( array( 'nominatim' ), self::KEYED_PROVIDERS );
		$submitted_prov     = isset( $input['geocoding_provider'] ) ? (string) $input['geocoding_provider'] : 'nominatim';
		$geocoding_provider = in_array( $submitted_prov, $valid_providers, true ) ? $submitted_prov : 'nominatim';

		$geocoding_api_key = sanitize_text_field( $input['geocoding_api_key'] ?? '' );

		// The browser Maps key is public by design (restricted by referrer).
		$google_maps_key = sanitize_text_field( $input['google_maps_key'] ?? '' );
		// Map IDs are letters, digits, underscores and hyphens.
		$google_map_id = (string) preg_replace( '/[^A-Za-z0-9_-]/', '', sanitize_text_field( $input['google_map_id'] ?? '' ) );

		return array(
			'allowed_post_types'       => $allowed_types,
			'taxonomy_public'          => $taxonomy_public,
			'rest_location_visibility' => $rest_location_visibility,
			'geocoding_provider'       => $geocoding_provider,
			'geocoding_api_key'        => $geocoding_api_key,
			'google_maps_key'          => $google_maps_key,
			'google_map_id'            => $google_map_id,
		);
	}
}
