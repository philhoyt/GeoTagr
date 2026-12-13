<?php
/**
 * Resolves Google Maps short links to the full Maps URL they redirect to.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers `GET geotagr/v1/resolve-link`.
 *
 * Browsers cannot read where a cross-origin link redirects, so the location
 * picker asks the server. The route only accepts Google's short-link hosts,
 * makes one HEAD request without following redirects, and returns the target
 * only when it is a google.com Maps URL. The browser reads the coordinates
 * out of that URL (src/map-links.js), whose host rules match this class.
 *
 * @since 0.13.0
 */
class MapLinkResolver {

	private const ROUTE = '/resolve-link';

	/**
	 * Short-link hosts, each with the path prefix a link must have.
	 *
	 * A fixed list on purpose: a configurable one would let the site fetch
	 * other hosts server-side.
	 */
	private const SHORT_LINK_PATHS = array(
		'maps.app.goo.gl' => '/',
		'goo.gl'          => '/maps/',
	);

	/**
	 * Hosts a short link may redirect to. Other Google domains are refused.
	 */
	private const MAPS_HOSTS = array( 'www.google.com', 'google.com', 'maps.google.com' );

	private const REDIRECT_STATUSES = array( 301, 302, 303, 307, 308 );

	private const TIMEOUT = 5;

	/**
	 * Absolute URL of the route, for the editor scripts.
	 *
	 * @return string
	 */
	public static function url(): string {
		return Rest::url( self::ROUTE );
	}

	/**
	 * Register the REST route.
	 */
	public function register(): void {
		register_rest_route(
			Rest::NAMESPACE,
			self::ROUTE,
			array(
				'methods'             => \WP_REST_Server::READABLE,
				'callback'            => array( $this, 'handle' ),
				'permission_callback' => array( GeocodeProxy::class, 'can_geocode' ),
				'args'                => array(
					'url' => array(
						'required'          => true,
						'type'              => 'string',
						'sanitize_callback' => 'esc_url_raw',
						'validate_callback' => static fn( $v ): bool => is_string( $v ) && self::is_short_link( $v ),
					),
				),
			)
		);
	}

	/**
	 * Read the short link's redirect target.
	 *
	 * @param \WP_REST_Request $request Incoming REST request.
	 * @return \WP_REST_Response|\WP_Error
	 */
	public function handle( \WP_REST_Request $request ): \WP_REST_Response|\WP_Error {
		$link = (string) $request->get_param( 'url' );

		// Re-checked after sanitizing: the validator saw the raw value.
		if ( ! self::is_short_link( $link ) ) {
			return new \WP_Error( 'rest_invalid_param', __( 'Only Google Maps share links can be opened.', 'geotagr' ), array( 'status' => 400 ) );
		}

		$limited = Rest::consume_rate_limit();
		if ( null !== $limited ) {
			return $limited;
		}

		$response = wp_safe_remote_head(
			$link,
			array(
				'redirection' => 0,
				'timeout'     => self::TIMEOUT,
			)
		);

		if ( is_wp_error( $response ) ) {
			return new \WP_Error( 'geotagr_link_unreachable', __( 'Could not open that link.', 'geotagr' ), array( 'status' => 502 ) );
		}

		$target = self::redirect_target( $response );
		if ( null === $target ) {
			return new \WP_Error( 'geotagr_link_not_a_map', __( 'That link does not lead to a Google Maps location.', 'geotagr' ), array( 'status' => 422 ) );
		}

		return new \WP_REST_Response( array( 'url' => $target ) );
	}

	/**
	 * Whether a URL is a Google Maps short link this route resolves.
	 *
	 * @param string $url Candidate URL.
	 * @return bool
	 */
	public static function is_short_link( string $url ): bool {
		$parts = self::plain_https_parts( $url );
		if ( null === $parts ) {
			return false;
		}

		$prefix = self::SHORT_LINK_PATHS[ $parts['host'] ] ?? null;
		$path   = $parts['path'] ?? '';

		return null !== $prefix && '/' !== $path && str_starts_with( $path, $prefix );
	}

	/**
	 * The response's redirect target, if it is a single google.com Maps URL.
	 *
	 * @param array $response Result of wp_safe_remote_head().
	 * @return string|null
	 */
	private static function redirect_target( array $response ): ?string {
		$status = (int) wp_remote_retrieve_response_code( $response );
		if ( ! in_array( $status, self::REDIRECT_STATUSES, true ) ) {
			return null;
		}

		// An array means the header was repeated: ambiguous, so refused.
		$location = wp_remote_retrieve_header( $response, 'location' );
		if ( ! is_string( $location ) || '' === $location ) {
			return null;
		}

		return self::is_maps_url( $location ) ? $location : null;
	}

	/**
	 * Whether a URL is a Google Maps page on an allowed host.
	 *
	 * @param string $url Candidate URL.
	 * @return bool
	 */
	private static function is_maps_url( string $url ): bool {
		$parts = self::plain_https_parts( $url );
		if ( null === $parts || ! in_array( $parts['host'], self::MAPS_HOSTS, true ) ) {
			return false;
		}

		if ( 'maps.google.com' === $parts['host'] ) {
			return true;
		}

		$path = $parts['path'] ?? '';

		return '/maps' === $path || str_starts_with( $path, '/maps/' );
	}

	/**
	 * Parse an absolute https URL with no userinfo or port.
	 *
	 * @param string $url Candidate URL.
	 * @return array|null Parts from wp_parse_url(), host lower-cased; null if refused.
	 */
	private static function plain_https_parts( string $url ): ?array {
		$parts = wp_parse_url( $url );
		if ( ! is_array( $parts ) || 'https' !== strtolower( $parts['scheme'] ?? '' ) || empty( $parts['host'] ) ) {
			return null;
		}
		if ( isset( $parts['user'] ) || isset( $parts['pass'] ) || isset( $parts['port'] ) ) {
			return null;
		}
		$parts['host'] = strtolower( $parts['host'] );

		return $parts;
	}
}
