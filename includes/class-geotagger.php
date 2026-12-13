<?php
/**
 * Plugin bootstrap.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Main plugin class — instantiated once from the main plugin file.
 */
class GeoTagger {

	/**
	 * Bind all hooks.
	 */
	public function init(): void {
		$settings            = new Settings();
		$settings_page       = new SettingsPage();
		$proxy               = new GeocodeProxy();
		$link_resolver       = new MapLinkResolver();
		$meta                = new Meta();
		$location            = new LocationTaxonomy();
		$block_editor        = new BlockEditor();
		$metabox             = new Metabox();
		$location_name_block = new LocationNameBlock();
		$quickpostr          = new QuickPostr();
		$privacy             = new Privacy( $location );

		// Bundled translations: the plugin is distributed from GitHub, so there
		// are no wordpress.org language packs for core to load just-in-time.
		add_action(
			'init',
			static function (): void {
				load_plugin_textdomain( 'geotagr', false, dirname( plugin_basename( GEOTAGR_PLUGIN_FILE ) ) . '/languages' );
			},
			1
		);

		add_action( 'admin_init', array( Settings::class, 'add_privacy_policy_content' ) );
		add_action( 'admin_init', array( Settings::class, 'migrate_removed_mapbox' ) );
		add_action( 'admin_notices', array( Settings::class, 'mapbox_removed_notice' ) );
		add_filter( 'wp_privacy_personal_data_exporters', array( $privacy, 'register_exporter' ) );
		add_filter( 'wp_privacy_personal_data_erasers', array( $privacy, 'register_eraser' ) );
		add_action( 'admin_menu', array( $settings, 'register' ) );
		add_action( 'admin_menu', array( $settings_page, 'register' ) );
		add_action( 'admin_enqueue_scripts', array( $settings_page, 'enqueue_assets' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( GEOTAGR_PLUGIN_FILE ), array( SettingsPage::class, 'add_action_links' ) );
		add_action( 'rest_api_init', array( $proxy, 'register' ) );
		add_action( 'rest_api_init', array( $link_resolver, 'register' ) );

		add_filter(
			'geo_tagr_allowed_post_types',
			// phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- filter signature; the saved setting replaces the default list.
			static fn( array $types ): array => Settings::get( 'allowed_post_types' )
		);

		add_action( 'init', array( $meta, 'register' ) );
		add_action(
			'init',
			static function () use ( $location ): void {
				$location->register( (bool) Settings::get( 'taxonomy_public' ) );
			}
		);
		add_action( 'geo_tagr_meta_saved', array( $location, 'sync' ), 10, 2 );
		add_action( 'transition_post_status', array( $location, 'sync_on_status_change' ), 10, 3 );
		add_filter( 'rest_' . LocationTaxonomy::TAXONOMY . '_query', array( $location, 'filter_rest_query' ) );
		add_filter( 'rest_prepare_' . LocationTaxonomy::TAXONOMY, array( $location, 'filter_rest_prepare' ), 10, 2 );
		add_action( 'template_redirect', array( $location, 'maybe_404_empty_archive' ) );

		// Toggling the public taxonomy changes rewrite rules; flush once, after registration.
		add_action( 'add_option_geotagr_settings', array( Settings::class, 'schedule_flush_on_change' ), 10, 2 );
		add_action( 'update_option_geotagr_settings', array( Settings::class, 'schedule_flush_on_change' ), 10, 2 );
		add_action( 'init', array( Settings::class, 'maybe_flush_rewrite_rules' ), 20 );
		add_action( 'init', array( $location_name_block, 'register' ) );
		add_action( 'enqueue_block_editor_assets', array( $block_editor, 'enqueue' ) );
		add_action( 'admin_enqueue_scripts', array( $block_editor, 'enqueue_classic' ) );
		add_action( 'add_meta_boxes', array( $metabox, 'register' ) );

		// QuickPostr's composer: the chip script is registered on init and the
		// extension on QuickPostr's own hook; both no-op without QuickPostr.
		add_action( 'init', array( $quickpostr, 'register_script' ) );
		add_action( 'quickpostr_register_extensions', array( $quickpostr, 'register_extension' ) );
		add_action( 'save_post', array( $metabox, 'save' ) );

		// Sync taxonomy terms when geo meta is written by any external caller
		// (e.g. QuickPostr's REST endpoint), including deletes (a REST write of
		// null removes the key). Uses shutdown so all four keys are guaranteed
		// to be saved before the sync runs.
		$geo_keys = Meta::keys();
		$pending  = array();

		$queue = static function ( $meta_id, $post_id, $meta_key ) use ( $geo_keys, &$pending ): void {
			if ( in_array( $meta_key, $geo_keys, true ) ) {
				$pending[ $post_id ] = true;
			}
		};

		add_action( 'added_post_meta', $queue, 10, 3 );
		add_action( 'updated_post_meta', $queue, 10, 3 );
		add_action( 'deleted_post_meta', $queue, 10, 3 );

		// Dequeue posts already synced by the explicit save path (metabox / block editor)
		// so the shutdown handler doesn't duplicate the work.
		add_action(
			'geo_tagr_meta_saved',
			static function ( int $post_id ) use ( &$pending ): void {
				unset( $pending[ $post_id ] );
			}
		);

		add_action(
			'shutdown',
			static function () use ( &$pending ): void {
				foreach ( array_keys( $pending ) as $post_id ) {
					Meta::fire_saved_action( $post_id );
				}
			}
		);
	}
}
