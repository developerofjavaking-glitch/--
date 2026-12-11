<div align="center">

<img src="./src/assets/images/streamfetch_banner_1796958653885.jpg" alt="StreamFetch — YouTube & Media Video Downloader" width="100%" />

# StreamFetch (Yt-Downloader)

**Real YouTube and media video downloader with format inspection, FFmpeg high-definition muxing, `ffprobe` stream verification, and bilingual (EN / বাংলা) UI.**

[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Express 5](https://img.shields.io/badge/Express-5-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev/)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-Mux%20%26%20Verify-007808?style=flat-square&logo=ffmpeg&logoColor=white)](https://ffmpeg.org/)
[![yt-dlp](https://img.shields.io/badge/yt--dlp-Auto%20Updated-DC2626?style=flat-square)](https://github.com/yt-dlp/yt-dlp)

[Features](#-features) · [Live Preview](#-interface--animation-preview) · [Download Pipeline](#-how-a-download-works) · [Project Files](#-project-files) · [Quick Start](#-quick-start) · [API Reference](#-api-endpoints) · [Environment Variables](#-environment-variables) · [Troubleshooting](#-if-youtube-says-confirm-youre-not-a-bot)

</div>

<p align="center">
  <img src="./docs/assets/waveform-divider.svg" alt="" width="100%" />
</p>

## ✨ Features

- **Multi-Engine Extraction**: Inspects and downloads via [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) (auto-downloaded and refreshed every 12 hours), [`@distube/ytdl-core`](https://www.npmjs.com/package/@distube/ytdl-core) fallback, and direct HTTP media streams.
- **FFmpeg HD Muxing & MP3 Extraction**: Merges adaptive 1080p/4K video + AAC audio into portable `.mp4` files or transcodes audio tracks to `192 kbps` `.mp3`.
- **Server-Side Media Verification**: Every `yt-dlp` job is inspected with `ffprobe` (confirming real video/audio streams and playable duration) before the browser receives a single byte—so errors surface cleanly in the UI instead of saving corrupted files.
- **Live Job Progress & Session History**: Real-time progress polling (`/api/download-status/:id`) with an in-session download log and quick-download buttons.
- **Bilingual Interface**: Instant toggle between **English** and **বাংলা (Bengali)** in [`src/App.tsx`](./src/App.tsx).

---

## 🎬 Interface & Animation Preview

<div align="center">
  <img src="./docs/assets/streamfetch-preview.gif" alt="StreamFetch Animated Preview" width="88%" />
  <br />
  <sub><em>Animated walkthrough transitioning from the StreamFetch banner into the live format table interface.</em></sub>
</div>

<br />

<details>
<summary><strong>📸 View High-Resolution UI Showcase &amp; Animated Terminal Demo</strong></summary>

<br />

<p align="center">
  <img src="./src/assets/images/streamfetch_ui_showcase_1796958653024.jpg" alt="StreamFetch UI Showcase" width="92%" />
</p>

<p align="center">
  <img src="./docs/assets/terminal-demo.svg" alt="Animated Terminal Session" width="92%" />
</p>

</details>

<p align="center">
  <img src="./docs/assets/waveform-divider.svg" alt="" width="100%" />
</p>

## 🔄 How a Download Works

<p align="center">
  <img src="./docs/assets/pipeline-animated.svg" alt="StreamFetch Animated Download & Verification Pipeline" width="100%" />
</p>

1. **Inspect & Select**: [`POST /api/info`](./server.ts#L862) validates the public URL, runs `yt-dlp --dump-single-json` (with YouTube & direct-media fallbacks), and returns grouped `combined`, `video-mux`, `audio`, and `direct` options.
2. **Server-Side Fetch & Merge**: [`POST /api/download-ticket`](./server.ts#L1058) starts a temporary background job (`MAX_RUNNING_JOBS = 3`), downloads streams via `yt-dlp`, and merges or transcodes with `ffmpeg` while streaming live progress to [`GET /api/download-status/:id`](./server.ts#L1047).
3. **Verify & Deliver**: [`verifyMediaFile`](./server.ts#L925) checks file size and inspects streams/duration with `ffprobe`. Only verified files are served by [`GET /api/download/:ticketId`](./server.ts#L1126) as `.mp4`, `.mp3`, `.m4a`, or `.webm` with sanitized `Content-Disposition` headers.

---

## 📁 Project Files

```text
.
├── server.ts                  # Express backend, yt-dlp/ytdl-core engines, FFmpeg muxing, ffprobe verification
├── index.html                 # HTML shell, Google Fonts, OpenGraph metadata
├── package.json               # Scripts (dev, start, build, lint) and dependencies
├── vite.config.ts             # Vite + React + Tailwind v4 configuration (0.0.0.0:3000)
├── tsconfig.json              # Strict TypeScript configuration
├── metadata.json              # Application manifest metadata
├── .env.example               # Optional environment variable template
├── src/
│   ├── main.tsx               # React 19 entry point
│   ├── App.tsx                # Main downloader UI, bilingual copy (EN/BN), format table, job polling
│   ├── types.ts               # Shared TypeScript interfaces for formats, responses, and history
│   ├── index.css              # Tailwind CSS v4 theme tokens & reduced-motion rules
│   ├── components/
│   │   └── Header.tsx         # Top navigation bar and Paste Link trigger
│   └── assets/images/         # Generated banner and UI showcase images
└── docs/assets/               # Animated SVGs and preview GIF used in documentation
```

### Key File Reference

| File | Purpose | Link |
| :--- | :--- | :--- |
| **Backend Server** | URL validation, `yt-dlp` binary manager, FFmpeg muxing/MP3 transcode, `ffprobe` check, Vite middleware | [`server.ts`](./server.ts) |
| **Frontend App** | URL form, clipboard paste, EN/বাংলা switcher, format filter tabs, progress polling, session log | [`src/App.tsx`](./src/App.tsx) |
| **Header Component** | Sticky navigation links (`#downloader`, `#formats`, `#downloads`) & quick paste button | [`src/components/Header.tsx`](./src/components/Header.tsx) |
| **Shared Types** | `FormatOption`, `VideoInfoResponse`, `DownloadHistoryItem`, `DownloadEngine` | [`src/types.ts`](./src/types.ts) |
| **Stylesheet** | Tailwind v4 `@theme` typography (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`) | [`src/index.css`](./src/index.css) |
| **Package Manifest** | `npm` scripts and runtime packages (`express`, `react`, `vite`, `@distube/ytdl-core`, `youtubei.js`) | [`package.json`](./package.json) |
| **Env Template** | Environment variable definitions for FFmpeg, yt-dlp, cookies, and proxy settings | [`.env.example`](./.env.example) |
| **Documentation Assets** | Animated pipeline SVG, terminal demo SVG, waveform divider SVG, and preview GIF | [`docs/assets/`](./docs/assets) |
| **Visual Showcase Assets** | Hero banner and high-resolution interface preview graphics | [`src/assets/images/`](./src/assets/images) |

<p align="center">
  <img src="./docs/assets/waveform-divider.svg" alt="" width="100%" />
</p>

## 🚀 Quick Start

### Prerequisites

- **Node.js** `20+` (tested on `v22`) and `npm`
- **`ffmpeg`** and **`ffprobe`** available on `PATH` (or configured via `FFMPEG_PATH` / `FFPROBE_PATH`)
- Outbound HTTPS access (used to automatically fetch and refresh `yt-dlp`)

### Run Locally

```bash
npm install
npm run dev          # Starts Express + Vite on http://0.0.0.0:3000
```

### Build & Production Start

```bash
npm run build        # Builds the Vite frontend into dist/
NODE_ENV=production npm start
```

### Type Checking

```bash
npm run lint         # Runs tsc --noEmit
```

---

## 🔌 API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/info` (alias `/info`) | Inspects a public video/audio URL and returns metadata + available `FormatOption[]` |
| `POST` | `/api/download-ticket` | Creates a download job (`yt-dlp`) or streaming ticket (`ytdl` / `direct`) |
| `GET` | `/api/download-status/:id` | Polls job state (`starting`, `downloading`, `processing`, `verifying`, `ready`, `error`) and percentage |
| `GET` | `/api/download/:ticketId` | Streams the verified `.mp4`, `.mp3`, `.m4a`, or `.webm` file with attachment headers |

---

## ⚙️ Environment Variables

Copy [`.env.example`](./.env.example) as needed to override defaults:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP port the Express server listens on |
| `FFMPEG_PATH` | `ffmpeg` | Custom path to the `ffmpeg` binary |
| `FFPROBE_PATH` | `ffprobe` | Custom path to the `ffprobe` binary |
| `YTDLP_PATH` | Auto-managed | Custom path to an existing `yt-dlp` executable (skips auto-download) |
| `YTDLP_COOKIES_FILE` | `./cookies.txt` | Path to a Netscape-format `cookies.txt` file for authenticated YouTube requests |
| `YTDLP_PROXY` | — | Optional HTTP/SOCKS proxy URL (e.g. `http://user:pass@host:port`) |
| `ALLOW_PRIVATE_URLS` | `0` | Set to `1` for local testing only; **never enable on a public server** |

---

## 🛡️ If YouTube says "confirm you're not a bot"

YouTube blocks most cloud/datacenter IP ranges. Options to resolve this:

1. **Run locally** on your own computer or home network (works without extra setup).
2. **Provide browser cookies**: Export `cookies.txt` from a logged-in browser (e.g., via *Get cookies.txt LOCALLY*) and place it next to [`server.ts`](./server.ts), or set `YTDLP_COOKIES_FILE=/path/to/cookies.txt`.
3. **Use a residential proxy**: Set `YTDLP_PROXY=http://user:pass@host:port`.

---

## 🔗 External Resources

- [`yt-dlp` Repository](https://github.com/yt-dlp/yt-dlp)
- [FFmpeg Documentation](https://ffmpeg.org/documentation.html)
- [Express Documentation](https://expressjs.com/)
- [React Documentation](https://react.dev/)
- [Vite Documentation](https://vitejs.dev/)
- [Tailwind CSS Documentation](https://tailwindcss.com/)
