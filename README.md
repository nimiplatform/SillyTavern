> **Independent Nimi adaptation** of [SillyTavern/SillyTavern](https://github.com/SillyTavern/SillyTavern)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# SillyTavern on Nimi

This adaptation keeps SillyTavern's JavaScript/jQuery UI, Express data services,
character cards, Persona, PromptManager, worlds, chats and AGPL-3.0 license.
Based on [SillyTavern](https://github.com/SillyTavern/SillyTavern), revision
`82b64a45c34facbc98ff4b9f33c067d3ccab6a17` (1.19.1).

Nimi supplies AI execution and configuration through the public Local App SDK
and the Desktop-supervised Electron Host. SillyTavern owns its characters,
conversation turns and business tool handlers.

## Run a workspace

In Nimi Home, sign in and enable Developer Mode. Use Node.js 24.24.0 or later in the 24.x series and pnpm 10.34.9.

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron --no
pnpm dev
```

Use the Nimi button at the edge of the window to choose a chat model and any media models you need. [Start a conversation](NIMI_APP.md) covers cards, personas and world books.

Keep the PC app running to use `pnpm dev:web` or `pnpm dev:mobile --realm local`. Allow access to the intended PC workspace in Home. Sign in to the SillyTavern account that owns the library if prompted. On Android, confirm a pending file selection again after reconnecting.

## Conversations and generation

Switching the active text model cancels pending work and resets model-specific replay state. Existing messages, alternative replies and world books remain in the library. When a media response is interrupted, use the saved record to check the original submission. Checking an existing result never starts a second job.

The active connection controls which attachments and generation options are available. Provider-specific prefill, raw reasoning, token probabilities and unsupported request options remain unavailable. Review each reply against the character card and world book.

Generation controls have an **Override Nimi resource default** checkbox. New
settings leave these overrides unset. Turning an override off keeps its saved
value. Turning it on sends that value unchanged, including values a selected
resource may reject. Existing saved settings and imported presets retain their
explicit values. Tool calls and structured replies wait for a complete model
step even when streaming display is enabled. Plain text can appear as generated.

## Storage

Business data lives at `~/Library/Application Support/SillyTavern-Nimi` on macOS
and `%APPDATA%/SillyTavern-Nimi` on Windows. It is independent of the Nimi account
and Electron Host profile. Development and installation use this same business
root. Export and import character cards, chats and data backups to move to another
machine or root. Browser drafts are profile-local. Nimi uninstall does not
remove this App-owned business data.

## Tests and builds

Run `pnpm typecheck` before building. It checks the TypeScript host and Capacitor configuration, the Nimi JavaScript and JSX sources, their declarations and tests, and the complete SillyTavern modules changed by the integration. Keep the shared entry lists in `scripts/check-nimi-types.mjs` current when adapting another upstream module. The server and renderer use their own `jsconfig.json` settings. The generated renderer bundle takes its types from the source entry.

Use `pnpm lint --ignore-path=.gitignore --quiet` and `pnpm test:app` for the upstream JavaScript checks. Running `tsc` over either entire editor project also diagnoses imported third-party scripts and unrelated upstream code. Those commands can report errors on the upstream revision.

`pnpm test:app` runs the unit tests and the Web and Android integration suites. For the upstream browser tests, point `ST_BASE_URL` to the supervised renderer and run `pnpm --dir tests exec playwright test`. Use `pnpm build` for the desktop renderer and host, `pnpm build:web:release` for the web bundle and `pnpm build:mobile` with `NIMI_DEV_REALM=local` for the local Android renderer.

## Resources

- [Upstream](https://github.com/SillyTavern/SillyTavern)
- [SillyTavern documentation](https://docs.sillytavern.app/)

## License

AGPL-3.0. Original project attribution and LICENSE are retained.
