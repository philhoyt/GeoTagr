<?php
/**
 * REST tests for the geotagr/v1/resolve-link route.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

/**
 * Permission, input, redirect and output checks of the short-link resolver.
 */
class Test_MapLinkResolver_Integration extends WP_UnitTestCase {

	private const ROUTE = '/geotagr/v1/resolve-link';

	private const SHORT = 'https://maps.app.goo.gl/5F7vnV7bL5sAcTJL6';

	private const TARGET = 'https://www.google.com/maps/place/41.3,-81.6/@41.31957,-81.6201392,18.85z/data=!3d41.319722!4d-81.619444';

	/**
	 * Outgoing requests captured by the pre_http_request mock.
	 *
	 * @var array<int, array{url: string, args: array}>
	 */
	private array $http_calls = array();

	/**
	 * The response the mock returns.
	 *
	 * @var array|WP_Error
	 */
	private array|WP_Error $reply = array();

	/**
	 * Boot a fresh REST server, an editor, and a default 302 reply.
	 */
	public function set_up(): void {
		parent::set_up();

		global $wp_rest_server;
		$wp_rest_server = new WP_REST_Server();
		do_action( 'rest_api_init', $wp_rest_server );

		$this->http_calls = array();
		$this->reply      = $this->redirect( self::TARGET );
		add_filter( 'pre_http_request', array( $this, 'mock_http' ), 10, 3 );
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
	}

	/**
	 * Clean up.
	 */
	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'mock_http' ) );
		global $wp_rest_server;
		$wp_rest_server = null;
		parent::tear_down();
	}

	/**
	 * Record the request and return the canned reply.
	 *
	 * @param false|array|WP_Error $preempt Existing preempt value.
	 * @param array                $args    Request arguments.
	 * @param string               $url     Request URL.
	 * @return array|WP_Error
	 */
	public function mock_http( $preempt, array $args, string $url ): array|WP_Error {
		$this->http_calls[] = array(
			'url'  => $url,
			'args' => $args,
		);
		return $this->reply;
	}

	/**
	 * A fake HTTP response.
	 *
	 * @param int   $code    Status code.
	 * @param array $headers Response headers.
	 * @return array
	 */
	private function response( int $code, array $headers ): array {
		return array(
			'headers'  => $headers,
			'body'     => '',
			'response' => array(
				'code'    => $code,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * A 302 to the given location.
	 *
	 * @param string|array $location Location header value(s).
	 * @return array
	 */
	private function redirect( string|array $location ): array {
		return $this->response( 302, array( 'location' => $location ) );
	}

	/**
	 * Dispatch a GET to the route.
	 *
	 * @param string $url The link to resolve.
	 * @return WP_REST_Response
	 */
	private function get( string $url ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', self::ROUTE );
		$request->set_param( 'url', $url );
		return rest_get_server()->dispatch( $request );
	}

	/**
	 * A short link resolves to its Google Maps target, with one safe HEAD.
	 */
	public function test_resolves_short_link(): void {
		$response = $this->get( self::SHORT );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( 'url' => self::TARGET ), $response->get_data() );
		$this->assertCount( 1, $this->http_calls );
		$this->assertSame( self::SHORT, $this->http_calls[0]['url'] );
		$this->assertSame( 'HEAD', $this->http_calls[0]['args']['method'] );
		$this->assertSame( 0, $this->http_calls[0]['args']['redirection'] );
		$this->assertTrue( $this->http_calls[0]['args']['reject_unsafe_urls'] );
	}

	/**
	 * The resolver shares the per-user budget and stops fetching once it is spent.
	 */
	public function test_rate_limit_returns_429(): void {
		add_filter( 'geo_tagr_rate_limit', static fn(): int => 1 );

		$this->assertSame( 200, $this->get( self::SHORT )->get_status() );
		$limited = $this->get( self::SHORT );

		$this->assertSame( 429, $limited->get_status() );
		$this->assertCount( 1, $this->http_calls );
		remove_all_filters( 'geo_tagr_rate_limit' );
	}

	/**
	 * The older goo.gl/maps form is accepted.
	 */
	public function test_resolves_goo_gl_maps_link(): void {
		$this->assertSame( 200, $this->get( 'https://goo.gl/maps/abc123' )->get_status() );
	}

	/**
	 * Links that are not Google Maps short links are refused before any request.
	 *
	 * @dataProvider provide_refused_links
	 *
	 * @param string $url Link.
	 */
	public function test_refuses_other_links( string $url ): void {
		$this->assertSame( 400, $this->get( $url )->get_status() );
		$this->assertSame( array(), $this->http_calls );
	}

	/**
	 * Links the route must not fetch.
	 *
	 * @return array<string, array{string}>
	 */
	public static function provide_refused_links(): array {
		return array(
			'http'           => array( 'http://maps.app.goo.gl/abc' ),
			'lookalike host' => array( 'https://maps.app.goo.gl.evil.com/abc' ),
			'other site'     => array( 'https://example.com/maps/abc' ),
			'goo.gl non-map' => array( 'https://goo.gl/abc' ),
			'bare host'      => array( 'https://maps.app.goo.gl/' ),
			'with port'      => array( 'https://maps.app.goo.gl:8443/abc' ),
			'with userinfo'  => array( 'https://u:p@maps.app.goo.gl/abc' ),
			'loopback'       => array( 'https://127.0.0.1/abc' ),
		);
	}

	/**
	 * Redirect targets that are not google.com Maps pages are refused.
	 *
	 * @dataProvider provide_bad_targets
	 *
	 * @param array $reply Fake HTTP response.
	 */
	public function test_refuses_bad_targets( array $reply ): void {
		$this->reply = $reply;
		$response    = $this->get( self::SHORT );

		$this->assertSame( 422, $response->get_status() );
		$this->assertSame( 'geotagr_link_not_a_map', $response->get_data()['code'] );
	}

	/**
	 * Responses the route must not pass on.
	 *
	 * @return array<string, array{array}>
	 */
	public function provide_bad_targets(): array {
		return array(
			'other site'        => array( $this->redirect( 'https://example.com/' ) ),
			'lookalike suffix'  => array( $this->redirect( 'https://google.com.evil.com/maps' ) ),
			'lookalike maps'    => array( $this->redirect( 'https://maps.google.evil.com/' ) ),
			'userinfo'          => array( $this->redirect( 'https://user@www.google.com/maps' ) ),
			'port'              => array( $this->redirect( 'https://www.google.com:8443/maps' ) ),
			'not /maps'         => array( $this->redirect( 'https://www.google.com/mapsfoo' ) ),
			'other google page' => array( $this->redirect( 'https://www.google.com/search?q=1' ) ),
			'other google tld'  => array( $this->redirect( 'https://www.google.co.uk/maps' ) ),
			'http'              => array( $this->redirect( 'http://www.google.com/maps' ) ),
			'relative'          => array( $this->redirect( '/maps/place/1,2' ) ),
			'repeated header'   => array( $this->redirect( array( self::TARGET, self::TARGET ) ) ),
			'missing header'    => array( $this->response( 302, array() ) ),
			'200 with location' => array( $this->response( 200, array( 'location' => self::TARGET ) ) ),
			'404 with location' => array( $this->response( 404, array( 'location' => self::TARGET ) ) ),
		);
	}

	/**
	 * A maps.google.com target is accepted on any path.
	 */
	public function test_accepts_maps_subdomain(): void {
		$this->reply = $this->redirect( 'https://maps.google.com/?q=41.3,-81.6' );
		$this->assertSame( 200, $this->get( self::SHORT )->get_status() );
	}

	/**
	 * A transport failure is a 502.
	 */
	public function test_transport_error_is_502(): void {
		$this->reply = new WP_Error( 'http_request_failed', 'down' );
		$response    = $this->get( self::SHORT );

		$this->assertSame( 502, $response->get_status() );
		$this->assertSame( 'geotagr_link_unreachable', $response->get_data()['code'] );
	}

	/**
	 * Anonymous callers are rejected before any request.
	 */
	public function test_anonymous_is_rejected(): void {
		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->get( self::SHORT )->get_status() );
		$this->assertSame( array(), $this->http_calls );
	}

	/**
	 * Subscribers (no edit_posts) are rejected before any request.
	 */
	public function test_subscriber_is_rejected(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$this->assertSame( 403, $this->get( self::SHORT )->get_status() );
		$this->assertSame( array(), $this->http_calls );
	}
}
