# Verification · Sift 1.3.0

## Native tests

On a Windows x64 development machine, install the [build prerequisites](README.md#build), then run the following from the repository root.

```powershell
npm.cmd ci
npm.cmd run build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --release --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings
npm.cmd test
```

The release check passed 28 Rust tests, including the opt-in cross-drive round trip. The default suite skips that test. The cross-drive test requires a writable NTFS F drive for temporary fixtures. The app itself has no fixed Vault letter.

```powershell
cargo test --release --manifest-path src-tauri/Cargo.toml -- --include-ignored
```

Coverage includes profile migration, scan-only mode, a nested path on the reserved drive, Unicode paths, CSV output, scan cancellation, stale previews, volume changes, restore conflicts, copy verification, scheduled actions and simulated AI responses. Tests use disposable data. The optional junction fixture can be created with `.\scripts\prepare-fixture.ps1` before running the suite.

## UI checks

Install the isolated DOM test dependency under the ignored `.qa` folder.

```powershell
npm.cmd install --prefix .qa --no-save --ignore-scripts --no-fund --no-audit jsdom@28.1.0
npm.cmd run test:ui
```

All three scenarios passed on Node 24. The tests render the React app with a simulated Tauri bridge. They cover fresh setup, drive ordering and exclusion, a single-drive system, English and Vietnamese switching, retained selection, empty provider lists, Local AI without a key, the short guide, animation progression and reduced motion.

## Remaining manual checks

- Inspect animation pacing and text at different Windows display scales in light and dark themes. DOM tests do not measure visual smoothness.
- Test a clean install and an upgrade on a separate Windows account using disposable files.
- If using a third-party AI service, check its model list and response format. Automated tests use local test servers and no external credentials.
