<?php
/**
 * What GeoTagr's REST routes share: the namespace and a per-user rate limit.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Namespace, route URLs and the request budget for GeoTagr's REST routes.
 *
 * @since 0.14.0
 */
class Rest {

	/**
	 * REST namespace of every GeoTagr route.
	 */
	public const NAMESPACE = 'geotagr/v1';

	/**
	 * Requests one user may make to the outbound routes per window.
	 *
	 * The editors pace lookups at one a second, so a user typing and
	 * searching steadily stays well under this.
	 */
	private const RATE_LIMIT = 60;

	/**
	 * Transient key prefix for the per-user request counters.
	 */
	private const RATE_PREFIX = 'geotagr_rate_';

	/**
	 * Absolute URL of a GeoTagr route, for the editor scripts.
	 *
	 * @param string $route Route path, starting with a slash.
	 * @return string
	 */
	public static function url( string $route ): string {
		return rest_url( self::NAMESPACE . $route );
	}

	/**
	 * Count one request against the current user's budget.
	 *
	 * The proxy spends the site's Google quota and the link resolver makes
	 * a server-side request, so both are capped per user. The window is
	 * fixed: it starts with the first request and lasts a minute.
	 *
	 * @return \WP_Error|null Error with status 429 once the budget is spent.
	 */
	public static function consume_rate_limit(): ?\WP_Error {
		$user_id = get_current_user_id();

		/**
		 * Filters how many outbound lookups one user may make per minute.
		 *
		 * Covers the geocode proxy and the map-link resolver together.
		 * Return 0 to remove the limit.
		 *
		 * @since 0.14.0
		 *
		 * @param int $limit   Requests per minute. Default 60.
		 * @param int $user_id Current user ID.
		 */
		$limit = (int) apply_filters( 'geo_tagr_rate_limit', self::RATE_LIMIT, $user_id );
		if ( $limit <= 0 ) {
			return null;
		}

		$key    = self::RATE_PREFIX . $user_id;
		$now    = time();
		$window = get_transient( $key );
		if ( ! is_array( $window ) || ( $window['until'] ?? 0 ) <= $now ) {
			$window = array(
				'count' => 0,
				'until' => $now + MINUTE_IN_SECONDS,
			);
		}

		if ( $window['count'] >= $limit ) {
			return new \WP_Error(
				'geotagr_rate_limited',
				__( 'Too many location lookups. Wait a minute and try again.', 'geotagr' ),
				array( 'status' => 429 )
			);
		}

		++$window['count'];
		set_transient( $key, $window, max( 1, $window['until'] - $now ) );

		return null;
	}
}
