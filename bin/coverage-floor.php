<?php
/**
 * Fail when line coverage in a Clover report is under a floor.
 *
 * Usage: php bin/coverage-floor.php coverage/clover.xml 80
 *
 * @package GeoTagr
 */

declare(strict_types=1);

// phpcs:disable WordPress.WP.AlternativeFunctions,WordPress.Security.EscapeOutput -- CLI script, no WordPress loaded.

[ , $report, $floor ] = $argv + array( null, 'coverage/clover.xml', '80' );

$xml = is_readable( (string) $report ) ? simplexml_load_file( (string) $report ) : false;
if ( false === $xml || ! isset( $xml->project->metrics ) ) {
	fwrite( STDERR, "No Clover report at {$report}.\n" );
	exit( 1 );
}

$metrics = $xml->project->metrics;
$total   = (int) $metrics['statements'];
$covered = (int) $metrics['coveredstatements'];
$percent = $total > 0 ? 100 * $covered / $total : 0.0;

printf( "Line coverage: %.2f%% (%d/%d), floor %s%%.\n", $percent, $covered, $total, $floor );
exit( $percent < (float) $floor ? 1 : 0 );
