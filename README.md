# P-BOX Desktop

A local Electron desktop client for macOS arm64 and Windows x64. MIT licensed application code. The separately built [P-BOX Core](https://github.com/Nobody2088/p-box-core) is a GPL-licensed independent fork with upstream attribution in its repository. No affiliation with upstream projects is implied. The proxy core, rule databases and third-party assets retain their own licenses.

## Install 0.0.10

Open [Releases](https://github.com/Nobody2088/p-box-desktop/releases/latest) and select the **mac-arm64.dmg** (Apple silicon) or **win-x64-setup.exe** (64-bit Windows). The application-layer ZIP files are for the built-in updater, not first installs. Existing local prototype builds labelled 1.0.0 require a one-time manual replacement. The public release series starts at **0.0.1**. macOS builds use ad hoc signing only. Windows installers have no Authenticode signature. Verify published file hashes before opening installers.

Installers contain an empty profile and a copy of P-BOX Core v1.14.12 revision 6 built from the corresponding GPL source in `../p-box-core`. TUN uses a temporary network helper. Run the application as a normal user. Approve the system prompt on macOS or Windows when connecting. The app never requests your password directly and installs no permanent privileged service. Cancelling restores the previous mode. An enabled TUN may request approval again when the core restarts. Before upgrading a previous desktop installation, update the app to 0.0.4 first, then update the core to revision 2 or later. The standard system proxy remains usable without temporary TUN access.

### Desktop preview

English and Simplified Chinese are built in. Change language in the sidebar, Settings, or the tray quick panel. Both windows follow the saved language. User-supplied names and raw diagnostic logs retain their original text.

These previews use actual Electron rendering, synthetic local samples, a simulated origin and the earlier English preview dictionary. Some labels differ from the shipped interface.

| Snowfall | Orbit |
|---|---|
| ![Snowfall](docs/snow.png) | ![Orbit and network path](docs/orbit.png) |
| **Deep sea** | **Failover and proxy chains** |
| ![Deep sea](docs/deep.png) | ![Failover](docs/failover.png) |

## Operations

In Settings, the maintenance section includes optional subscription refresh, failover candidate ranking, network change actions, local incident history and encrypted backup/restore. All automatic responses are off by default. Process rules require platform support for process identification. Domain patterns use the core's regular expression engine.

Backups include node and subscription credentials. Use a unique password and store the encrypted file securely. Restore only files from a trusted source. Caches, binaries, operating-system proxy leases and machine-specific permissions are excluded. A restore disables automatic connection and active integrations.

In Settings → Independent Updates you can separately turn on startup checks, periodic checks, background downloads and unattended installation. All are off by default. Checks contact the two public GitHub repositories. Automatic installation waits for a disconnected, hidden window without detected active editing or speed tests. Save work first. A confirmed manual update can interrupt connections. The app attempts to restore its previous connection, preserving external changes to system proxy settings. Application updates restart P-BOX. Core updates restart only a previously running core. Different Ed25519 keys authenticate the app and core releases. Use rollback to recover a previous version, or repair the current core revision from the matching latest release.

The standard macOS installation in /Applications and the per-user Windows installation under %LOCALAPPDATA%/Programs/P-BOX also support a signed full-package replacement. Use the normal installer for custom or managed locations. Full replacements stage a sibling directory, keep the old installation and watch for a successful startup. A legacy release predating 0.0.3 cannot consume a connection restore ticket on rollback. Windows uses the current user's WinINet settings, where permitted. TUN requires existing privileges and a working driver. The app has no automatic elevation service.

Install Go 1.26 or newer before building. The renderer build also cross-compiles the unprivileged native helpers from the native directory. Run that step even when preparing a Windows build on macOS.


## Build from source

Use Node.js 22, npm and the build requirements of electron-builder on macOS. The [0.0.10 release](https://github.com/Nobody2088/p-box-desktop/releases/tag/v0.0.10) includes the corresponding GPL core source (`P-BOX-Core-1.14.12-r6-source.tar.gz`). Extract it next to this checkout as `../p-box-core` and run `bash ../p-box-core/build.sh darwin-arm64` and `bash ../p-box-core/build.sh win32-x64` with Go 1.26.5 to prepare both pinned helpers. Then run:

```sh
npm ci
npm run resources -- --target darwin-arm64
npm run build
npm start
npm run pack:mac -- --skip-resources
```

For Windows x64 cross-packaging on macOS replace `darwin-arm64` with `win32-x64` and run `npm run pack:win -- --skip-resources` instead of starting the Windows build locally. The resource step prefers local `../p-box-core/out/<target>/p-box-core` builds when present, otherwise it tries to download the separately signed release. To use another trusted local executable supply `PBOX_CORE_FILE`; `PBOX_CORE_ROOT` selects the matching core and TUN helpers. Cross builds also use a host core for rule compilation, configurable via `PBOX_RULE_COMPILER`.

The resource script generates an empty profile. Rule assets come from pinned [sing-geoip](https://github.com/SagerNet/sing-geoip/tree/c948ee42f8a031c96bda72b172dc97a9906083d5) and [sing-geosite](https://github.com/SagerNet/sing-geosite/tree/e544a9dda8539174c1d2682c331bdea1352d5ad3) rule-set snapshots, plus two local example rules compiled from JSON under scripts. Their upstream [GeoIP](https://github.com/SagerNet/sing-geoip/blob/main/LICENSE) and [geosite](https://github.com/SagerNet/sing-geosite/blob/main/LICENSE) notices apply. Build-time hashes are in `scripts/rule-lock.json`. For offline builds set `PBOX_RULESET_DIR` to a local directory with the files listed in `scripts/rule-names.json`.

Do not commit real subscriptions, profiles, cache files, private keys, or compiled applications. Optional diagnostic services may contact third parties. Review network settings before enabling them. Normal builds are not notarized and include no privileged system service.

# P-BOX desktop release tools

The manifest verifier is provided under MIT. Application-layer archives omit the core. Complete installation archives include the packaged core and public resource files. Neither contains user data.

## Verify a release

Use Node.js 20 or later. Obtain the signed manifest and matching ZIP from the same stable release. Verify with an independently trusted copy of the tool and key.

```sh
node manifest.cjs verify "$ZIP" "$MANIFEST"
```

A successful verification checks the Ed25519 signature, file length and SHA-256 digest. It does not install software. Never use an untrusted replacement key.

## Maintainers

Publish only redistributable packages. Use a stable tag `vMAJOR.MINOR.PATCH` matching the enclosed version. For each target (`darwin-arm64` or `win32-x64`), name the file `P-BOX-VERSION-TARGET.zip`. Sign on a trusted offline machine. Keep the private key outside the checkout.

```sh
node manifest.cjs sign "$ZIP" "$VERSION" "$TARGET" "$PRIVATE_KEY_PATH"
node manifest.cjs verify "$ZIP" "manifest-$TARGET.json"
```

Attach the ZIP and matching `manifest-TARGET.json` to the same GitHub release. Omit unsupported targets. No release means no update. A manifest signs the exact bytes of its Base64-decoded payload prefixed with the ASCII string `P-BOX-desktop-update-v1` followed by one zero byte. The client pins the public key independently and must reject mismatched platforms and downgrades.

Never upload private keys, account credentials, node lists, backups, machine settings or unapproved dependencies.

### Full package manifest

After independently validating both platform packages and their bundled ASAR files, run `node scripts/full-manifest.cjs release /path/to/offline-key /path/to/output` on the signing machine. Publish both full ZIP files and their corresponding full-TARGET.json manifests alongside the application-layer update assets. The Ed25519 signature covers the domain P-BOX-full-v1, a zero byte and the exact manifest payload. Keep signing keys offline.

The resource step reads local `out/<target>/tun-agent.bin` helpers from `PBOX_CORE_ROOT` (default `../p-box-core`) when present, or obtains them from the core release, and always checks SHA-256 pins. The current pins match P-BOX Core 1.14.12 revision 6 built with Go 1.26.5 for both desktop targets. On macOS the native proxy reader is read-only. System proxy changes use serialized `networksetup` commands with readback checks. P-BOX does not request or cache administrator credentials for these changes. System policy and temporary TUN privileges are separate.
