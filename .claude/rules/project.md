---
paths:
  - "**/*.php"
  - "**/*.js"
  - "**/*.jsx"
  - "**/*.scss"
  - "**/*.css"
  - "**/block.json"
  - "**/composer.json"
  - "**/package.json"
---
# Project: GeoTagr

- Slug: `geotagr`
- Text domain: `geotagr`
- PHP minimum: 8.2
- WP minimum: 6.7
- Distribution: GitHub (Plugin Update Checker)
- Main file: `geotagr.php`
- Version constant: `GEOTAGR_VERSION`
- Identifier prefixes: `geo_tagr_` for post meta keys (`_geo_tagr_*`), the
  taxonomy and public PHP hooks, which are stored or third-party-facing and
  cannot be renamed without a migration. Everything new uses `geotagr`:
  `geotagr_` options and transients, `geotagr-` script handles, CSS classes
  and REST routes. Existing `geo-tagr-*` handles and classes stay as they are.
