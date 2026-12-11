# Yt-Downloader

```bash
npm install
npm run dev          # http://localhost:3000
```

Requires `ffmpeg` (and `ffprobe`) on PATH, plus `node` 20+. yt-dlp is downloaded
automatically and refreshed every 12 hours.

## How a download works
1. The server runs yt-dlp (+ FFmpeg merge) and shows live progress in the UI.
2. The finished file is checked with ffprobe (must contain a real video stream and duration).
3. Only then does the browser receive it, as a proper `.mp4` / `.mp3`.
   Errors appear in the page instead of being saved as a broken file.

## If YouTube says "confirm you're not a bot"
YouTube blocks most cloud/datacenter IPs. Options:
- Run the app on your own computer or home network (works without any setup).
- Or export `cookies.txt` from a logged-in browser (e.g. the "Get cookies.txt LOCALLY" extension)
  and put it next to `server.ts`, or set `YTDLP_COOKIES_FILE=/path/cookies.txt`.
- Or set `YTDLP_PROXY=http://user:pass@host:port` to use a residential proxy.

## Environment variables
`PORT`, `FFMPEG_PATH`, `FFPROBE_PATH`, `YTDLP_PATH`, `YTDLP_COOKIES_FILE`, `YTDLP_PROXY`,
`ALLOW_PRIVATE_URLS=1` (testing only; never on a public server).
