Current candidate **1.19.8** syncs upstream [SillyTavern `release` 1.19.1](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17) (`82b64a45c34facbc98ff4b9f33c067d3ccab6a17`) and consumes published npm SDK **`^0.24.0-rc.10`** (`0.24.0-rc.10`), Kit **`^0.24.0-rc.16`** (`0.24.0-rc.16` / native `0.24.0-rc.16`), App Tools **`^0.16.0-rc.12`** (`0.16.0-rc.12`), Coding **`0.7.0`** and Electron **`^45.4.1`** (`45.4.1`) with a frozen `pnpm-lock.yaml` and no local `.tgz` overrides. `nimi.app.yaml` declares `public_slug: sillytavern` and bilingual `metadata.storefront` (`en` / `zh`, category `companions-worlds`, localized `NIMI_APP.md` / `NIMI_APP.zh.md`, and 16:9 WebP cover + 5-slide gallery under `assets/storefront/`). `.github/workflows/nimi-app-release.yml` and `.github/workflows/nimi-web-release.yml` are synchronized, and `pnpm run build:web:release` emits a hosted static Web bundle placing all executable `.js`/`.mjs`/`.css` assets under `/_releases/<version>/` alongside `nimi-web-bundle.json` (`https://sillytavern.nimi.xyz` / `org.nimiplatform.sillytavern.web`; public hosted Web release is managed separately). Earlier Catalog PC release `1.19.7` declared only `runtime.consume` and `integration.consume`; browser access requires PC **`1.19.8`** or newer (`integration.provide` for `org.nimiplatform.sillytavern.data.v1`).

## Upstream 1.19.1 sync, Windows PC 1.19.8 and hosted Web candidate — 2026-11-21

- **Upstream sync:** Merged `SillyTavern/SillyTavern` `release` (`06bde939fb1e9c4c8d8641d810f0a916b5bce127` → `82b64a45c34facbc98ff4b9f33c067d3ccab6a17`, `1.19.1`): message `<style>` closing-tag escaping (`public/scripts/chats.js`), CharX and BYAF character asset folder validation (`src/charx.js`, `src/endpoints/characters.js`, `tests/charx-assets.test.js`), and 404 checks for unknown user handles on `/api/users/delete` and `/api/users/backup`.
- **Engineering & packaging checks:** Clean frozen install, `nimi-app sync`, `nimi-app check --production`, `nimicoding sync --check`, `pnpm lint`, **449** Jest unit tests (26 suites) and **25** Web/mobile tests (including full 613-entry hosted static bundle + 1,344 ES module import graph verification and Registry `verifyHostedBundle` validation), `nimi-app build --target windows-x86_64 --production`, `nimi-app pack --target windows-x86_64 --production`, and `pnpm run build:web:release` passed.
- **PC & Web acceptance:** Resumed `dev-project-XFQ1z3OQiuFNXfhmTXGnxNVq` under supervised Electron on Windows (`Gemma 4 26B Q4 text-only v2`), verified upstream `<style>` `</style>` escaping in the live renderer, created World Book `钟楼馆藏志-20261121` (`银杏铜钥` → `北塔第七号樟木匣` / `霜降核目-739`) and character `钟楼档案员 ST-20261121`, completed a real Nimi chat turn recalling both facts, edited and saved `[PC已编辑保存·核验签章-ST20261121]`, and verified full reload persistence from `%APPDATA%/SillyTavern-Nimi` without regeneration. On `https://127.0.0.1:4491/`, verified HTTP 200 loading of the `/_releases/1.19.8/` static bundle and official `Halliday` sign-in (`org.nimiplatform.sillytavern.web.dev`), reaching `Waiting for your PC. For a new source, confirm it in Nimi Home on your PC.` (owner confirmation in PC Home required on the current Runtime before live Web-to-PC workspace readback; earlier Nov 14 Web acceptance on the same `data.v1` contract is retained below). Hosted Web omits a root Service Worker because `hosted-release-verification.mjs` requires `.js` under `/_releases/<version>/` and `apps/hosted-web/worker.mjs` does not emit `Service-Worker-Allowed: /`; `web-runtime.js` provides direct in-page workspace `fetch` and blob-backed media/CSS loading for hosted mode while PC-installed third-party extension `.js` modules remain PC-side under hosted `script-src 'self' 'wasm-unsafe-eval'`. **NOT-VERIFIED:** post-confirmation live Web readback on the current Runtime instance, macOS arm64 1.19.8 build/execution, production GitHub Release / Registry admission, and `https://sillytavern.nimi.xyz` online deployment.

## Local Android companion — 2026-11-14

The current chat-return repair candidate is
`.nimi/local/android-candidates/sillytavern-1.19.7-integration-kit-rc4-chat-return-20261115-051410-debug.apk`
(**30,870,386 bytes**, SHA-256
`2cf7a55048fb9215b67da493958374c99f6171e0b36e911fc2a57a2781a494e0`).
It retains the same signer and older artifacts. Only the identity's verified
consumer/business-account/PC partition retains the selected character avatar or
group ID and saved chat filename. A new scope uses the original chat-reading
owners in an existing-only mode: no last-chat setting update, missing-chat
greeting creation, generation or resumed command. Missing/failed reads report
failure; changing the account/PC or signing out clears the selection. Old scope
callbacks cannot replace a new selection. Recent Chats remains an explicit
selection, and the first launch keeps the original PC startup preference.
During view restoration, startup/chat-change Quick Reply automation is suppressed;
normal user actions resume after restoration. The original 441 unit tests and
23 Web/mobile regressions, relevant ESLint, mobile/Capacitor build and Android
assembly passed. The final candidate's affected Android path passed: formal
login reused the original 17 grants; opening ST-6142 and saving its TXT through
SAF returned automatically to the same two-message conversation and original
63 answer. The saved-name notice correctly showed Android's `(2)` suffix.
Formal Disconnect removed the iframe; the first Connect restored the same
conversation with an empty composer and no new message, greeting or generation.
Screenshots are `05-save-restored-current-chat.png` and
`06-first-reconnect-current-chat.png` under
`.nimi/local/ui-audit/2026-11-15-android/`.

The PC settings file and ST-6142 chat retained identical hashes and lengths
across this slice, while their modification times changed. This is not a zero-write
claim: the original TXT export saves the current chat before export, and the
original character UI refresh schedules settings persistence. No changed stored
value was observed. Automated-command suppression and missing-chat/account/scope
boundaries have focused regression coverage; those configured command/group/error
scenarios were not additionally exercised on the device. Prior filename, original
business and AI evidence is retained below.

The earlier save-name repair candidate is
`.nimi/local/android-candidates/sillytavern-1.19.7-integration-kit-rc4-save-name-20261115-045722-debug.apk`
(**30,870,167 bytes**, SHA-256
`f271a3483b927cc3100b6d8fc4138e777fc3e961a682368fbce52666658539ca`).
It retains the same checked debug signer and all older candidates. A supported
SAF rename or collision suffix exposed a result-label defect: the file was saved
correctly, but the success notice used the proposed source name. After the
destination is closed and its byte count verified, the plugin now queries that
returned URI's `DISPLAY_NAME`; the optional actual name reaches the identity
notice. Unavailable metadata yields a success notice without a filename, never
the proposed name. Three focused transfer/result regressions cover renamed and
unavailable metadata, scope end during Save, cancellation and short writes.
Mobile/Capacitor build and Java tests/Android assembly passed. The new candidate
was installed over the original App and formally signed in with the existing
17 grants. The original ST-6142 TXT Save produced Android's collision name
`Web 独立验收 ST-6142 (1).txt`; the identity notice displayed that exact actual
name. Its **180 bytes** matched the previously saved original. Evidence:
`.nimi/local/ui-audit/2026-11-15-android/04-save-actual-suffixed-name.png` and
`st6142-suffixed.txt`. No AI was run. The Save-return scope mounted Recent Chats
automatically, with the original ST-6142 and ST-6151 entries intact; restoring
the open chat selection was the separate UI defect fixed and rechecked by the
05:14 candidate above. The
01:09 business acceptance below remains evidence for the unchanged workflow.

This Android slice starts from the existing Nimi fork at `e8e9b6db3`, upstream [SillyTavern](https://github.com/SillyTavern/SillyTavern), with its AGPL-3.0 license, original UI and data formats retained. All earlier uncommitted Web adaptation and governance work remains. The complete `integration-20261114-android-http-rc.4` set is retained under `.nimi/local/packages/`; only Kit's override changes to rc.4, while its declaration remains the tool-supported `^0.24.0-rc.1`. SDK, App Tools and Windows native bytes remain the previous frozen versions. No source package or shared platform code was modified.

Android runs the original full HTML/jQuery workspace inside a separate document for each official Kit Runtime scope. Its identity shell uses `createMobileNimiAppSession`. A captured public scoped client is passed once to that same-origin document; old documents cannot attach a new client. AI still uses the original SillyTavern renderer workflow and public SDK, while the PC Express process owns business accounts, characters, chats, world books, saved receipts and original files. There is no mobile server or generic SDK-method RPC proxy. Cross-frame typed input data is copied into the captured client's JavaScript realm only at the actual SDK input boundary; signals/callbacks remain untouched. Opaque receipt bytes retain their original array serialization and replay format.

The original `org.nimiplatform.sillytavern.data.v1` descriptor, 17 operations and 194 closed routes are unchanged. Android can retain the public, caller-bound PC session handle under its identity lifetime; cookies never leave PC memory. The current PC target and verified business-account namespace must still match. Browser cache keys additionally combine the PC-provided namespace with the exact targetRef, so identical loopback origins on different PCs cannot share a cache partition; this label never authorizes requests. Each active document renews its own session through the existing inspect operation. Sessions idle for five minutes, unread old responses and abandoned uploads are reclaimed independently, without deleting business data or closing another active page from the same consumer. A stale handle requires an explicit new PC session; uncertain writes are not replayed.

The system file input stays under the identity lifetime. After the picker ends a Runtime scope, the selected files remain visible; reconnect the original PC/account and explicitly continue in the corresponding fresh input. The original handlers still perform the imports. Current chat/character form drafts are UI-only and partitioned by the verified business account; passwords, provider keys and login fields are not captured. Other transient editor state can still require reopening its original action. Exports use an App-owned Storage Access Framework Save plugin. It accepts ordered 64 KiB chunks, including original streaming responses without Content-Length, checks actual EOF/counts and available device space, and reports success only after closing the system destination. Original PC files remain intact on failure. There is no new small total export cap; the existing 512 MiB Web input boundary remains unchanged.

Local identity: package `ai.nimi.apps.sillytavern.dev`, client `org.nimiplatform.sillytavern.android.dev`, origin `ai.nimi.apps.sillytavern.dev:/`, callback `ai.nimi.apps.sillytavern.dev:/oauth/callback`; debug signer SHA-256 `756e56a08527a94e830921233bc80f31121fd0fe57dccef1535e27e9eb0a6585`. It requires its own local Registry source and Home grants; Web approval is not Android approval. The source requests runtime.consume + integration.consume and the same six declared AI capabilities. min API 31 / compile API 37 / target API 36 and JDK 21 follow the current local Android cohort. Only the debug manifest admits the private callback and loopback cleartext coordination. The native bridge is main-frame-only; a WebView without that capability stops with an update instruction. Official Android distribution/App Links are not configured.

Use `NIMI_DEV_REALM=local pnpm run sync:android`, then `android/gradlew.bat assembleDebug --no-daemon`; `pnpm run dev:mobile` is the explicit device launch command. The earlier fully exercised candidate `.nimi/local/android-candidates/sillytavern-1.19.7-integration-kit-rc4-document-base-20261115-010951-debug.apk` is **30,870,156 bytes**, SHA-256 `186fc37acde119610ad2de6593c52b485c201300129b6f098009954ed142bbca`. Its signature was checked; the 22:42 and earlier candidates remain archived. After the latest Home source Runtime recovery, the original registration was selected again from the fresh list as `dev-project-gc3Nqx7CglDAhsQfP60kLdOk` and resumed through Desktop at 1476 / CDP 9476, with the old three-message October 28 chat and the two-message ST-6142 chat still readable. This is not a new registration or public release.

The first real Android attempt completed formal login, source confirmation and the existing v1 target's 17 grants, then stopped before reading old chats: `Integration input contains unsupported fields.` The envelope had exactly the supported keys, but the SDK's plain-object validation rejected its iframe prototype. The current candidate normalizes actual Integration/configuration/scenario data into the captured SDK realm; call-control envelopes preserve the original AbortSignal and callback references. A regression using the installed SDK reproduces the old rejection and verifies the new open/poll/inspect path, immutable scope, configuration input, Job submission and live cancellation. The v1 contract is unchanged. A later real Android recheck of the 22:42 candidate reused the existing permissions and read the original ST-6142 conversation and its answer; the envelope failure did not recur.

A narrow cancellation regression then reproduced a real JavaScript control-flow failure: when the captured Android scope had ended, `toSdkInput` threw synchronously from `mobileServices` inside the abort listener, before the cancellation promise was assigned. The catch path could throw again and replace the original stop error. The fix captures the original call ID and memoizes a promise before either conversion or `cancelCall` runs. A synchronous conversion/SDK failure is retained as `cancellationError` on the original error; an accepted or unknown external outcome remains unconfirmed, never a claimed successful cancellation. The original invocation is issued once, cancellation is attempted at most once, and no new scope is bound.

The original code failed with the actual mobile-bridge abort exception in the isolated Node 24 regression. After the fix, **7 cancellation/late-acceptance tests and 11 related Web/mobile boundary tests pass**. Scoped lint reports zero errors (eight test-style warnings remain). The original renderer/mobile build, Capacitor sync and Android `:app:assembleDebug --no-daemon` pass. The new 22:42 candidate has the same package/signature, its packaged `integration-call.js` matches the fixed source, and the 22:08 envelope APK remains archived. At archive time this candidate had not been installed or operated, and no new AI task was run. Its later real device readback is recorded above; generation and file journeys were not completed.

The subsequent real Android readback exposed a separate document-base defect. The scoped iframe was `/workspace.html`, but the original `<base href="/">` made background-tab fragment links resolve to `/`. The vendored jQuery UI classified them as remote tabs and inserted a full duplicate workspace in a hidden background panel. The live document contained two `send_textarea` and two `API-status-top` IDs: Nimi's actual ready state updated the hidden controls while the visible composer still said it was disconnected. The new candidate changes only the generated Android base to `/workspace.html`; Native and Web HTML stay unchanged. A regression executes the actual vendored jQuery UI local-tab predicate: the old output fails, the new fragments remain local, and all original asset/link paths plus template and tokenizer paths resolve as before. Both built workspace copies match the tested generator; **13** related tests and the mobile/Gradle builds pass.

The same device attempt also showed a token-counting toast. Inspection confirmed the original jQuery tokenizer HTTP route is used; the exported SDK text-model factory is not involved. The prior exception was not captured independently. The real base-candidate recheck below passed the affected chat selection and generation paths: token requests returned 200 JSON and the toast did not recur. No AI was run during diagnosis or the build; the subsequent single real generation is recorded separately.

Engineering passed: frozen offline installation, App Tools check, original/Web/mobile/Host builds, scoped lint, all **439** existing tests, **13** HTTP/CSRF/temporary-file, identity/byte/partition, SDK realm and document-base regressions, **13** affected receipt/parameter tests, and **3** Java MIME/integer-boundary tests plus Android assembly. The expiry test leaves two same-consumer pages active, rejects wrong caller/target reuse, and releases real blocked HTTP bodies and abandoned files. These checks support their covered boundaries; the real Android result follows. Earlier Web and Windows results below retain their own scope.

### Real Android acceptance — 2026-11-15

The 01:09:51 base candidate was installed over the original package without clearing data, then opened from the Android system launcher. Official Halliday Continue/return reused the existing source and 17-operation approval. The fresh workspace had exactly one composer and one API control, with no nested duplicate workspace in the background tabs. The configured local Gemma selection and visible composer both showed connected. The original October conversation (three messages, 4.73 KB) and ST-6142 conversation (two messages, 2.83 KB) were opened and read back. Actual tokenizer POSTs returned `200 application/json`; neither chat selection nor the later generation produced the token-counting toast.

The original ST-6142 **Download chat as plain text document** action opened Android's real Save screen. Saving to Downloads produced `Web 独立验收 ST-6142.txt`, **180 bytes**, with the original Chinese request and `9 × 7 等于 63 ST-6142。` intact. The file was pulled back for inspection, and the identity shell displayed the real Saved result after the system picker returned and a new scope mounted.

The original **Import Character from File** action opened the Android system picker. Selecting the **715-byte** synthetic `nimi-android-helper-20261114.json` retained the File under the identity while the old Runtime view ended. No import ran automatically. After the fresh view became ready, explicit **Continue with selected files** used the original import handler; the original tag dialog completed and the library grew from two to three characters. Assistant and Seraphina remained intact. The imported character's greeting is static fixture text, not an AI result.

A separate new chat with **Nimi Android Helper 20261114** submitted one question through the existing local **Gemma 4 26B Q4 text-only v2** selection, with no tool request or cloud resource. It completed with **“The result for ST-ANDROID-6151 is 88.”** The original chat manager saved the name **Android 独立验收 ST-6151** (three messages, 3.27 KB: greeting, user request and generated reply). Formal **Disconnect** removed the iframe while the same PC Host and Runtime remained running. The first explicit **Connect my Runtime** succeeded; opening the saved chat restored the same three messages and answer without another generation.

The real text and screenshots are under `.nimi/local/ui-audit/2026-11-15-android/`: `st6142-original.txt`, `01-original-chat-save.png`, `02-local-gemma-result.png`, and `03-reconnected-result.png`. The current emulator's original controls, source picker, Save and chat workflow were usable; the character editor was closed through its original drawer control before sending. This is a local same-PC Android emulator journey, not a physical-device or general accessibility claim. **NOT-VERIFIED:** different accounts/PCs/networks, long-idle reconnection, in-flight cancellation or background recovery, optional business-login mode, group/alternative/tool/retrieval/media workflows, other card/import/export formats and maximum-size transfers. No existing chat was continued or regenerated, and no commit or push was made.

## Local Web adaptation — 2026-11-14

The original JavaScript/jQuery product remains the entry: character cards, Persona, prompt composition, world books, group/chat turns, alternatives, tools, retrieval, media and the existing settings. Web runs that same renderer and calls the formal scoped Nimi SDK directly against the user's primary PC Runtime. It does not forward SDK method names or model requests through a custom RPC gateway. The PC's original Express server continues to own SillyTavern data, business accounts, CSRF and files.

The source is declared at `https://127.0.0.1:4491/` with `org.nimiplatform.sillytavern.web.dev`. Use `pnpm dev:web -- --realm local` and `pnpm build:web -- --realm local`; trusted certificate/key paths go in ignored `.env.web.local`, and Nimi App Tools owns the source configuration and the bounded identity/signalling route policy. Omitting the local realm correctly refuses this local-only declaration instead of treating it as an admitted official deployment. Web code receives no Host cookie or authentication material from the native App. Official login, source admission and Home's first-source and Integration confirmations remain real prerequisites.

Resume the existing native registration from `pnpm exec nimi-app dev --list-registrations`, then `pnpm dev -- --resume <current-selector> --cdp-port 9476`. The existing business port remains 1476. Do not start a second data server or replace the App registration. The declared `%APPDATA%/SillyTavern-Nimi` / macOS App data roots remain unchanged and independent of Nimi accounts.

The final PC data contract is `org.nimiplatform.sillytavern.data.v1`: 17 operations select 194 existing closed routes. The route view is generated from explicitly selected existing routers during the Host build; it is not an arbitrary-URL proxy or another API owner. Cookies stay in each verified-consumer/session's PC memory, and the original CSRF middleware still validates each write. Small request bodies, including business-login credentials, are kept in memory; larger bodies use bounded ordered uploads. Responses use backpressure and ordered chunks, preserving large exports without an arbitrary small total-response cap. Provider-key exposure and machine/plugin installation controls remain PC-owned.

A browser document binds one Runtime scope. Ending it fences the original renderer's AI and data operations and requires a fresh document before another scope. The original business-login UI is retained when SillyTavern accounts are enabled; Nimi display identity is never a business-login ticket. Persistent account settings stay in the original server; browser prompt/tokenizer/thumbnail caches use a verified consumer + business-account namespace, without changing native cache keys.

Current checks pass: original renderer/Host build, App Tools check, all **439** existing tests, four new real cookie-session/CSRF and multi-MiB transport tests, and scoped lint. The old development registration was resumed through Desktop; its real renderer showed the retained October 28 Assistant conversation and the current Gemma 4 text configuration. The HTTPS source returns the original full UI, with original App modules deferred until its formal connection and data session are ready. Real Web startup exposed the original modules' order dependency; the deferred entry now preserves the original i18n-before-main order. A duplicate Kit stylesheet that overrode the original product theme was removed.

Actual Windows Chrome Web acceptance passed official Halliday login, the first Home source confirmation, and the final data contract's 17 granted operations. The original three-message October 28 conversation read back unchanged. A separate two-message conversation, **Web 独立验收 ST-6142**, used the configured local Gemma 4 26B Q4 text-only v2 once and replied “9 × 7 等于 63 ST-6142。” The original chat controls renamed and saved it, and exported a **180-byte** text file. Full-page reload required the formal Nimi sign-in/Continue flow again; the existing source confirmation and data grants were reused, then both old and new chats and the new name read back from the PC without regeneration. Screenshots and the actual exported text are in `.nimi/local/web-acceptance/`.

At **390 × 844**, the original chat history, reply, composer and navigation remained usable. The first review found the Web account row clipping its sign-out action; the App-owned wrapper now wraps its account controls, and the real narrow-screen recheck showed both actions completely. The original theme and the Nimi model panel were visually rechecked after removing the duplicate stylesheet. This is a bounded desktop-browser responsive review, not Android or a full accessibility audit.

**NOT-VERIFIED:** current-cohort media, retrieval and optional business-login interaction, Android, cross-device, different-account switching, production hosting and new installed/Catalog journeys. The real tool-service picker returned no configured Nimi tool services; no tool call was submitted or represented as passed. Engineering checks and the earlier native evidence do not certify these unrun paths.

[App introduction and usage](NIMI_APP.md)

## Windows Catalog acceptance 1.19.7 — 2026-10-14

The user approved the existing adult-audience dual-platform stable candidate;
[Registry PR #99](https://github.com/nimiplatform/nimi-app-registry/pull/99)
passed finalization and merged. Installed Nimi 0.2.4 downloaded the complete
1,003,510,178-byte Windows archive through Catalog, verified and installed it,
then launched its release-directory Host. The Imported package remains intact.
The App's existing shared OS data directory retained the four-message librarian
chat and both saved audio attachments. A new real Nimi model turn replied:
“请先保留原始阅读记录，再像核对目录一样进行人工复核。” After normal close and
Home relaunch, the six-message chat restored the new question and reply without
regeneration. This passes fresh Windows Catalog installation, protected AI use
and persistence. It does not claim a Catalog N-to-N+1 package update; the
earlier Imported update below remains separate evidence. Existing media results
retain their scope. The WAV finalization repair has now shipped in Nimi 0.2.4;
the original rc.1 real-synthesis evidence below was not rerun as a new synthesis.

## Windows candidate 1.19.7 — 2026-10-13

Uses SDK 0.21.0, Kit/native 0.19.3, App Tools 0.12.2 and Nimi Coding 0.6.5. Windows packaging has an explicit target, portable CSS invocation and required author metadata. The 439-test App suite passed for 1.19.6, and supervised Chinese character chat survived reload against Nimi 0.2.2. The confirmed adult-audience publisher declaration is included; current Registry policy does not make that declaration a universal new-admission requirement.

The immutable 1.19.6 release passed both builds, but its actual Windows local
installation on Nimi 0.2.3 exited before opening a window. Its Electron business
process omitted SystemRoot and failed Windows socket initialization. The same
installed server reproduced Winsock 10108 / listen UNKNOWN in an isolated App
data directory, then reached its real ready event when that OS variable was
forwarded. Version 1.19.7 fixes this bounded environment; Host credentials remain
excluded. Production check, 439 tests, local Windows build/pack and both formal
release targets passed.

Home on the installed Nimi 0.2.3 fixed service updated the Imported source from
1.19.6 to local production 1.19.7. It opened the real UI and retained the earlier
Chinese librarian chat. After reselecting the current Dashscope qwen3.8-flash
resource, a new turn replied: “请为蓝鸟743保留原始阅读记录，不补写未发生或不存在的内容。”
Manual narration with qwen3-tts-flash, Cherry and WAV completed, played to 6.8
seconds, and exported through the Windows native save dialog to
`.nimi/local/installed-bluebird743.wav` (326,444 bytes, 24 kHz mono PCM16).

**Shared Runtime format finding:** the exported SHA-256 matches the artifact
saved from Nimi; the App did not truncate it. RIFF/data lengths still contain
the known Dashscope streaming markers 2147483583/2147483547 instead of the
actual 326436/326400. FFmpeg reads the 6.8 seconds of samples but reports a
corrupt-packet warning, so strict WAV file conformance is not passed. Runtime
0.2.3's ordinary TTS branch in `runtime/internal/nimillm/adapter_dashscope.go`
saves these bytes without the `finishCompletedDashScopeWAV` finalization already
used by other Dashscope branches. This cross-platform artifact issue is recorded
separately from the repaired Windows App startup.

The Runtime source repair [9e5243393](https://github.com/nimiplatform/nimi/commit/9e52433930180433a48085a662b8518f97ac28d8)
now finalizes this known marker only after native Qwen `finish_reason=stop` and
a complete final-URL download. It preserves sample bytes and rejects unknown
length markers, incomplete frames and unconfirmed completion. The full
`nimillm` package tests and canonical authority checks pass locally. On October
14, the signed-inventory local Windows Nimi 0.2.4-rc.1 candidate (source
5936ee1d2cf15267fe6e487934b87ecb41cf263b) was installed over 0.2.3. Home
launched the installed SillyTavern 1.19.7 and retained the same chat. A new
manual narration of the first librarian reply completed and played through
16.48 seconds. Native export saved `.nimi/local/installed-bluebird743-rc1.wav`
(791,084 bytes, 24 kHz mono PCM16; SHA-256
06f581c5d222505dd7c21d0812d723a265569387a8d4159dd5d208f3f1394e44).
RIFF/data lengths are exactly 791076/791040. Full FFmpeg decoding with
`-xerror` exited 0 without a corrupt-packet warning. This verifies the repair
on the installed local candidate, not a formal Nimi release; the old audio
remains unchanged.

After normal close and relaunch from Home, the four-message chat and its
6.8-second audio attachment remained available. The immutable
[1.19.7 release](https://github.com/nimiplatform/SillyTavern/releases/tag/v1.19.7)
is published for both targets; [Registry candidate #99](https://github.com/nimiplatform/nimi-app-registry/pull/99)
replaces the withdrawn 1.19.6 candidate. Human admission and Windows Catalog
installation subsequently passed as recorded above. Windows images, retrieval, transcription and
external tools remain NOT-VERIFIED. Earlier macOS evidence keeps its stated
release and scope.

## Catalog App support for source Runtime — 1.19.5

This release resolves public npm Kit/native **0.19.2** in the frozen lockfile,
with SDK **0.21.0** and App Tools **0.12.0**. Launch the installed Catalog App
through Nimi Home in either the supported production environment or the macOS
source-development environment. The App always loads its own packaged native
carrier. Source Runtime peer identity and installed-App/session admission remain
verified; no workspace carrier replacement or trust-check bypass is used.

Catalog AI acceptance passed on macOS arm64 using the actual [1.19.5 Release](https://github.com/nimiplatform/SillyTavern/releases/tag/v1.19.5) admitted by [Registry PR #74](https://github.com/nimiplatform/nimi-app-registry/pull/74), downloaded and launched through source Nimi Home. Generated a real character-chat reply with Deepseek v4 flash, synthesized narration with qwen3-tts-flash, played and exported the 15.28-second WAV, then relaunched through Home and reopened the saved chat with its audio attachments.

Local screenshots and exported results are in `.nimi/local/released-dependencies-20261012/`. Windows interactive acceptance and other unrun AI modalities remain **NOT-VERIFIED**. These results supersede the earlier Catalog limitation; historical results below retain their stated versions.

# SillyTavern on Nimi

This adaptation keeps SillyTavern's JavaScript/jQuery UI, Express data services,
character cards, Persona, PromptManager, worlds, chats and AGPL-3.0 license.
Upstream: https://github.com/SillyTavern/SillyTavern at
`82b64a45c34facbc98ff4b9f33c067d3ccab6a17` (1.19.1).
The Nimi adaptation's current package version is 1.19.8.
Nimi supplies AI execution and configuration through the public Local App SDK
and the Desktop-supervised Electron Host. SillyTavern owns its characters,
conversation turns and business tool handlers.

Implementation and acceptance are in progress. In the Desktop-supervised macOS
arm64 development App, character JSON import/edit/export, Local multi-turn role
chat, Cloud world-book atDepth and Author's Note, actual App tool callbacks and
following model turns, public Microsoft Learn search/fetch tool rounds, group
list-order replies, Persona recall, edit/swipe/continue, first generation without a user turn, empty input with existing user history, stop followed by a
new request and chat switch, Data Bank retrieval, chat summary,
Cloud image generation, an owned-reference bag-color edit and a real image
description, message translation, finite Local emotion decisions, saved Cloud TTS
WAV playback/export, Local Z-Image generation, Local Qwen3 TTS playback, and finite Cloud ASR have run successfully. ASR made errors on
Chinese proper names; this run reported no language or word times. A successful
generated reference does not certify the product.

Daily testing uses `pnpm dev`, with the launcher's exact loopback CDP target.
Keep the existing registration with `pnpm dev -- --list-registrations` and
`pnpm dev -- --resume <the current selector>`; a new plain launch creates another
development audience. The actual renderer is SillyTavern at
`http://127.0.0.1:1476`. Source platform development uses `pnpm dev:runtime` and
`pnpm dev:desktop` in the Nimi repository. Package build/pack/local import belong
to the final delivery check. No system-service installation is needed for this
source development topology.

Setup: `pnpm install`, then `pnpm exec install-electron --no` (this repository
keeps its original ignore-scripts policy). Use `pnpm test:app` and `pnpm lint`;
the original tests package owns browser regressions, run with
`ST_BASE_URL=http://127.0.0.1:1476 pnpm --dir tests exec playwright test`.

The earlier native acceptance below used published npm SDK `^0.21.0`, Kit/native `^0.19.0`,
App Tools `^0.12.0` and Nimi Coding `0.6.5`, with Electron 44 and a frozen pnpm
lock without Nimi local package overrides; the current local Web cohort is recorded at the top of this README.

Current checks: 439 unit tests in 25 suites; the original browser suite passed
542 tests with 13 conditional skips, followed by 17 relevant browser checks.
App check, build and managed sync passed. Runtime localexecution/localservice/AI
checks passed for the projection repair; AI, nimillm, capabilitydriver and
remoteexecution checks passed for owned Cloud image input. Authority check,
compile, diff and impact passed. The full anchor check still reports the
pre-existing Laya `encoder/config.json` lexical path issue; no unrelated
canonical meaning was changed to suppress it. The userless text extension passed
587 SDK tests, 8 native text tests, and the Runtime AI, nimillm, localexecution
and textbehavior packages. App and same-package reference checks/builds passed;
the reference also completed a real Local text request.
The installed server serves its precompiled library without evaluating the
development Webpack cache configuration. This fixes static asset HTTP 500s from
Electron's unsupported `shake256` digest; the development compiler stays in the
build/development path.

The earlier Local TTS load failure and Local image configuration failure are
retained in saved results. Preparing their missing Runtime components through
Desktop restored both paths. Z-Image accepts pixel dimensions; a saved Cloud
aspect-ratio override is rejected explicitly and must be cleared in the App.
Exact raw
and assistant prefill, native named completion objects, raw reasoning/logprobs,
and App-side provider/model download or private inference remain unavailable.
A nonempty system/assistant context now supports first-turn generation through
the matching SDK, native carrier and Runtime without a filler user message.
Empty or opaque-only requests remain invalid. Prompt preparation also rejects
budget truncation that removes all existing user history. Empty input on a real
existing history works. One empty-input forest-character continuation invented a conflicting
world-book fact; subsequent Regenerate used the correct facts. The discrepancy
is retained as a content-quality issue. Prompt
budgets must retain the actual conversation needed by a tool round; there is
no placeholder user or automatic history rewrite. Local emotion decisions and the original Seraphina joy sprite have been
verified, with the full decision saved in the actual message. Integration
consumer cancellation is sent on stop, chat switch and timeout independently
of a provider's cancellation feature. Original call IDs and confirmed results
are retained; uncertain outcomes stay unconfirmed and are never resubmitted.
Desktop local import is available. The exact archive and installed
launch/stop/reopen results are recorded in `.nimi/local/acceptance-current.md`;
development CDP results alone do not establish installed acceptance.
Long TTS uses the original ordered audio-chunk consumer with
three real completed narration Jobs; failed earlier Jobs remain recorded. Windows, Catalog and public release are
NOT-VERIFIED. Development/native evidence is source-local-development, not
production trust or Windows evidence.

Business data lives at `~/Library/Application Support/SillyTavern-Nimi` on macOS
and `%APPDATA%/SillyTavern-Nimi` on Windows. It is independent of the Nimi account
and Electron Host profile. Development and installation use this same business
root; export/import character cards, chats and data backups to move to another
machine or root. Browser drafts are profile-local. Nimi uninstall does not
remove this App-owned business data.

Generation controls have an **Override Nimi resource default** checkbox. New
settings leave these overrides unset. Turning an override off keeps its saved
value; turning it on sends that value unchanged, including values a selected
resource may reject. Existing saved settings and imported presets retain their
explicit values. Tool calls and structured replies wait for a complete model
step even when streaming display is enabled; plain text can appear as generated.

## Resources

- [Upstream](https://github.com/SillyTavern/SillyTavern)
- [SillyTavern documentation](https://docs.sillytavern.app/)

## License

AGPL-3.0. Original project attribution and LICENSE are retained.

## Published Nimi dependency update — 2026-10-12

[1.19.4](https://github.com/nimiplatform/SillyTavern/releases/tag/v1.19.4) is published through the managed immutable-release workflow and [admitted to the Registry](https://github.com/nimiplatform/nimi-app-registry/pull/68). The App consumes released SDK 0.21.0, Kit/native 0.19.0, App Tools 0.12.0 and Nimi Coding 0.6.5 through public npm locks, with no local Nimi dependency override.

Chat persistence and new speech synthesis with a saved WAV result passed. These business checks used the actual Desktop-supervised development Host. Catalog AI acceptance remains NOT-VERIFIED; the user authorized publication and admission with that limitation recorded. This release declares macOS arm64.
