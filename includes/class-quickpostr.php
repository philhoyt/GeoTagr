<?php
/**
 * QuickPostr composer integration.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the Location chip with QuickPostr's composer extension API.
 *
 * QuickPostr 0.21.0 introduced `quickpostr_register_extension()`: a companion
 * plugin registers a value schema and a save callback in PHP, and a chip in
 * JS, and the composer carries the value with the post. GeoTagr owns the
 * `_geo_tagr_*` meta, so it owns this registration too. QuickPostr detects
 * `geo_tagr_registers_quickpostr_extension()` and stands down its built-in
 * chip; an older QuickPostr keeps that chip, and this class stays quiet so a
 * site never ends up with two.
 *
 * The chip itself is build/quickpostr.js, registered here and enqueued by
 * QuickPostr on pages that render the composer. The styles are QuickPostr's
 * `qp-chip` and `qp-geo-*` classes, the same markup as the chip it replaces.
 *
 * @since 0.11.0
 */
class QuickPostr {

	/**
	 * Script handle QuickPostr enqueues alongside the composer.
	 */
	public const SCRIPT_HANDLE = 'geotagr-quickpostr';

	/**
	 * Extension name, the key under `quickpostr_ext` in the post request.
	 */
	public const EXTENSION = 'geo';

	/**
	 * QuickPostr's registry script, which the chip registers into.
	 */
	private const REGISTRY_HANDLE = 'quickpostr-extensions';

	/**
	 * Whether GeoTagr registers the Location chip itself.
	 *
	 * This is what `geo_tagr_registers_quickpostr_extension()` reports to
	 * QuickPostr. Turning it off makes QuickPostr fall back to the chip it
	 * ships, which is useful while debugging either side.
	 *
	 * @return bool
	 */
	public static function is_enabled(): bool {
		/**
		 * Filters whether GeoTagr registers the composer Location chip with QuickPostr.
		 *
		 * Return false to leave the chip to QuickPostr's built-in fallback.
		 *
		 * @since 0.11.0
		 *
		 * @param bool $enabled Default true.
		 */
		return (bool) apply_filters( 'geo_tagr_quickpostr_extension', true );
	}

	/**
	 * Register the chip script. Registered only: QuickPostr enqueues it where
	 * the composer renders, so nothing loads on pages without one.
	 */
	public function register_script(): void {
		if ( ! self::is_enabled() || ! function_exists( 'quickpostr_register_extension' ) ) {
			return;
		}

		Assets::register_script( self::SCRIPT_HANDLE, 'quickpostr', array( self::REGISTRY_HANDLE ) );
	}

	/**
	 * Register the `geo` extension. Runs on `quickpostr_register_extensions`.
	 *
	 * A QuickPostr that has not learned to stand down (0.21.0) registers its
	 * own `geo` first, at priority 5; registering again would only raise a
	 * duplicate-name notice, so that case is left alone and its chip is used.
	 */
	public function register_extension(): void {
		if ( ! self::is_enabled() || ! function_exists( 'quickpostr_register_extension' ) ) {
			return;
		}

		if ( function_exists( 'quickpostr_get_extensions' ) && isset( quickpostr_get_extensions()[ self::EXTENSION ] ) ) {
			return;
		}

		quickpostr_register_extension(
			self::EXTENSION,
			array(
				'script'        => self::SCRIPT_HANDLE,
				'schema'        => self::schema(),
				'save_callback' => array( self::class, 'save' ),
				'config'        => array( self::class, 'config' ),
			)
		);
	}

	/**
	 * JSON Schema for the extension value.
	 *
	 * The same four keys as the legacy `quickpostr_geo` field, with the
	 * coordinate bounds the REST meta already enforces, so an out-of-range
	 * value is rejected before the post exists rather than stored.
	 *
	 * @return array<string, mixed>
	 */
	public static function schema(): array {
		return array(
			'type'       => 'object',
			'properties' => array(
				'lat'     => array(
					'type'    => 'number',
					'minimum' => -Meta::MAX_LAT,
					'maximum' => Meta::MAX_LAT,
				),
				'lng'     => array(
					'type'    => 'number',
					'minimum' => -Meta::MAX_LNG,
					'maximum' => Meta::MAX_LNG,
				),
				'place'   => array( 'type' => 'string' ),
				'address' => array( 'type' => 'string' ),
			),
		);
	}

	/**
	 * Write the submitted location to the post's meta.
	 *
	 * QuickPostr calls this after `wp_insert_post()` has committed, with a
	 * value core has validated against schema(); nested values arrive as sent
	 * and are sanitized here. Keys the composer left out are left alone, as
	 * the QuickPostr write path always did, so a place name typed without
	 * coordinates never zeroes a stored position.
	 *
	 * @param mixed    $value The submitted `quickpostr_ext.geo` object.
	 * @param \WP_Post $post  The post being created or updated.
	 * @return \WP_Error|null Error when the user may not edit the post.
	 */
	public static function save( mixed $value, \WP_Post $post ): ?\WP_Error {
		if ( ! is_array( $value ) ) {
			return null;
		}

		// The post-level gate QuickPostr applies too, repeated because these
		// are GeoTagr's keys and their rule is "whoever can edit this post".
		if ( ! current_user_can( 'edit_post', $post->ID ) ) {
			return new \WP_Error( 'geo_tagr_forbidden', __( 'You are not allowed to set a location on this post.', 'geotagr' ) );
		}

		// The same scope as the metabox: only post types GeoTagr is on.
		if ( ! in_array( $post->post_type, Settings::allowed_post_types(), true ) ) {
			return null;
		}

		$meta = array(
			Meta::KEY_LAT     => self::coordinate( $value['lat'] ?? null, Meta::MAX_LAT ),
			Meta::KEY_LNG     => self::coordinate( $value['lng'] ?? null, Meta::MAX_LNG ),
			Meta::KEY_PLACE   => self::text( $value['place'] ?? null ),
			Meta::KEY_ADDRESS => self::text( $value['address'] ?? null ),
		);

		if ( self::write_meta( $post->ID, $meta ) ) {
			// The explicit save path: listeners hear about the location before
			// QuickPostr's own quickpostr_post_saved fires, and the shutdown
			// sync in GeoTagger skips a post that already fired.
			Meta::fire_saved_action( $post->ID );
		}

		return null;
	}

	/**
	 * Write the keys that have a value; leave the others alone.
	 *
	 * @param int                              $post_id Post ID.
	 * @param array<string, string|float|null> $meta    Meta key => value, null or '' to skip.
	 * @return bool Whether any key was written.
	 */
	private static function write_meta( int $post_id, array $meta ): bool {
		$written = false;
		foreach ( $meta as $key => $meta_value ) {
			if ( null === $meta_value || '' === $meta_value ) {
				continue;
			}
			update_post_meta( $post_id, $key, $meta_value );
			$written = true;
		}

		return $written;
	}

	/**
	 * A submitted name to store, sanitized, or null when none was sent.
	 *
	 * @param mixed $value Submitted value.
	 * @return string|null
	 */
	private static function text( mixed $value ): ?string {
		return null === $value ? null : sanitize_text_field( (string) $value );
	}

	/**
	 * A submitted coordinate to store, or null to leave the key alone.
	 *
	 * The schema already bounds the value under QuickPostr's contract; the
	 * range is checked again so a caller that skips the schema cannot store
	 * an impossible position.
	 *
	 * @param mixed $value Submitted value.
	 * @param int   $limit Largest absolute value.
	 * @return float|null
	 */
	private static function coordinate( mixed $value, int $limit ): ?float {
		if ( ! is_numeric( $value ) || abs( (float) $value ) > $limit ) {
			return null;
		}

		return (float) $value;
	}

	/**
	 * Geocoding settings for the chip, delivered as its `config` prop.
	 *
	 * Google is proxied through this plugin's REST route so the key stays on
	 * the server; without a saved key the proxy would only fail, so the chip
	 * is told to use Nominatim instead.
	 *
	 * @return array{provider: string, proxyUrl: string, nonce: string}
	 */
	public static function config(): array {
		return array(
			'provider' => Settings::effective_provider(),
			'proxyUrl' => GeocodeProxy::url(),
			'nonce'    => wp_create_nonce( 'wp_rest' ),
		);
	}
}
