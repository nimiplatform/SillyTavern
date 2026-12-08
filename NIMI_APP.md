# SillyTavern on Nimi

Create and organize character conversations using character cards, your Persona, world books, prompt presets and configured Nimi AI capabilities. Edit, continue, branch and swipe alternative replies while keeping your character library and chat archives on your PC.

## Start a conversation

1. On a Windows x64 or Apple silicon macOS computer, open SillyTavern from Nimi Home and keep Nimi running.
2. Open the **Nimi** connection panel and choose the Nimi AI resources for your session: a local model running on this PC or a Cloud model you configured in Nimi.
3. Create or import a character card, pick your Persona, and start chatting. Attach a World Info lorebook when the story needs persistent background entries.
4. Use the chat controls to edit, continue, stop, branch, or swipe alternative replies. Export important character cards, world books, and chats through SillyTavern's built-in export controls.

Image generation, speech synthesis/transcription, and vector retrieval require their corresponding capabilities to be configured in Nimi. Model output can contradict a character card or world book; review generated text before treating it as established story canon.

## Continue in a browser

Keep SillyTavern open on your PC. In the Web app, sign in with the same Nimi account, then approve the SillyTavern remote tunnel source in Nimi Home (**Remote Access**) bound to your PC SillyTavern installation. Remote access operates directly on your personal single-owner PC library.

Open the connection panel and select a text model, or apply the models already selected on your PC. Pick a character to open a chat. Edits you save in the browser appear in the same PC library. During a brief disconnect you can keep typing your draft. Reconnect before sending it. Signing out closes the workspace, so save anything you want to keep first.

Android clients also depend on the running PC library. After reconnecting to the same PC and account, continue a pending file upload explicitly.

## Data, audience and limitations

- **Local storage:** Character cards, Personas, chats, world books, settings, attachments, backups, and retrieval indexes are stored in SillyTavern's local OS data directory (`%APPDATA%/SillyTavern-Nimi` on Windows; `~/Library/Application Support/SillyTavern-Nimi` on macOS), independent of Nimi accounts.
- **External requests:** Requests sent through a Cloud model configuration include the relevant conversation and supplied context. Optional tools that search or fetch web pages also contact those external services.
- **Intended audience:** This App is intended for adults. Output depends on the character cards, world books, and models you choose. Keep private information out of shared character cards and exported conversations.

## Attribution and help

Adapted from upstream [SillyTavern](https://github.com/SillyTavern/SillyTavern) and distributed under AGPL-3.0. For help or bug reports, open an issue at [GitHub Issues](https://github.com/nimiplatform/SillyTavern/issues) with the affected feature and error message, excluding personal chats and credentials.
