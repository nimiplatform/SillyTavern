# SillyTavern on Nimi

Create and organize character conversations using character cards, your Persona, world books, prompt presets and configured Nimi AI capabilities. Edit, continue, branch and swipe alternative replies while keeping your character library and chat archives on your PC.

## Start a conversation

1. On a Windows x64 or Apple silicon macOS computer, open SillyTavern from Nimi Home and keep Nimi running.
2. Open the **Nimi** connection panel and choose the Nimi AI resources for your session: a local model running on this PC or a Cloud model you configured in Nimi.
3. Create or import a character card, pick your Persona, and start chatting. Attach a World Info lorebook when the story needs persistent background entries.
4. Use the chat controls to edit, continue, stop, branch, or swipe alternative replies. Export important character cards, world books, and chats through SillyTavern's built-in export controls.

Image generation, speech synthesis/transcription, and vector retrieval require their corresponding capabilities to be configured in Nimi. Model output can contradict a character card or world book; review generated text before treating it as established story canon.

## Browser and mobile companion status

SillyTavern 1.19.8 adds PC workspace integration (`org.nimiplatform.sillytavern.data.v1`) so admitted remote clients can connect to a running PC App (earlier Catalog release 1.19.7 does not provide this integration). **Public hosted Web and Android releases are not yet published.**

When an admitted HTTPS Web source or local Android test build connects to your PC:

- Sign in through the official Nimi login page, confirm the client source and SillyTavern PC data access in Nimi Home, and keep SillyTavern running on your PC.
- Saved characters, world books, chats, and attachments remain in SillyTavern's PC data directory; browser caches stay separate from the native profile.
- If SillyTavern's own account mode is enabled, complete its business login as well — Nimi identity does not replace it. Provider-key controls, machine/plugin installation, and PC-installed third-party extension scripts remain PC-only.
- If the Runtime connection ends (including when opening the Android system file picker), reconnect to the same PC and account and explicitly continue any pending upload; saved chats remain on the PC while unsaved edits can be lost.

## Data, audience and limitations

- **Local storage:** Character cards, Personas, chats, world books, settings, attachments, backups, and retrieval indexes are stored in SillyTavern's local OS data directory (`%APPDATA%/SillyTavern-Nimi` on Windows; `~/Library/Application Support/SillyTavern-Nimi` on macOS), independent of Nimi accounts.
- **External requests:** Requests sent through a Cloud model configuration include the relevant conversation and supplied context. Optional tools that search or fetch web pages also contact those external services.
- **Intended audience:** This App is intended for adults. Output depends on the character cards, world books, and models you choose. Keep private information out of shared character cards and exported conversations.

## Attribution and help

Adapted from upstream [SillyTavern](https://github.com/SillyTavern/SillyTavern) and distributed under AGPL-3.0. For help or bug reports, open an issue at [GitHub Issues](https://github.com/nimiplatform/SillyTavern/issues) with the affected feature and error message, excluding personal chats and credentials.
