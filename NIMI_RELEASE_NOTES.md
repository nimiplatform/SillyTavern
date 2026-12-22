# SillyTavern 1.19.10 for Nimi

- Chat checks the current workspace when the Web page opens or reconnects, including after sign-out.

# SillyTavern 1.19.9 for Nimi

- Choose models for chat, embeddings, images and speech in Nimi Center.
- Keep the Web view when reconnecting to the same authorized PC workspace.
- Ignore late updates from earlier sessions and show where to grant access in Home.

# 1.19.8 — Upstream 1.19.1 sync, PC workspace provider and bilingual storefront

Syncs upstream SillyTavern release 1.19.1 (`82b64a45c`), including message style-block closing-tag escaping, CharX and BYAF character asset folder validation, and 404 checks for unknown user handles on delete and backup endpoints. Upgrades to public npm Nimi SDK `0.24.0-rc.10`, Kit/native `0.24.0-rc.16` and App Tools `0.16.0-rc.12` with no local tarball overrides. Adds `integration.provide` (`org.nimiplatform.sillytavern.data.v1`) on the PC App, bilingual storefront copy and screenshots (`en` / `zh`), and hosted static Web release preparation (`sillytavern`; public hosted Web release is managed separately). Future admitted Web clients require PC version 1.19.8 or newer; earlier Catalog 1.19.7 does not provide the workspace integration.

# 1.19.7 — Windows installed server startup

Forwards Windows SystemRoot to the App-owned Electron utility process without
inheriting Host credentials. The installed 1.19.6 server exited with Winsock
10108 / listen UNKNOWN before creating a window. The same packaged server in
an isolated business directory reached its real ready event after adding this
OS variable. Installed acceptance of the rebuilt package remains pending.

# 1.19.6 — Windows support and publisher declaration

Adds the Windows production target, a Windows-safe renderer build invocation and publisher metadata required by the PE packager. Public SDK 0.21.0, Kit/native 0.19.3, App Tools 0.12.2 and Nimi Coding 0.6.5 are frozen in the lock. The original character/chat UI and sampling controls are retained. A real Chinese Nimi chat survived reload on Windows. The publisher declaration records the confirmed adult audience, mature content, exportable media and existing user-permitted tools that can automatically publish text. This declaration adds no permissions or external publication. Installed acceptance remains a separate delivery step.

# Nimi release 1.19.5 — Source Runtime support for Catalog Apps

Updates the frozen public npm dependency to Kit/native 0.19.2. The installed App keeps its published native carrier and can connect to a source-development Runtime when launched through Home. Native peer identity checks and Runtime-owned installed-source, session and App Access admission remain mandatory. Production Runtime trust remains unchanged; invalid source Runtime observations fail closed without fallback. SDK 0.21.0, App Tools 0.12.0 and the existing App business workflows are retained.

# Nimi release 1.19.4

SillyTavern now consumes the published Nimi SDK 0.21.0, Kit 0.19.0, App Tools 0.12.0 and Nimi Coding 0.6.5 with frozen public npm dependencies. Retrieval distinguishes document and query embeddings. Supported media jobs retain their original Job and use the shared public observer while preserving the full terminal result. Speech synthesis and saved chat restoration were exercised through the Desktop-supervised App.

The macOS packager bounds signing discovery to avoid file-handle exhaustion and retains strict signature verification. This release declares macOS arm64; Windows interactive use is not verified.
