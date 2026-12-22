# P-BOX Desktop

A local Electron desktop client for macOS arm64 and Windows x64. MIT licensed application code. The separately built [P-BOX Core](https://github.com/Nobody2088/p-box-core) is a GPL-licensed independent fork with upstream attribution in its repository. No affiliation with upstream projects is implied. The proxy core, rule databases and third-party assets retain their own licenses.

## Install 0.0.2

Open [Releases](https://github.com/Nobody2088/p-box-desktop/releases/latest) and select the **mac-arm64.dmg** (Apple silicon) or **win-x64-setup.exe** (64-bit Windows). The application-layer ZIP files are for the built-in updater, not first installs. Existing local prototype builds labelled 1.0.0 require a one-time manual replacement. The public release series starts at **0.0.1**. macOS builds use ad hoc signing only. Windows installers have no Authenticode signature. Verify published file hashes before opening installers.

Installers contain an empty profile and a verified copy of [P-BOX Core v1.14.10 revision 1, including corresponding GPL source](https://github.com/Nobody2088/p-box-core/tree/v1.14.10). No privileged helper is installed. TUN cannot be enabled without existing platform privileges. Do not run Electron as root.

### Desktop preview

English and Simplified Chinese are built in. Change language in the sidebar, Settings, or the tray quick panel. Both windows follow the saved language. User-supplied names and raw diagnostic logs retain their original text.

These previews use actual Electron rendering, synthetic local samples, a simulated origin and the earlier English preview dictionary. Some labels differ from the shipped interface.

| Snowfall | Orbit |
|---|---|
| ![Snowfall](docs/snow.png) | ![Orbit and network path](docs/orbit.png) |
| **Deep sea** | **Failover and proxy chains** |
| ![Deep sea](docs/deep.png) | ![Failover](docs/failover.png) |

## Operations

In Settings, the maintenance section includes optional subscription refresh, failover candidate ranking, network change actions, local incident history and encrypted backup/restore. All automatic responses are off by default. Cloudflare selection uses only explicitly chosen existing nodes. It never updates a Cloudflare account. Process rules require platform support for process identification. Domain patterns use the core's regular expression engine.

Backups include node and subscription credentials. Use a unique password and store the encrypted file securely. Restore only files from a trusted source. Caches, binaries, operating-system proxy leases and machine-specific permissions are excluded. A restore disables automatic connection and active integrations.

Desktop and core updates are checked on request against separate GitHub releases and pinned Ed25519 keys. The application update changes the Electron application archive, not the Electron runtime or launcher. Core updates use the upstream baseline version and an independent numeric revision. Installation requires disconnection and a restart. Interrupted trial starts revert to the prior version. Use the rollback control in Settings for a previously installed update. Replacement of the installed launcher or keys requires a new installer.

## Build from source

Use Node.js 22, npm and the build requirements of electron-builder on macOS. Clone this repository and run:

```sh
npm ci
npm run resources -- --target darwin-arm64
npm run build
npm start
npm run pack:mac -- --skip-resources
```

For Windows x64 cross-packaging on macOS replace `darwin-arm64` with `win32-x64` and run `npm run pack:win -- --skip-resources` instead of starting the Windows build locally. The resource step downloads the separately signed core. To build the core from [matching source](https://github.com/Nobody2088/p-box-core/tree/v1.14.10), follow that repository's instructions and supply a trusted local executable via `PBOX_CORE_FILE`. Cross builds also use a host core for rule compilation, configurable via `PBOX_RULE_COMPILER`.

The resource script generates an empty profile. Rule assets come from pinned [sing-geoip](https://github.com/SagerNet/sing-geoip/tree/c948ee42f8a031c96bda72b172dc97a9906083d5) and [sing-geosite](https://github.com/SagerNet/sing-geosite/tree/e544a9dda8539174c1d2682c331bdea1352d5ad3) rule-set snapshots, plus two local example rules compiled from JSON under scripts. Their upstream [GeoIP](https://github.com/SagerNet/sing-geoip/blob/main/LICENSE) and [geosite](https://github.com/SagerNet/sing-geosite/blob/main/LICENSE) notices apply. Build-time hashes are in `scripts/rule-lock.json`. For offline builds set `PBOX_RULESET_DIR` to a local directory with the files listed in `scripts/rule-names.json`.

Do not commit real subscriptions, profiles, cache files, private keys, or compiled applications. Optional diagnostic services may contact third parties. Review network settings before enabling them. Normal builds are not notarized and include no privileged system service.

# P-BOX desktop release tools

The manifest verifier is provided under MIT. Releases contain application updates only, without the separate core or user profiles.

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
