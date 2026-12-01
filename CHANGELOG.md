# Changelog

All notable changes to tetrip. `tetrip`, `@tetrip/client` and `create-tetrip` are released together under one version.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/). Until 1.0, a minor version may change the API.

## [0.1.1] - 2026-11-30

### Changed

- The daemon APK is now a release build: about 2.6 MB instead of 13.9 MB, and no longer debuggable. Its version matches the npm packages; it used to report 0.0.1. Run `npx tetrip install` after updating: the new daemon installs over the old one.
- Projects created with `npm create tetrip` depend on `^0.1.1` of `tetrip` and `@tetrip/client` instead of `latest`, so installs are reproducible.

### Fixed

- `launchApp()` and `resetApp()` on an app that isn't installed fail with "com.example.app is not installed on <device>" instead of the raw output of the launch command.
- `npm create tetrip` no longer prints Node's DEP0190 deprecation warning.
- The packages no longer contain leftover compiled files without sources.

### Security

- Updated `adm-zip` to 0.6.1, which fixes the advisories `npm audit` reported for 0.5.x.

### Documentation

- `locator.type()` replaces the text of the field, and its `append` and `keyDelayMs` options are now documented.

## [0.1.0] - 2026-11-30

First public release.

[0.1.1]: https://github.com/pdobrzynski/tetrip/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/pdobrzynski/tetrip/releases/tag/v0.1.0
