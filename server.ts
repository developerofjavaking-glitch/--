import express from "express";
import path from "node:path";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import type { DownloadEngine, FormatOption, VideoInfoResponse } from "./src/types.ts";

const require = createRequire(import.meta.url);
const { Ytdl, Client, createPoTokenProvider } = require("@distube/ytdl-core");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
// FFmpeg / FFprobe are looked up on PATH unless overridden (the old hard-coded
// /usr/bin/ffmpeg broke on hosts that install it elsewhere).
const FFMPEG_PATH = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE_PATH = process.env.FFPROBE_PATH || "ffprobe";
const YTDLP_RELEASE_BASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const YTDLP_MAX_AGE_MS = 12 * 60 * 60 * 1000;
// Dev/test only: allow localhost URLs. Never enable this on a public deployment.
const ALLOW_PRIVATE_URLS = process.env.ALLOW_PRIVATE_URLS === "1";

app.use(express.json({ limit: "1mb" }));

let ytDlpInitPromise: Promise<string> | null = null;

function hasPython3(): boolean {
  return spawnSync("python3", ["--version"], { stdio: "ignore" }).status === 0;
}

async function ensureYtDlp(): Promise<string> {
  if (process.env.YTDLP_PATH) return process.env.YTDLP_PATH;
  if (ytDlpInitPromise) return ytDlpInitPromise;

  ytDlpInitPromise = (async () => {
    const bundled = path.join(__dirname, "bin", "yt-dlp");
    try {
      await fsp.access(bundled, fs.constants.X_OK);
      return bundled;
    } catch {
      // No bundled binary, use the cached/downloaded one.
    }

    const targetPath = path.join(os.tmpdir(), "yt-dlp");
    try {
      const stat = await fsp.stat(targetPath);
      await fsp.access(targetPath, fs.constants.X_OK);
      // YouTube changes constantly; a stale yt-dlp is the #1 cause of failed
      // downloads, so refresh the cached binary regularly.
      if (Date.now() - stat.mtimeMs < YTDLP_MAX_AGE_MS) return targetPath;
    } catch {
      // Not cached yet.
    }

    // The plain "yt-dlp" release is a Python zipapp; use the self-contained
    // Linux build when python3 is not installed.
    const asset = hasPython3() ? "yt-dlp" : "yt-dlp_linux";
    try {
      const res = await fetch(`${YTDLP_RELEASE_BASE}/${asset}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const tmpTarget = `${targetPath}.${process.pid}.tmp`;
      await fsp.writeFile(tmpTarget, buf, { mode: 0o755 });
      await fsp.rename(tmpTarget, targetPath);
      return targetPath;
    } catch (err) {
      // If a refresh fails but an older binary exists, keep using it.
      try {
        await fsp.access(targetPath, fs.constants.X_OK);
        return targetPath;
      } catch {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to download yt-dlp binary (${msg})`);
      }
    }
  })().catch((err) => {
    ytDlpInitPromise = null;
    throw err;
  });

  return ytDlpInitPromise;
}

// Arguments shared by every yt-dlp call. YouTube blocks most datacenter IPs
// with a "confirm you're not a bot" check; a cookies file (or proxy) from a
// logged-in browser is the reliable way around it.
function commonYtDlpArgs(): string[] {
  const args = ["--no-playlist", "--no-warnings", "--js-runtimes", "node"];
  if (process.env.FFMPEG_PATH) args.push("--ffmpeg-location", process.env.FFMPEG_PATH);

  const cookiesFile =
    process.env.YTDLP_COOKIES_FILE ||
    (fs.existsSync(path.join(__dirname, "cookies.txt")) ? path.join(__dirname, "cookies.txt") : "");
  if (cookiesFile) args.push("--cookies", cookiesFile);
  if (process.env.YTDLP_PROXY) args.push("--proxy", process.env.YTDLP_PROXY);
  return args;
}

function friendlyYtDlpError(raw: string): string {
  if (/not a bot|confirm you|Sign in to confirm|sign in/i.test(raw)) {
    return "YouTube is blocking this server's IP (bot check). Add a cookies.txt exported from a logged-in browser (see README) or run the app on your own computer/home network.";
  }
  if (/Private video|members-only|Video unavailable|has been removed/i.test(raw)) {
    return "This video is private, removed, or unavailable.";
  }
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  const errLine = [...lines].reverse().find((l) => l.startsWith("ERROR:"));
  return (errLine ?? lines[lines.length - 1] ?? "yt-dlp failed").replace(/^ERROR:\s*/, "");
}

const YTDL_CLIENTS = [
  Client.WebEmbedded,
  Client.Mweb,
  Client.Tv,
  Client.WebCreator,
  Client.VisionOS,
  Client.WebMusic
];

let sharedPoTokenPromise: Promise<unknown> | null = null;
function getSharedPoTokenProvider() {
  if (!sharedPoTokenPromise) {
    sharedPoTokenPromise = createPoTokenProvider().catch(() => null);
  }
  return sharedPoTokenPromise;
}

async function createFreshYtdl() {
  const poProvider = await getSharedPoTokenProvider();
  return new Ytdl({
    clients: YTDL_CLIENTS,
    ...(poProvider ? { getPoToken: poProvider } : {})
  });
}

interface CachedYtdlEntry {
  info: unknown;
  ytdl: InstanceType<typeof Ytdl>;
  cachedAt: number;
}

const ytdlCache = new Map<string, CachedYtdlEntry>();

interface DownloadTicket {
  id: string;
  url: string;
  engine: DownloadEngine;
  videoId?: string;
  title: string;
  formatId?: string;
  itag?: number;
  audioItag?: number;
  needsMuxing: boolean;
  needsTranscode?: boolean;
  targetExt: string;
  createdAt: number;
}

const downloadTickets = new Map<string, DownloadTicket>();

setInterval(() => {
  const now = Date.now();
  for (const [id, ticket] of downloadTickets.entries()) {
    if (now - ticket.createdAt > 5 * 60 * 1000) {
      downloadTickets.delete(id);
    }
  }
  for (const [vid, entry] of ytdlCache.entries()) {
    if (now - entry.cachedAt > 10 * 60 * 1000) {
      ytdlCache.delete(vid);
    }
  }
}, 60 * 1000).unref();

function extractVideoId(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    return id || null;
  }

  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com"
  ) {
    const v = parsed.searchParams.get("v");
    if (v) return v;

    const parts = parsed.pathname.split("/").filter(Boolean);
    if (
      parts.length >= 2 &&
      ["shorts", "embed", "live", "v"].includes(parts[0])
    ) {
      return parts[1];
    }
  }

  return null;
}

function isPrivateHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function isValidPublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (!ALLOW_PRIVATE_URLS && isPrivateHostname(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function extractBalancedJson(source: string, marker: string): Record<string, unknown> | null {
  const idx = source.indexOf(marker);
  if (idx === -1) return null;

  const start = source.indexOf("{", idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

async function fetchPublicYouTubeMetadata(videoId: string): Promise<{
  title: string | null;
  author: string | null;
  thumbnail: string | null;
  duration: number | null;
  webpageUrl: string;
}> {
  const webpageUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  let title: string | null = null;
  let author: string | null = null;
  let thumbnail: string | null = null;
  let duration: number | null = null;

  try {
    const pageRes = await fetch(`${webpageUrl}&hl=en`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9"
      }
    });

    if (pageRes.ok) {
      const html = await pageRes.text();
      const playerResponse =
        extractBalancedJson(html, "var ytInitialPlayerResponse =") ||
        extractBalancedJson(html, "ytInitialPlayerResponse =");

      const details = playerResponse?.videoDetails as
        | {
            title?: string;
            author?: string;
            lengthSeconds?: string;
            thumbnail?: { thumbnails?: Array<{ url?: string }> };
          }
        | undefined;

      if (details) {
        title = details.title ?? null;
        author = details.author ?? null;
        duration = details.lengthSeconds ? Number(details.lengthSeconds) : null;
        const thumbs = details.thumbnail?.thumbnails;
        if (Array.isArray(thumbs) && thumbs.length > 0) {
          thumbnail = thumbs[thumbs.length - 1].url ?? null;
        }
      }
    }
  } catch {
    // Fallback to oEmbed below
  }

  if (!title || !thumbnail) {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(webpageUrl)}&format=json`;
    const oembedRes = await fetch(oembedUrl);
    if (oembedRes.ok) {
      const oembed = (await oembedRes.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      title = title ?? oembed.title ?? null;
      author = author ?? oembed.author_name ?? null;
      thumbnail = thumbnail ?? oembed.thumbnail_url ?? null;
    }
  }

  return { title, author, thumbnail, duration, webpageUrl };
}

interface YtDlpRawFormat {
  format_id: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  width?: number;
  fps?: number;
  abr?: number;
  tbr?: number;
  filesize?: number;
  filesize_approx?: number;
  format_note?: string;
  protocol?: string;
}

interface YtDlpJsonDump {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  thumbnail?: string;
  duration?: number;
  webpage_url?: string;
  extractor_key?: string;
  extractor?: string;
  formats?: YtDlpRawFormat[];
}

function runYtDlpJson(ytDlpBin: string, url: string): Promise<YtDlpJsonDump> {
  return new Promise((resolve, reject) => {
    const args = ["--dump-single-json", ...commonYtDlpArgs(), "--", url];

    const proc = spawn(ytDlpBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error("yt-dlp timed out while inspecting URL"));
    }, 35000);

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(friendlyYtDlpError(stderr.trim() || `yt-dlp exited with code ${code}`)));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as YtDlpJsonDump);
      } catch {
        reject(new Error("Failed to parse yt-dlp metadata output"));
      }
    });
  });
}

// Selector that prefers H.264 + AAC so the resulting MP4 plays everywhere.
const AUTO_BEST_SELECTOR =
  "bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b";

function autoFormatOptions(): FormatOption[] {
  return [
    {
      id: "ytdlp-auto-best",
      engine: "ytdlp",
      formatId: "auto",
      qualityLabel: "Best",
      container: "MP4 (yt-dlp + FFmpeg)",
      codecs: "h264 + aac",
      category: "video-mux",
      contentLengthBytes: null,
      needsMuxing: true,
      targetExt: "mp4"
    },
    {
      id: "ytdlp-auto-mp3",
      engine: "ytdlp",
      formatId: "bestaudio/best",
      qualityLabel: "192 kbps MP3",
      container: "MP3 (yt-dlp + FFmpeg)",
      codecs: "libmp3lame",
      category: "audio",
      audioBitrate: 192,
      contentLengthBytes: null,
      needsMuxing: false,
      needsTranscode: true,
      targetExt: "mp3"
    }
  ];
}

function buildYtDlpFormatOptions(rawFormats: YtDlpRawFormat[]): FormatOption[] {
  const options: FormatOption[] = [];

  const playable = rawFormats.filter(
    (f) => f.format_id && f.ext !== "mhtml" && f.format_note !== "storyboard"
  );

  const audioOnly = playable
    .filter((f) => (!f.vcodec || f.vcodec === "none") && f.acodec && f.acodec !== "none")
    .sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0));

  const bestM4aAudio =
    audioOnly.find((f) => f.ext === "m4a" || f.ext === "mp4") ?? audioOnly[0];

  // 1. Combined video + audio streams
  const combined = playable
    .filter(
      (f) =>
        f.vcodec &&
        f.vcodec !== "none" &&
        f.acodec &&
        f.acodec !== "none"
    )
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));

  const seenCombined = new Set<string>();
  for (const f of combined) {
    const label = f.height ? `${f.height}p` : f.format_note || f.format_id;
    const ext = f.ext || "mp4";
    const key = `${label}-${ext}`;
    if (seenCombined.has(key)) continue;
    seenCombined.add(key);

    const bytes = f.filesize ?? f.filesize_approx ?? null;
    options.push({
      id: `ytdlp-comb-${f.format_id}`,
      engine: "ytdlp",
      formatId: f.format_id,
      qualityLabel: label,
      container: ext.toUpperCase(),
      codecs: `${f.vcodec} + ${f.acodec}`,
      category: "combined",
      fps: f.fps ? Math.round(f.fps) : undefined,
      audioBitrate: f.abr ? Math.round(f.abr) : undefined,
      contentLengthBytes: bytes,
      needsMuxing: false,
      targetExt: ext
    });
  }

  // 2. Adaptive high-res video + audio merged by yt-dlp + FFmpeg
  const adaptiveVideo = playable
    .filter(
      (f) =>
        f.vcodec &&
        f.vcodec !== "none" &&
        (!f.acodec || f.acodec === "none") &&
        (f.height ?? 0) >= 360
    )
    .sort((a, b) => {
      const hDiff = (b.height ?? 0) - (a.height ?? 0);
      if (hDiff !== 0) return hDiff;
      const aPrefer = a.ext === "mp4" && a.protocol !== "m3u8_native" ? 1 : 0;
      const bPrefer = b.ext === "mp4" && b.protocol !== "m3u8_native" ? 1 : 0;
      return bPrefer - aPrefer;
    });

  const seenAdaptive = new Set<string>();
  for (const f of adaptiveVideo) {
    const label = f.height ? `${f.height}p` : f.format_note || f.format_id;
    if (seenAdaptive.has(label)) continue;
    if ((f.height ?? 0) < 720 && seenCombined.has(`${label}-mp4`)) continue;
    seenAdaptive.add(label);

    const vBytes = f.filesize ?? f.filesize_approx ?? 0;
    const aBytes = bestM4aAudio?.filesize ?? bestM4aAudio?.filesize_approx ?? 0;
    const approxBytes = vBytes > 0 ? vBytes + aBytes : null;

    options.push({
      id: `ytdlp-mux-${f.format_id}`,
      engine: "ytdlp",
      formatId: f.format_id,
      qualityLabel: label,
      container: "MP4 (yt-dlp + FFmpeg)",
      codecs: `${f.vcodec} + aac`,
      category: "video-mux",
      fps: f.fps ? Math.round(f.fps) : undefined,
      contentLengthBytes: approxBytes,
      needsMuxing: true,
      targetExt: "mp4"
    });
  }

  // 3. Audio-only tracks
  const seenAudio = new Set<string>();
  for (const f of audioOnly) {
    const bitrate = Math.round(f.abr ?? f.tbr ?? 128);
    const ext = f.ext || "m4a";
    const key = `${ext}-${bitrate}`;
    if (seenAudio.has(key)) continue;
    seenAudio.add(key);

    const bytes = f.filesize ?? f.filesize_approx ?? null;
    options.push({
      id: `ytdlp-aud-${f.format_id}`,
      engine: "ytdlp",
      formatId: f.format_id,
      qualityLabel: `${bitrate} kbps`,
      container: ext.toUpperCase(),
      codecs: f.acodec || ext,
      category: "audio",
      audioBitrate: bitrate,
      contentLengthBytes: bytes,
      needsMuxing: false,
      targetExt: ext
    });
  }

  // 4. MP3 192kbps extraction via yt-dlp + FFmpeg
  if (playable.length > 0) {
    options.push({
      id: "ytdlp-mp3-192",
      engine: "ytdlp",
      formatId: bestM4aAudio?.format_id || "bestaudio/best",
      qualityLabel: "192 kbps MP3",
      container: "MP3 (yt-dlp + FFmpeg)",
      codecs: "libmp3lame",
      category: "audio",
      audioBitrate: 192,
      contentLengthBytes: null,
      needsMuxing: false,
      needsTranscode: true,
      targetExt: "mp3"
    });
  }

  return options;
}

interface RawYtdlFormat {
  itag: number;
  hasVideo: boolean;
  hasAudio: boolean;
  qualityLabel?: string | null;
  height?: number | null;
  fps?: number | null;
  container?: string | null;
  codecs?: string | null;
  audioBitrate?: number | null;
  contentLength?: string | null;
}

function buildYtdlFallbackOptions(formats: RawYtdlFormat[]): FormatOption[] {
  const options: FormatOption[] = [];

  const audioOnly = formats
    .filter((f) => !f.hasVideo && f.hasAudio)
    .sort((a, b) => (b.audioBitrate ?? 0) - (a.audioBitrate ?? 0));

  const bestM4aAudio =
    audioOnly.find((f) => f.container === "mp4" || f.container === "m4a") ??
    audioOnly[0];

  const combined = formats
    .filter((f) => f.hasVideo && f.hasAudio)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));

  const seenCombined = new Set<string>();
  for (const fmt of combined) {
    const label = fmt.qualityLabel || `${fmt.height ?? "?"}p`;
    const key = `${label}-${fmt.container ?? "mp4"}`;
    if (seenCombined.has(key)) continue;
    seenCombined.add(key);

    const len = fmt.contentLength ? Number(fmt.contentLength) : null;
    options.push({
      id: `ytdl-comb-${fmt.itag}`,
      engine: "ytdl",
      itag: fmt.itag,
      qualityLabel: label,
      container: (fmt.container ?? "mp4").toUpperCase(),
      codecs: fmt.codecs ?? "avc1 + mp4a",
      category: "combined",
      fps: fmt.fps ?? undefined,
      audioBitrate: fmt.audioBitrate ?? undefined,
      contentLengthBytes: Number.isFinite(len) ? len : null,
      needsMuxing: false,
      targetExt: fmt.container === "webm" ? "webm" : "mp4"
    });
  }

  const adaptiveVideo = formats
    .filter((f) => f.hasVideo && !f.hasAudio && (f.height ?? 0) >= 360)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));

  const seenAdaptive = new Set<string>();
  for (const fmt of adaptiveVideo) {
    const label = fmt.qualityLabel || `${fmt.height ?? "?"}p`;
    if (seenAdaptive.has(label)) continue;
    if ((fmt.height ?? 0) < 720 && seenCombined.has(`${label}-mp4`)) continue;
    seenAdaptive.add(label);

    const vLen = fmt.contentLength ? Number(fmt.contentLength) : 0;
    const aLen = bestM4aAudio?.contentLength ? Number(bestM4aAudio.contentLength) : 0;
    const approxBytes = vLen > 0 && aLen > 0 ? vLen + aLen : vLen > 0 ? vLen : null;

    options.push({
      id: `ytdl-mux-${fmt.itag}`,
      engine: "ytdl",
      itag: fmt.itag,
      audioItag: bestM4aAudio?.itag,
      qualityLabel: label,
      container: "MP4 (FFmpeg)",
      codecs: `${fmt.codecs ?? "video"} + aac`,
      category: "video-mux",
      fps: fmt.fps ?? undefined,
      contentLengthBytes: approxBytes,
      needsMuxing: Boolean(bestM4aAudio),
      targetExt: "mp4"
    });
  }

  if (bestM4aAudio) {
    options.push({
      id: `ytdl-mp3-${bestM4aAudio.itag}`,
      engine: "ytdl",
      itag: bestM4aAudio.itag,
      qualityLabel: "192 kbps MP3",
      container: "MP3 (FFmpeg)",
      codecs: "libmp3lame",
      category: "audio",
      audioBitrate: 192,
      contentLengthBytes: null,
      needsMuxing: false,
      needsTranscode: true,
      targetExt: "mp3"
    });
  }

  return options;
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "video").slice(0, 120);
}

function setDownloadHeaders(res: express.Response, baseTitle: string, ext: string, contentType: string) {
  const safeBase = sanitizeFilename(baseTitle);
  const asciiFallback = safeBase.replace(/[^\x20-\x7E]/g, "_") || "video";
  const filename = `${safeBase}.${ext}`;
  const asciiFilename = `${asciiFallback}.${ext}`;

  res.setHeader("Content-Type", contentType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
}

async function handleInfoRequest(url: string): Promise<VideoInfoResponse> {
  if (!isValidPublicUrl(url)) {
    throw new Error("Please enter a valid public http(s) video URL.");
  }

  const videoId = extractVideoId(url);

  // 1. Primary extraction with yt-dlp
  try {
    const ytDlpBin = await ensureYtDlp();
    const dump = await runYtDlpJson(ytDlpBin, url);
    const formats = buildYtDlpFormatOptions(dump.formats ?? []);

    if (formats.length > 0) {
      formats.unshift(autoFormatOptions()[0]);
      return {
        sourceType: videoId ? "youtube" : "media",
        extractor: dump.extractor_key || dump.extractor || (videoId ? "YouTube" : "yt-dlp"),
        videoId: videoId ?? dump.id,
        title: dump.title || "Untitled Video",
        author: dump.uploader || dump.channel || null,
        thumbnail: dump.thumbnail || null,
        duration: typeof dump.duration === "number" ? Math.round(dump.duration) : null,
        webpage_url: dump.webpage_url || url,
        formats
      };
    }
  } catch (ytDlpErr: unknown) {
    // 2. If YouTube URL failed in yt-dlp, try @distube/ytdl-core fallback
    if (videoId) {
      try {
        const ytdl = await createFreshYtdl();
        const info = await ytdl.getInfo(url);
        ytdlCache.set(videoId, { info, ytdl, cachedAt: Date.now() });

        const details = info.videoDetails;
        const thumbs = details.thumbnails ?? [];
        const bestThumb = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : null;

        return {
          sourceType: "youtube",
          extractor: "YouTube",
          videoId,
          title: details.title || "Untitled Video",
          author: details.author?.name ?? null,
          thumbnail: bestThumb,
          duration: details.lengthSeconds ? Number(details.lengthSeconds) : null,
          webpage_url: details.video_url || `https://www.youtube.com/watch?v=${videoId}`,
          formats: buildYtdlFallbackOptions(info.formats as RawYtdlFormat[])
        };
      } catch {
        // Fall through to public YouTube metadata fallback
      }

      const ytDlpMessage = ytDlpErr instanceof Error ? ytDlpErr.message : "Extraction failed";
      const isBotCheck =
        ytDlpMessage.includes("bot check") ||
        ytDlpMessage.includes("not a bot") ||
        ytDlpMessage.includes("confirm you") ||
        ytDlpMessage.includes("Sign in");

      const fallbackMeta = await fetchPublicYouTubeMetadata(videoId);
      if (!fallbackMeta.title && !isBotCheck) {
        throw new Error(ytDlpMessage);
      }

      return {
        sourceType: "youtube",
        extractor: "YouTube",
        videoId,
        title: fallbackMeta.title || `YouTube Video (${videoId})`,
        author: fallbackMeta.author,
        thumbnail: fallbackMeta.thumbnail,
        duration: fallbackMeta.duration,
        webpage_url: fallbackMeta.webpageUrl,
        notice: isBotCheck
          ? ytDlpMessage
          : `${ytDlpMessage} The download will still be attempted with automatic quality selection.`,
        formats: autoFormatOptions()
      };
    }

    // 3. Non-YouTube fallback: check if direct downloadable media file (HEAD)
    try {
      const headRes = await fetch(url, { method: "HEAD" });
      const contentType = headRes.headers.get("content-type") || "";
      if (headRes.ok && (contentType.startsWith("video/") || contentType.startsWith("audio/"))) {
        const lenHeader = headRes.headers.get("content-length");
        const len = lenHeader ? Number(lenHeader) : null;
        const parsedUrl = new URL(url);
        const rawName = decodeURIComponent(path.basename(parsedUrl.pathname) || "media-file");
        const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(rawName);
        const ext = extMatch ? extMatch[1].toLowerCase() : "mp4";
        const title = rawName.replace(/\.[^.]+$/, "") || "Direct Media File";

        return {
          sourceType: "direct",
          extractor: "Direct HTTP",
          title,
          author: parsedUrl.hostname,
          thumbnail: null,
          duration: null,
          webpage_url: url,
          formats: [
            {
              id: "direct-source",
              engine: "direct",
              qualityLabel: "Original Source",
              container: ext.toUpperCase(),
              codecs: contentType,
              category: "direct",
              contentLengthBytes: Number.isFinite(len) ? len : null,
              needsMuxing: false,
              targetExt: ext
            }
          ]
        };
      }
    } catch {
      // Ignore HEAD failure and throw original yt-dlp error
    }

    throw ytDlpErr;
  }

  throw new Error("No downloadable video or audio formats found for this URL.");
}

app.post(["/api/info", "/info"], async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  if (!url) {
    return res.status(400).json({ error: "URL required" });
  }

  try {
    const info = await handleInfoRequest(url);
    return res.json(info);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to fetch video info";
    return res.status(400).json({ error: message });
  }
});


// ---------------------------------------------------------------------------
// yt-dlp download jobs: the file is fully downloaded, merged and verified on
// the server FIRST. Only then does the browser receive it, so users never get
// an empty/broken file or a saved JSON error page named like a video.
// ---------------------------------------------------------------------------
interface DownloadJob {
  id: string;
  status: "running" | "ready" | "error";
  stage: string;
  progress: number;
  error?: string;
  tmpDir: string;
  filePath?: string;
  ext?: string;
  size?: number;
  title: string;
  createdAt: number;
  proc?: ReturnType<typeof spawn>;
}

const downloadJobs = new Map<string, DownloadJob>();
const MAX_RUNNING_JOBS = 3;

function cleanupJob(job: DownloadJob) {
  job.proc?.kill("SIGKILL");
  downloadJobs.delete(job.id);
  fsp.rm(job.tmpDir, { recursive: true, force: true }).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const job of downloadJobs.values()) {
    if (now - job.createdAt > 30 * 60 * 1000) cleanupJob(job);
  }
}, 60 * 1000).unref();

function runCommand(cmd: string, args: string[]): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    p.stdout.on("data", (d) => (stdout += d.toString()));
    p.on("error", () => resolve({ code: null, stdout: "" }));
    p.on("close", (code) => resolve({ code, stdout }));
  });
}

// Confirms the file really contains playable media of the requested kind.
async function verifyMediaFile(filePath: string, expectVideo: boolean): Promise<void> {
  const stat = await fsp.stat(filePath);
  if (stat.size < 1024) throw new Error("Downloaded file is empty or truncated.");

  const probe = await runCommand(FFPROBE_PATH, [
    "-v", "error",
    "-show_entries", "stream=codec_type:format=duration",
    "-of", "json",
    filePath
  ]);
  if (probe.code === null) return; // ffprobe not installed: skip verification
  if (probe.code !== 0) throw new Error("Downloaded file is not a valid media file.");

  const info = JSON.parse(probe.stdout || "{}") as {
    streams?: Array<{ codec_type?: string }>;
    format?: { duration?: string };
  };
  const types = new Set((info.streams ?? []).map((st) => st.codec_type));
  if (expectVideo && !types.has("video")) {
    throw new Error("Download finished but the file has no video stream.");
  }
  if (!expectVideo && !types.has("audio")) {
    throw new Error("Download finished but the file has no audio stream.");
  }
  const duration = Number(info.format?.duration ?? 0);
  if (!(duration > 0)) throw new Error("Downloaded file has no playable duration.");
}

async function runYtDlpJob(job: DownloadJob, ticket: DownloadTicket) {
  try {
    const ytDlpBin = await ensureYtDlp();
    const outTemplate = path.join(job.tmpDir, "output.%(ext)s");
    const args = [...commonYtDlpArgs(), "--newline", "--no-part", "--concurrent-fragments", "4"];

    const wantsAudio = Boolean(ticket.needsTranscode) || ticket.targetExt === "mp3" || ticket.targetExt === "m4a";

    if (ticket.needsTranscode) {
      args.push(
        "-f", ticket.formatId || "bestaudio/best",
        "-x", "--audio-format", "mp3", "--audio-quality", "192K"
      );
    } else if (ticket.formatId === "auto") {
      args.push("-f", AUTO_BEST_SELECTOR, "--merge-output-format", "mp4");
    } else if (ticket.needsMuxing && ticket.formatId) {
      args.push(
        "-f", `${ticket.formatId}+bestaudio[ext=m4a]/${ticket.formatId}+bestaudio/best`,
        "--merge-output-format", "mp4"
      );
    } else if (ticket.formatId) {
      args.push("-f", ticket.formatId);
    } else {
      args.push("-f", AUTO_BEST_SELECTOR, "--merge-output-format", "mp4");
    }
    args.push("-o", outTemplate, "--", ticket.url);

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(ytDlpBin, args, { stdio: ["ignore", "pipe", "pipe"] });
      job.proc = proc;
      let stderr = "";
      let pass = 0;
      let lastPct = 0;

      const onLine = (line: string) => {
        const m = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line);
        if (m) {
          const pct = Number(m[1]);
          if (pct < lastPct - 50) pass++; // second stream (audio) started
          lastPct = pct;
          job.stage = "downloading";
          // Video+audio come as two passes; weight them 85/15 so the bar never jumps back.
          job.progress = pass === 0 ? pct * 0.85 : 85 + pct * 0.15;
        } else if (/\[(Merger|ExtractAudio|VideoRemuxer|FixupM3u8|FixupM4a)/.test(line)) {
          job.stage = "processing";
          job.progress = 99;
        }
      };

      let buf = "";
      proc.stdout.on("data", (d) => {
        buf += d.toString();
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? "";
        lines.forEach(onLine);
      });
      proc.stderr.on("data", (d) => {
        stderr += d.toString();
      });
      proc.on("error", reject);
      proc.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(friendlyYtDlpError(stderr.trim() || `yt-dlp exited with code ${code}`)));
      });
    });

    // Pick the real output (largest finished file), ignoring leftovers.
    const names = (await fsp.readdir(job.tmpDir)).filter(
      (f) => f.startsWith("output.") && !/\.(part|ytdl|temp)$/i.test(f)
    );
    let best: { name: string; size: number } | null = null;
    for (const name of names) {
      const st = await fsp.stat(path.join(job.tmpDir, name));
      if (!best || st.size > best.size) best = { name, size: st.size };
    }
    if (!best) throw new Error("yt-dlp completed without producing an output file");

    const fullPath = path.join(job.tmpDir, best.name);
    job.stage = "verifying";
    await verifyMediaFile(fullPath, !wantsAudio);

    job.filePath = fullPath;
    job.ext = path.extname(best.name).replace(/^\./, "").toLowerCase() || ticket.targetExt;
    job.size = best.size;
    job.progress = 100;
    job.stage = "ready";
    job.status = "ready";
  } catch (err: unknown) {
    job.status = "error";
    job.error = err instanceof Error ? err.message : "Download failed";
    fsp.rm(job.tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

app.get("/api/download-status/:id", (req, res) => {
  const job = downloadJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Download expired or not found" });
  return res.json({
    status: job.status,
    stage: job.stage,
    progress: Math.round(job.progress),
    error: job.error
  });
});

app.post("/api/download-ticket", (req, res) => {
  const {
    url,
    engine,
    title,
    formatId,
    itag,
    audioItag,
    needsMuxing,
    needsTranscode,
    targetExt
  } = req.body ?? {};

  if (typeof url !== "string" || !isValidPublicUrl(url.trim())) {
    return res.status(400).json({ error: "Valid public URL is required" });
  }

  const validEngine: DownloadEngine =
    engine === "ytdl" ? "ytdl" : engine === "direct" ? "direct" : "ytdlp";

  const videoId = extractVideoId(url.trim()) ?? undefined;
  const id = crypto.randomUUID();
  downloadTickets.set(id, {
    id,
    url: url.trim(),
    engine: validEngine,
    videoId,
    title: typeof title === "string" && title.trim() ? title.trim() : "video",
    formatId:
      typeof formatId === "string" && /^[a-zA-Z0-9+_.-]+(\/[a-zA-Z0-9+_.-]+)*$/.test(formatId)
        ? formatId
        : undefined,
    itag: typeof itag === "number" ? itag : undefined,
    audioItag: typeof audioItag === "number" ? audioItag : undefined,
    needsMuxing: Boolean(needsMuxing),
    needsTranscode: Boolean(needsTranscode),
    targetExt:
      typeof targetExt === "string" && /^[a-z0-9]{2,5}$/i.test(targetExt)
        ? targetExt.toLowerCase()
        : "mp4",
    createdAt: Date.now()
  });

  if (validEngine === "ytdlp") {
    const running = [...downloadJobs.values()].filter((j) => j.status === "running").length;
    if (running >= MAX_RUNNING_JOBS) {
      downloadTickets.delete(id);
      return res.status(429).json({ error: "Server is busy with other downloads. Try again in a moment." });
    }
    const ticket = downloadTickets.get(id)!;
    downloadTickets.delete(id);
    const job: DownloadJob = {
      id,
      status: "running",
      stage: "starting",
      progress: 0,
      tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), "streamfetch-job-")),
      title: ticket.title,
      createdAt: Date.now()
    };
    downloadJobs.set(id, job);
    void runYtDlpJob(job, ticket);
    return res.json({ ticketId: id, mode: "job" });
  }

  return res.json({ ticketId: id, mode: "stream" });
});

app.get("/api/download/:ticketId", async (req, res) => {
  const job = downloadJobs.get(req.params.ticketId);
  if (job) {
    if (job.status !== "ready" || !job.filePath) {
      return res.status(409).json({ error: job.error || "Download is not ready yet" });
    }
    const mimes: Record<string, string> = {
      mp4: "video/mp4", webm: "video/webm", m4a: "audio/mp4",
      mp3: "audio/mpeg", mkv: "video/x-matroska"
    };
    setDownloadHeaders(res, job.title, job.ext || "mp4", mimes[job.ext || ""] || "application/octet-stream");
    res.setHeader("Content-Length", String(job.size ?? 0));
    res.on("close", () => {
      // Keep the file briefly so a dropped connection can be retried, then free disk.
      setTimeout(() => cleanupJob(job), 2 * 60 * 1000).unref();
    });
    try {
      await pipeline(fs.createReadStream(job.filePath), res);
    } catch {
      res.end();
    }
    return;
  }

  const ticket = downloadTickets.get(req.params.ticketId);
  if (!ticket) {
    return res.status(404).json({ error: "Download ticket expired or not found" });
  }
  downloadTickets.delete(ticket.id);

  const mimeMap: Record<string, string> = {
    mp4: "video/mp4",
    webm: "video/webm",
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    mkv: "video/x-matroska"
  };

  try {
    // Engine 1: Direct HTTP stream
    if (ticket.engine === "direct") {
      const upstream = await fetch(ticket.url);
      if (!upstream.ok || !upstream.body) {
        return res.status(502).json({ error: `Upstream returned HTTP ${upstream.status}` });
      }

      const contentType = upstream.headers.get("content-type") || "application/octet-stream";
      const contentLen = upstream.headers.get("content-length");
      setDownloadHeaders(res, ticket.title, ticket.targetExt, contentType);
      if (contentLen) res.setHeader("Content-Length", contentLen);

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import("node:stream/web").ReadableStream
      );
      await pipeline(nodeStream, res);
      return;
    }

    // Engine 3: @distube/ytdl-core fallback
    const vid = ticket.videoId ?? extractVideoId(ticket.url);
    let entry = vid ? ytdlCache.get(vid) : undefined;
    if (!entry) {
      const ytdl = await createFreshYtdl();
      const info = await ytdl.getInfo(ticket.url);
      entry = { info, ytdl, cachedAt: Date.now() };
      if (vid) ytdlCache.set(vid, entry);
    }

    const info = entry.info as { formats: RawYtdlFormat[] };
    const activeYtdl = entry.ytdl;
    const videoFormat = info.formats.find((f) => f.itag === ticket.itag);
    if (!videoFormat) {
      return res.status(404).json({ error: "Requested format is no longer available" });
    }

    if (ticket.needsTranscode) {
      setDownloadHeaders(res, ticket.title, "mp3", "audio/mpeg");
      const audioStream: Readable = activeYtdl.download(info, { format: videoFormat });
      const ffmpeg = spawn(FFMPEG_PATH, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "192k",
        "-f",
        "mp3",
        "pipe:1"
      ]);
      res.on("close", () => {
        audioStream.destroy();
        ffmpeg.kill("SIGKILL");
      });
      audioStream.pipe(ffmpeg.stdin);
      await pipeline(ffmpeg.stdout, res);
      return;
    }

    if (ticket.needsMuxing && ticket.audioItag) {
      const audioFormat = info.formats.find((f) => f.itag === ticket.audioItag);
      if (!audioFormat) {
        return res.status(404).json({ error: "Audio track for muxing unavailable" });
      }

      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "streamfetch-"));
      const vPath = path.join(tmpDir, `video.${videoFormat.container || "mp4"}`);
      const aPath = path.join(tmpDir, `audio.${audioFormat.container || "m4a"}`);
      const outPath = path.join(tmpDir, "output.mp4");

      try {
        const vStream: Readable = activeYtdl.download(info, { format: videoFormat });
        const aStream: Readable = activeYtdl.download(info, { format: audioFormat });
        await Promise.all([
          pipeline(vStream, fs.createWriteStream(vPath)),
          pipeline(aStream, fs.createWriteStream(aPath))
        ]);

        await new Promise<void>((resolve, reject) => {
          const ff = spawn(FFMPEG_PATH, [
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            vPath,
            "-i",
            aPath,
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            "-y",
            outPath
          ]);
          ff.on("error", reject);
          ff.on("close", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`FFmpeg exited with code ${code}`));
          });
        });

        const stat = await fsp.stat(outPath);
        setDownloadHeaders(res, ticket.title, "mp4", "video/mp4");
        res.setHeader("Content-Length", String(stat.size));
        await pipeline(fs.createReadStream(outPath), res);
      } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
      return;
    }

    setDownloadHeaders(
      res,
      ticket.title,
      ticket.targetExt,
      mimeMap[ticket.targetExt] || "application/octet-stream"
    );
    if (videoFormat.contentLength) {
      res.setHeader("Content-Length", videoFormat.contentLength);
    }

    const mediaStream: Readable = activeYtdl.download(info, { format: videoFormat });
    res.on("close", () => {
      mediaStream.destroy();
    });
    await pipeline(mediaStream, res);
  } catch (err: unknown) {
    if (!res.headersSent) {
      const message = err instanceof Error ? err.message : "Download failed";
      res.status(500).json({ error: message });
    } else {
      res.end();
    }
  }
});

async function startServer() {
  // Pre-warm yt-dlp binary check in background
  ensureYtDlp().catch(() => {});

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
