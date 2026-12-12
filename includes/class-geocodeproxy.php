<?php
/**
 * Server-side geocoding proxy — required for APIs that block CORS (Google Places).
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers a REST endpoint that proxies Google Places API calls server-side,
 * keeping the API key out of the browser and sidestepping CORS restrictions.
 *
 * Nominatim and Mapbox support CORS and are called directly from JS.
 */
class GeocodeProxy {

	private const ROUTE     = '/geocode';
	private const NAMESPACE = 'geotagr/v1';

	private const GOOGLE_PLACES_SEARCH = 'https://places.googleapis.com/v1/places:searchText';
	private const GOOGLE_PLACES_NEARBY = 'https://places.googleapis.com/v1/places:searchNearby';
	private const GOOGLE_GEOCODE       = 'https://maps.googleapis.com/maps/api/geocode/json';

	/**
	 * Transient key prefix for cached results.
	 */
	private const CACHE_PREFIX = 'geotagr_geo_';

	/**
	 * Geocoding API `status` values that mean the request failed.
	 *
	 * `ZERO_RESULTS` is absent on purpose: it is a valid, empty answer.
	 */
	private const GOOGLE_ERROR_STATUSES = array( 'REQUEST_DENIED', 'OVER_QUERY_LIMIT', 'INVALID_REQUEST', 'UNKNOWN_ERROR' );

	/**
	 * Response header marking a result built from only one of two upstream calls.
	 *
	 * Such a result is returned but never cached.
	 */
	private const PARTIAL_HEADER = 'X-GeoTagr-Partial';

	/**
	 * Whether the current user may call the proxy.
	 *
	 * Anyone who can edit posts, or the posts of any post type GeoTagr is
	 * enabled for: a post type with its own capabilities (e.g.
	 * `edit_events`) needs address search without holding `edit_posts`.
	 * On a site where GeoTagr only covers `post`, this is `edit_posts`.
	 *
	 * @since 0.10.0 Was `edit_posts` only.
	 *
	 * @return bool
	 */
	public static function can_geocode(): bool {
		$allowed = current_user_can( 'edit_posts' );

		if ( ! $allowed ) {
			foreach ( Settings::allowed_post_types() as $post_type ) {
				$object = get_post_type_object( (string) $post_type );
				if ( $object && current_user_can( $object->cap->edit_posts ) ) {
					$allowed = true;
					break;
				}
			}
		}

		/**
		 * Filters whether the current user may use the geocoding proxy.
		 *
		 * The proxy spends the site's Google API quota, so sites can narrow
		 * (or widen) who reaches it.
		 *
		 * @since 0.10.0
		 *
		 * @param bool $allowed Whether the user can edit posts of an allowed post type.
		 * @param int  $user_id Current user ID.
		 */
		return (bool) apply_filters( 'geo_tagr_can_geocode', $allowed, get_current_user_id() );
	}

	/**
	 * Absolute URL of the proxy route, for the editor scripts.
	 *
	 * @return string
	 */
	public static function url(): string {
		return rest_url( self::NAMESPACE . self::ROUTE );
	}

	/**
	 * Register the REST route.
	 */
	public function register(): void {
		register_rest_route(
			self::NAMESPACE,
			self::ROUTE,
			array(
				'methods'             => \WP_REST_Server::READABLE,
				'callback'            => array( $this, 'handle' ),
				'permission_callback' => array( self::class, 'can_geocode' ),
				'args'                => array(
					'type'  => array(
						'required'          => true,
						'type'              => 'string',
						'enum'              => array( 'forward', 'reverse' ),
						'sanitize_callback' => 'sanitize_key',
					),
					'query' => array(
						'type'              => 'string',
						'sanitize_callback' => 'sanitize_text_field',
					),
					'lat'   => array(
						'type'              => 'number',
						'validate_callback' => static fn( $v ): bool => is_numeric( $v ) && abs( (float) $v ) <= Meta::MAX_LAT,
					),
					'lng'   => array(
						'type'              => 'number',
						'validate_callback' => static fn( $v ): bool => is_numeric( $v ) && abs( (float) $v ) <= Meta::MAX_LNG,
					),
				),
			)
		);
	}

	/**
	 * Route the request to the correct provider handler.
	 *
	 * @param \WP_REST_Request $request Incoming REST request.
	 * @return \WP_REST_Response|\WP_Error
	 */
	public function handle( \WP_REST_Request $request ): \WP_REST_Response|\WP_Error {
		$provider = Settings::get( 'geocoding_provider' );
		$api_key  = Settings::get( 'geocoding_api_key' );

		if ( 'google' !== $provider || empty( $api_key ) ) {
			return new \WP_Error(
				'geotagr_no_proxy_needed',
				__( 'This provider does not require a server-side proxy.', 'geotagr' ),
				array( 'status' => 400 )
			);
		}

		$type = $request->get_param( 'type' );
		$lat  = $request->get_param( 'lat' );
		$lng  = $request->get_param( 'lng' );

		if ( 'forward' === $type ) {
			$query = $request->get_param( 'query' );
			if ( empty( $query ) ) {
				return new \WP_Error( 'geotagr_missing_query', __( 'query is required for forward geocoding.', 'geotagr' ), array( 'status' => 400 ) );
			}
			$bias = ( null !== $lat && null !== $lng )
				? array(
					'lat' => (float) $lat,
					'lng' => (float) $lng,
				)
				: null;

			$cache_key = $this->cache_key( 'forward', $query, $bias );
			$cached    = get_transient( $cache_key );
			if ( is_array( $cached ) ) {
				return new \WP_REST_Response( $cached, 200 );
			}

			$result = $this->google_forward( $query, $api_key, $bias );
			return $this->finish( $result, $cache_key, $request );
		}

		if ( null === $lat || null === $lng ) {
			return new \WP_Error( 'geotagr_missing_coords', __( 'lat and lng are required for reverse geocoding.', 'geotagr' ), array( 'status' => 400 ) );
		}

		$cache_key = $this->cache_key(
			'reverse',
			'',
			array(
				'lat' => (float) $lat,
				'lng' => (float) $lng,
			)
		);
		$cached    = get_transient( $cache_key );
		if ( is_array( $cached ) ) {
			return new \WP_REST_Response( $cached, 200 );
		}

		$result = $this->google_reverse( (float) $lat, (float) $lng, $api_key );
		return $this->finish( $result, $cache_key, $request );
	}

	/**
	 * Filter a successful result, cache it, and return it.
	 *
	 * @param \WP_REST_Response|\WP_Error $result    Provider result.
	 * @param string                      $cache_key Transient key for this input.
	 * @param \WP_REST_Request            $request   Incoming REST request.
	 * @return \WP_REST_Response|\WP_Error
	 */
	private function finish( \WP_REST_Response|\WP_Error $result, string $cache_key, \WP_REST_Request $request ): \WP_REST_Response|\WP_Error {
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		/**
		 * Filters a geocoding result before it is cached and returned.
		 *
		 * @param array            $data    Normalised result data.
		 * @param \WP_REST_Request $request The proxy request.
		 */
		$data = (array) apply_filters( 'geo_tagr_geocode_result', $result->get_data(), $request );

		/**
		 * Filters how long geocoding results are cached, in seconds.
		 *
		 * Inputs are immutable, so a long TTL is safe; set 0 to disable caching.
		 *
		 * @param int $ttl Cache lifetime in seconds.
		 */
		$ttl = (int) apply_filters( 'geo_tagr_geocode_cache_ttl', DAY_IN_SECONDS );
		if ( $ttl > 0 && ! isset( $result->get_headers()[ self::PARTIAL_HEADER ] ) ) {
			set_transient( $cache_key, $data, $ttl );
		}
		$result->set_data( $data );

		return $result;
	}

	/**
	 * Build the transient key for a request.
	 *
	 * @param string     $type  'forward' or 'reverse'.
	 * @param string     $query Forward query (empty for reverse).
	 * @param array|null $coords Optional { lat, lng }.
	 * @return string
	 */
	private function cache_key( string $type, string $query, ?array $coords ): string {
		$coord_part = $coords ? sprintf( '%.5f,%.5f', $coords['lat'], $coords['lng'] ) : '';
		return self::CACHE_PREFIX . md5( 'google|' . $type . '|' . $query . '|' . $coord_part );
	}

	/**
	 * Common wp_remote_* args, filterable.
	 *
	 * @param array $args Request-specific args (headers, body, method).
	 * @return array
	 */
	private function request_args( array $args ): array {
		$defaults = array(
			'timeout'    => 10,
			'user-agent' => 'GeoTagr/' . GEOTAGR_VERSION . '; ' . home_url( '/' ),
		);

		/**
		 * Filters the HTTP request arguments sent to the geocoding provider.
		 *
		 * @param array $args Arguments passed to wp_remote_get()/wp_remote_post().
		 */
		return apply_filters( 'geo_tagr_geocode_request_args', array_merge( $defaults, $args ) );
	}

	/**
	 * Decode an upstream Google response, or turn a failed one into an error.
	 *
	 * Places API (New) reports failures as a non-2xx status with an `error`
	 * object; the Geocoding API answers 200 with a failing `status` value.
	 * Both become a 502 so the client sees a failure and nothing is cached.
	 *
	 * @param array|\WP_Error $response Result of wp_remote_get()/wp_remote_post().
	 * @return array|\WP_Error Decoded body, or the failure.
	 */
	private function decode_upstream( array|\WP_Error $response ): array|\WP_Error {
		if ( is_wp_error( $response ) ) {
			return $response;
		}

		$code   = (int) wp_remote_retrieve_response_code( $response );
		$data   = (array) json_decode( wp_remote_retrieve_body( $response ), true );
		$status = (string) ( $data['error']['status'] ?? $data['status'] ?? '' );
		$failed = $code < 200 || $code >= 300 || isset( $data['error'] ) || in_array( $status, self::GOOGLE_ERROR_STATUSES, true );

		if ( ! $failed ) {
			return $data;
		}

		return new \WP_Error(
			'geotagr_upstream_error',
			sprintf(
				/* translators: %s: provider status, e.g. REQUEST_DENIED or HTTP 403. */
				__( 'The geocoding provider returned an error (%s). Check the API key and its restrictions.', 'geotagr' ),
				'' !== $status ? $status : 'HTTP ' . $code
			),
			array(
				'status'          => 502,
				'upstream_status' => '' !== $status ? $status : $code,
			)
		);
	}

	/**
	 * Forward geocode via Google Places Text Search.
	 *
	 * @param string     $query   User-supplied search string.
	 * @param string     $api_key Google API key.
	 * @param array|null $bias    Optional { lat, lng } to pass as a 50 km locationBias circle.
	 * @return \WP_REST_Response|\WP_Error
	 */
	private function google_forward( string $query, string $api_key, ?array $bias = null ): \WP_REST_Response|\WP_Error {
		$body = array(
			'textQuery' => $query,
			'pageSize'  => 5,
		);

		if ( $bias ) {
			$body['locationBias'] = array(
				'circle' => array(
					'center' => array(
						'latitude'  => $bias['lat'],
						'longitude' => $bias['lng'],
					),
					'radius' => 50000.0,
				),
			);
		}

		$response = wp_remote_post(
			self::GOOGLE_PLACES_SEARCH,
			$this->request_args(
				array(
					'headers' => array(
						'Content-Type'     => 'application/json',
						'X-Goog-Api-Key'   => $api_key,
						'X-Goog-FieldMask' => 'places.displayName,places.formattedAddress,places.location',
					),
					'body'    => wp_json_encode( $body ),
				)
			)
		);

		$data = $this->decode_upstream( $response );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		$raw = (array) ( $data['places'] ?? array() );

		if ( empty( $raw ) ) {
			return new \WP_REST_Response(
				array(
					'results'       => array(),
					'google_status' => 'ZERO_RESULTS',
				),
				200
			);
		}

		return new \WP_REST_Response(
			array_values(
				array_map(
					static function ( mixed $r ): array {
						$r = (array) $r;
						return array(
							'lat'     => isset( $r['location']['latitude'] ) ? (float) $r['location']['latitude'] : null,
							'lng'     => isset( $r['location']['longitude'] ) ? (float) $r['location']['longitude'] : null,
							'name'    => $r['displayName']['text'] ?? '',
							'address' => $r['formattedAddress'] ?? '',
						);
					},
					$raw
				)
			),
			200
		);
	}

	/**
	 * Reverse geocode via Google Places Nearby Search (New) + Geocoding API.
	 *
	 * Nearby Search finds the POI name; Geocoding gives the formatted address.
	 *
	 * @param float  $lat     Latitude.
	 * @param float  $lng     Longitude.
	 * @param string $api_key Google API key.
	 * @return \WP_REST_Response|\WP_Error
	 */
	private function google_reverse( float $lat, float $lng, string $api_key ): \WP_REST_Response|\WP_Error {
		$nearby = wp_remote_post(
			self::GOOGLE_PLACES_NEARBY,
			$this->request_args(
				array(
					'headers' => array(
						'Content-Type'     => 'application/json',
						'X-Goog-Api-Key'   => $api_key,
						'X-Goog-FieldMask' => 'places.displayName',
					),
					'body'    => wp_json_encode(
						array(
							'maxResultCount'      => 1,
							'locationRestriction' => array(
								'circle' => array(
									'center' => array(
										'latitude'  => $lat,
										'longitude' => $lng,
									),
									'radius' => 100.0,
								),
							),
						)
					),
				)
			)
		);

		$geocode = wp_remote_get(
			add_query_arg(
				array(
					'latlng' => "{$lat},{$lng}",
					'key'    => $api_key,
				),
				self::GOOGLE_GEOCODE
			),
			$this->request_args( array() )
		);

		$nearby_data  = $this->decode_upstream( $nearby );
		$geocode_data = $this->decode_upstream( $geocode );

		if ( is_wp_error( $nearby_data ) && is_wp_error( $geocode_data ) ) {
			return $geocode_data;
		}

		$partial = is_wp_error( $nearby_data ) || is_wp_error( $geocode_data );
		if ( is_wp_error( $nearby_data ) ) {
			$nearby_data = array();
		}
		if ( is_wp_error( $geocode_data ) ) {
			$geocode_data = array();
		}

		$result = new \WP_REST_Response(
			array(
				'lat'     => $lat,
				'lng'     => $lng,
				'name'    => (string) ( $nearby_data['places'][0]['displayName']['text'] ?? '' ),
				'address' => (string) ( $geocode_data['results'][0]['formatted_address'] ?? '' ),
			),
			200
		);

		if ( $partial ) {
			$result->header( self::PARTIAL_HEADER, '1' );
		}

		return $result;
	}
}
