# tetrip

Command-line tool for **tetrip** - event-driven Android UI test automation.

This package provides the `tetrip` CLI: it installs the bundled daemon APK, opens the ADB tunnel, scaffolds new projects, runs your test suite via Vitest, and serves the live device inspector and trace viewer.

## Install

```bash
npm install --save-dev tetrip @tetrip/client
```

## Usage

```bash
npx tetrip install           # push the daemon APK to every connected device
npx tetrip connect           # start the daemon and open the ADB tunnel
npx tetrip init              # scaffold tetrip.config.ts and a starter test
npx tetrip run               # run the test suite
```

For the full quickstart, locator API, fixtures, and trace-viewer docs see the **[main README](https://github.com/pdobrzynski/tetrip#readme)**.

## License

MIT - see [LICENSE](https://github.com/pdobrzynski/tetrip/blob/master/LICENSE).
