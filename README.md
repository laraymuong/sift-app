# Sift

Find large files, understand what they do, and reclaim space on your Windows PC.

Sift scans your drives and helps you move selected files to a Vault on another drive. You can restore files individually or in batches when you need them.

## Features

- **Disk overview** — See drive capacity, used space, and free space at a glance.
- **Flexible scans** — Choose drives or folders, exclude locations, and review results by file type, size, or category.
- **Vault** — Archive eligible files to a separate drive and restore them to their original locations. Schedule restores or deletions when needed.
- **File analysis** — Use offline rules or ask an AI model for additional context about a file.
- **Bulk actions** — Select multiple files to archive, restore, or delete.
- **Personalized interface** — Choose light or dark mode and switch between English and Vietnamese.

## Getting started

Download a Windows x64 build from the repository's Releases page.

- Run `Sift-Setup-x64.exe` to install Sift for your Windows account.
- Run `Sift.exe` directly if you prefer a standalone app.

Both builds require [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) and are unsigned.

1. Allow Sift to find the drives available to your Windows account.
2. Choose a recommended Vault drive, select another eligible drive, or choose **Scan only**.
3. Select drives or folders in **Overview**, then click **Start scan**.
4. Review the results and select **Archive** for files you want to move.
5. Open **Vault** to restore files or manage scheduled actions.

Sift excludes the entire Vault drive from scans. Archive requires NTFS source and destination drives. Sift verifies copies before removing the originals and does not overwrite existing files during restore.

**Deleting a Vault copy is permanent and bypasses the Recycle Bin.** Scheduled actions run when Sift is open, including the next time it starts after a missed deadline.

## AI and privacy

Sift's built-in rules work offline. For additional explanations, connect a compatible local llama.cpp server or add a provider that supports Chat Completions, Responses, or Messages. API keys are stored in Windows Credential Manager.

Review the preview before sending a question. The selected provider may receive your question, file metadata, and any path you choose to include. Sift does not send file contents, and AI responses cannot move or delete files.

Scan history and the Vault index are stored locally in `%LOCALAPPDATA%\vn.sift.inspector`. The database and CSV exports can contain full file paths.

## Build from source

On Windows x64, install Node.js 24, Rust stable for MSVC, Visual Studio C++ Build Tools, the Windows SDK, and WebView2. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for setup details.

```powershell
npm.cmd ci
npm.cmd run desktop
```

To run the native tests and build the release:

```powershell
npm.cmd test
.\scripts\build-release.ps1
```

The release script produces a standalone executable and an NSIS installer under `src-tauri/target/release/`.

See [verification](VERIFICATION.md), [design notes](RESEARCH.md), and [third-party notices](THIRD_PARTY_NOTICES.txt) for more details.
