# SillyTavern on Nimi

Create character conversations using character cards, your Persona and world books. Keep and edit chats, explore alternative replies and use configured media capabilities alongside conversation.

## Start a conversation

1. Open SillyTavern from Nimi Home and keep Nimi running.
2. Choose the Nimi AI resources needed for the conversation.
3. Create or import a character card, select your Persona and start chatting. Add world-book context when the story needs it.
4. Use the available chat controls to edit, continue, stop or explore another reply. Export important characters and conversations through the App's normal controls.

Image generation, speech and retrieval need their corresponding configured capabilities. Model output can contradict a character or world description; review it before treating it as established story content.

## From a browser

Browser access requires SillyTavern 1.19.8 or newer running on your PC (earlier Catalog release 1.19.7 does not provide the PC workspace integration). When hosted by Nimi at https://sillytavern.nimi.xyz/ or another admitted HTTPS address, sign in through the official Nimi page and confirm the Web source and SillyTavern PC data access in Nimi Home. Keep SillyTavern open on the PC. The browser keeps the original conversation workflow and uses Nimi's configured resources on that PC; saved characters, world books, chats and files remain in SillyTavern's original PC data directory (`%APPDATA%/SillyTavern-Nimi` on Windows, `~/Library/Application Support/SillyTavern-Nimi` on macOS).

If SillyTavern's own account mode is enabled, complete its original business login as well. Nimi identity does not replace that account. Model choices remain in the Nimi connection panel. Provider-key exposure, machine/plugin installation controls and PC-installed third-party extension scripts remain on the PC. An ended connection requires reloading and signing in with Nimi again; saved chats remain on the PC, while unsaved edits can be lost. Browser caches are separate from the original native profile.

## Android local test build

The Android test build keeps the original character/chat interface. It connects through official Nimi sign-in, then needs its own source and PC-data approval in Home. Keep SillyTavern running on the PC; Nimi identity does not replace SillyTavern's own business login when that mode is enabled.

Opening the Android file picker may end the current Runtime connection. Your selected files stay with the current identity. Reconnect the original PC/account, reopen the intended upload action if needed, then explicitly Continue. Nothing is automatically uploaded or replayed. Save important edits before leaving the App: only supported current form drafts are retained across a fresh document.

Exports use the system Save destination, including local Downloads. The device needs space for a temporary copy and the saved file. A failed save keeps the original on the PC. The local Android test build has been exercised in an emulator for existing chats, character JSON import, a local model conversation, plain-text Save and reconnect/readback. Other devices, networks, import formats and media workflows retain their separate test limits; this is not a public Android release.

## Data and audience

Characters, conversations and attachments use SillyTavern's local App data. Requests sent through a Cloud configuration include the relevant conversation and supplied context. Tools that search or fetch websites also access those external services.

This App is intended for adults. Content depends on the cards, world books and models you choose. Keep private information out of shared character cards and exported conversations.

For help, contact the App provider with the affected feature and error message, excluding personal chats and credentials.
