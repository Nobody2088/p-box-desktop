# P-BOX Desktop

A local Electron desktop client for macOS arm64 and Windows x64. MIT licensed application code. The separately built [P-BOX Core](https://github.com/Nobody2088/p-box-core) is a GPL-licensed independent fork with upstream attribution in its repository. No affiliation with upstream projects is implied. The proxy core, rule databases and third-party assets retain their own licenses.

## Build

Use Node.js 20.19+, npm and Go 1.26.5. Clone the core repository beside this checkout. On macOS, run the following from this directory.

```sh
(cd ../p-box-core && ./build.sh darwin-arm64)
npm ci
npm run resources -- --target darwin-arm64
npm run build
npm start
npm run pack:mac -- --skip-resources
```

For Windows x64 cross-packaging on macOS replace `darwin-arm64` with `win32-x64` and use `npm run pack:win -- --skip-resources`. The packaging host requires the electron-builder dependencies for the selected target. The resource script generates an empty profile. It reads the P-BOX Core build output or a trusted build at `PBOX_CORE_FILE`. Set `PBOX_RULESET_DIR` to a local directory containing the public rule files listed in `scripts/rule-names.json` or allow the script to fetch the corresponding SagerNet rule-set branch files. Supply any unavailable or local-only rule sets via that directory. No account, private workspace or existing profile is required to compile the renderer.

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
