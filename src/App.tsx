import { useState, useMemo, useRef, type FormEvent } from "react";
import {
  Download,
  ClipboardPaste,
  X,
  Film,
  Music,
  AlertCircle,
  ExternalLink,
  CheckCircle2,
  Loader2
} from "lucide-react";
import { Header } from "./components/Header.tsx";
import type {
  DownloadHistoryItem,
  FormatCategory,
  FormatOption,
  VideoInfoResponse
} from "./types.ts";

type Lang = "en" | "bn";
type FilterTab = "all" | FormatCategory;

const COPY = {
  en: {
    heading: "YouTube & Media Video Downloader",
    subheading:
      "Inspect available video resolutions, mux high-definition streams with FFmpeg, or extract audio directly to your device.",
    placeholder: "Paste a YouTube link (watch, shorts, youtu.be) or direct .mp4 URL",
    paste: "Paste",
    fetch: "Get Video",
    fetching: "Loading...",
    quickDownloadVideo: "Download Best MP4",
    quickDownloadAudio: "Download MP3",
    allFormats: "All Formats",
    combined: "Video + Audio",
    hdMux: "HD Video (FFmpeg)",
    audioOnly: "Audio Only",
    colQuality: "Quality",
    colFormat: "Container & Codec",
    colType: "Delivery",
    colSize: "Est. Size",
    colAction: "Action",
    downloadBtn: "Download",
    preparingBtn: "Preparing...",
    emptyTitle: "Ready to download a video",
    emptyBody:
      "Enter any YouTube video URL or public direct media link above to inspect available MP4, WebM, M4A, and MP3 download streams.",
    step1Title: "01. Paste URL",
    step1Desc: "Supports standard YouTube watch links, Shorts, youtu.be, and direct MP4/WebM URLs.",
    step2Title: "02. Select Quality",
    step2Desc: "Choose instant muxed video, FFmpeg-merged 1080p/4K MP4, or MP3/M4A audio.",
    step3Title: "03. Direct Save",
    step3Desc: "Streams directly to your browser with real file headers and sanitized titles.",
    downloadsHeading: "Session Downloads",
    downloadsEmpty: "No downloads started in this session yet.",
    clearHistory: "Clear History",
    openOriginal: "Open Source Link",
    startedStatus: "Download started"
  },
  bn: {
    heading: "YouTube ও মিডিয়া ভিডিও ডাউনলোডার",
    subheading:
      "ভিডিওর সব রেজোলিউশন দেখুন, FFmpeg দিয়ে HD ভিডিও মার্জ করুন অথবা সরাসরি অডিও ফাইল ডাউনলোড করুন।",
    placeholder: "YouTube লিংক (watch, shorts, youtu.be) অথবা সরাসরি .mp4 লিংক দিন",
    paste: "পেস্ট",
    fetch: "ভিডিও দেখুন",
    fetching: "লোড হচ্ছে...",
    quickDownloadVideo: "সেরা MP4 ডাউনলোড",
    quickDownloadAudio: "MP3 অডিও ডাউনলোড",
    allFormats: "সব ফরম্যাট",
    combined: "ভিডিও + অডিও",
    hdMux: "HD ভিডিও (FFmpeg)",
    audioOnly: "শুধু অডিও",
    colQuality: "কোয়ালিটি",
    colFormat: "ফরম্যাট ও কোডেক",
    colType: "ধরন",
    colSize: "আনুমানিক সাইজ",
    colAction: "অ্যাকশন",
    downloadBtn: "ডাউনলোড",
    preparingBtn: "প্রস্তুত হচ্ছে...",
    emptyTitle: "ভিডিও ডাউনলোডের জন্য প্রস্তুত",
    emptyBody:
      "উপরে যেকোনো YouTube লিংক বা সরাসরি মিডিয়া URL দিয়ে MP4, WebM, M4A বা MP3 ফরম্যাটগুলো দেখুন এবং ডাউনলোড করুন।",
    step1Title: "০১. লিংক দিন",
    step1Desc: "YouTube watch, Shorts, youtu.be এবং সরাসরি MP4/WebM লিংক সমর্থিত।",
    step2Title: "০২. কোয়ালিটি বাছুন",
    step2Desc: "সরাসরি ভিডিও, FFmpeg দিয়ে মার্জ করা 1080p/4K MP4 বা MP3/M4A অডিও বেছে নিন।",
    step3Title: "০৩. সরাসরি সেভ করুন",
    step3Desc: "আসল ভিডিওর নামসহ সরাসরি ব্রাউজারে ফাইল স্ট্রিম ডাউনলোড হয়।",
    downloadsHeading: "সেশন ডাউনলোড তালিকা",
    downloadsEmpty: "এই সেশনে এখনো কোনো ডাউনলোড শুরু হয়নি।",
    clearHistory: "তালিকা মুছুন",
    openOriginal: "মূল লিংক খুলুন",
    startedStatus: "ডাউনলোড শুরু হয়েছে"
  }
} as const;

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return "--:--";
  }
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) {
    return "Variable";
  }
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function describeCategory(cat: FormatCategory): string {
  switch (cat) {
    case "combined":
      return "Direct Video + Audio";
    case "video-mux":
      return "FFmpeg Muxed MP4";
    case "audio":
      return "Audio Track";
    case "direct":
      return "Direct Media Stream";
  }
}

export default function App() {
  const [lang, setLang] = useState<Lang>("en");
  const [urlInput, setUrlInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [videoInfo, setVideoInfo] = useState<VideoInfoResponse | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);

  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [history, setHistory] = useState<DownloadHistoryItem[]>([]);

  const t = COPY[lang];

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text.trim());
        setErrorMsg(null);
      } else {
        inputRef.current?.focus();
      }
    } catch {
      inputRef.current?.focus();
      setErrorMsg("Clipboard access denied. Please paste the URL manually.");
    }
  };

  const fetchInfo = async (e?: FormEvent) => {
    e?.preventDefault();
    const targetUrl = urlInput.trim();
    if (!targetUrl) {
      setErrorMsg("Please enter a YouTube or direct media URL.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setDownloadFeedback(null);
    setThumbFailed(false);

    try {
      const res = await fetch("/api/info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetUrl })
      });

      const data = (await res.json()) as VideoInfoResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Unable to fetch video information.");
      }

      setVideoInfo(data);
      setActiveTab("all");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Network error";
      setErrorMsg(message);
    } finally {
      setLoading(false);
    }
  };

  const filteredFormats = useMemo(() => {
    if (!videoInfo) return [];
    if (activeTab === "all") return videoInfo.formats;
    return videoInfo.formats.filter((f) => f.category === activeTab);
  }, [videoInfo, activeTab]);

  const tabCounts = useMemo(() => {
    const counts = {
      all: 0,
      combined: 0,
      "video-mux": 0,
      audio: 0,
      direct: 0
    };
    if (!videoInfo) return counts;
    counts.all = videoInfo.formats.length;
    for (const f of videoInfo.formats) {
      counts[f.category]++;
    }
    return counts;
  }, [videoInfo]);

  const bestVideoFormat = useMemo(() => {
    if (!videoInfo) return null;
    return (
      videoInfo.formats.find((f) => f.category === "video-mux") ??
      videoInfo.formats.find((f) => f.category === "combined") ??
      videoInfo.formats.find((f) => f.category === "direct") ??
      null
    );
  }, [videoInfo]);

  const bestAudioFormat = useMemo(() => {
    if (!videoInfo) return null;
    return (
      videoInfo.formats.find((f) => f.targetExt === "mp3") ??
      videoInfo.formats.find((f) => f.category === "audio") ??
      null
    );
  }, [videoInfo]);

  const handleDownload = async (format: FormatOption) => {
    if (!videoInfo) return;
    setPreparingId(format.id);
    setErrorMsg(null);
    setDownloadFeedback(null);

    try {
      const res = await fetch("/api/download-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: videoInfo.webpage_url,
          engine: format.engine,
          title: videoInfo.title,
          formatId: format.formatId,
          itag: format.itag,
          audioItag: format.audioItag,
          needsMuxing: format.needsMuxing,
          needsTranscode: format.needsTranscode,
          targetExt: format.targetExt
        })
      });

      const data = (await res.json()) as {
        ticketId?: string;
        mode?: "job" | "stream";
        error?: string;
      };
      if (!res.ok || !data.ticketId) {
        throw new Error(data.error || "Failed to initiate download");
      }

      // yt-dlp downloads are prepared on the server first. Wait until the real
      // file is ready (and verified) so errors show here instead of the browser
      // saving a broken file.
      if (data.mode === "job") {
        setProgress(0);
        for (;;) {
          await new Promise((r) => setTimeout(r, 1000));
          const st = await fetch(`/api/download-status/${encodeURIComponent(data.ticketId)}`);
          const status = (await st.json()) as {
            status?: "running" | "ready" | "error";
            progress?: number;
            error?: string;
          };
          if (!st.ok) throw new Error(status.error || "Download status lost");
          if (status.status === "error") throw new Error(status.error || "Download failed");
          setProgress(status.progress ?? 0);
          if (status.status === "ready") break;
        }
      }

      const anchor = document.createElement("a");
      anchor.href = `/api/download/${encodeURIComponent(data.ticketId)}`;
      anchor.download = "";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);

      setDownloadFeedback(
        `${t.startedStatus}: ${videoInfo.title} (${format.qualityLabel} · ${format.targetExt.toUpperCase()})`
      );

      setHistory((prev) => [
        {
          id: `${format.id}-${Date.now()}`,
          title: videoInfo.title,
          qualityLabel: format.qualityLabel,
          ext: format.targetExt.toUpperCase(),
          startedAt: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
          }),
          webpage_url: videoInfo.webpage_url
        },
        ...prev.slice(0, 14)
      ]);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Download failed";
      setErrorMsg(message);
    } finally {
      setPreparingId(null);
      setProgress(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <Header onPasteAction={handlePaste} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10 space-y-10">
        {/* Downloader Input Section */}
        <section id="downloader" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl space-y-2">
              <h1
                className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl"
                style={{ textWrap: "balance" }}
              >
                {t.heading}
              </h1>
              <p className="text-base leading-relaxed text-slate-600">
                {t.subheading}
              </p>
            </div>

            <div
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-1"
              role="group"
              aria-label="Language selection"
            >
              <button
                type="button"
                onClick={() => setLang("en")}
                className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  lang === "en"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang("bn")}
                className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  lang === "bn"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                বাংলা
              </button>
            </div>
          </div>

          <form
            onSubmit={fetchInfo}
            className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <label htmlFor="video-url-input" className="sr-only">
                  Video URL
                </label>
                <input
                  ref={inputRef}
                  id="video-url-input"
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={t.placeholder}
                  className="h-12 w-full rounded-lg border border-slate-200 bg-slate-50 pl-4 pr-20 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:bg-white focus:outline-none"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {urlInput ? (
                    <button
                      type="button"
                      onClick={() => setUrlInput("")}
                      aria-label="Clear URL"
                      className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition-colors cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePaste}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                      {t.paste}
                    </button>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex h-12 min-w-36 items-center justify-center gap-2 rounded-lg bg-red-600 px-6 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t.fetching}
                  </>
                ) : (
                  t.fetch
                )}
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            {downloadFeedback && (
              <div
                role="status"
                className="mt-4 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>{downloadFeedback}</span>
              </div>
            )}
          </form>
        </section>

        {/* Loading Skeleton */}
        {loading && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
            <div className="grid gap-6 md:grid-cols-[320px_1fr]">
              <div className="aspect-video w-full rounded-lg bg-slate-200 animate-pulse" />
              <div className="space-y-3 py-1">
                <div className="h-6 w-3/4 rounded bg-slate-200 animate-pulse" />
                <div className="h-4 w-1/3 rounded bg-slate-100 animate-pulse" />
                <div className="h-4 w-1/2 rounded bg-slate-100 animate-pulse" />
              </div>
            </div>
            <div className="space-y-2 border-t border-slate-200 pt-5">
              <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
              <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
              <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
            </div>
          </section>
        )}

        {/* Empty State */}
        {!loading && !videoInfo && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-8">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {t.emptyTitle}
              </h2>
              <p className="text-sm leading-relaxed text-slate-600">
                {t.emptyBody}
              </p>
            </div>

            <div className="grid gap-6 border-t border-slate-200 pt-6 md:grid-cols-3">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900">{t.step1Title}</h3>
                <p className="text-sm leading-relaxed text-slate-600">{t.step1Desc}</p>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900">{t.step2Title}</h3>
                <p className="text-sm leading-relaxed text-slate-600">{t.step2Desc}</p>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900">{t.step3Title}</h3>
                <p className="text-sm leading-relaxed text-slate-600">{t.step3Desc}</p>
              </div>
            </div>
          </section>
        )}

        {/* Populated Video Info & Format Table */}
        {!loading && videoInfo && (
          <section id="formats" className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {/* Media Overview Row */}
            <div className="grid gap-6 p-6 md:grid-cols-[320px_1fr] items-stretch">
              <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-slate-900">
                {videoInfo.thumbnail && !thumbFailed ? (
                  <img
                    src={videoInfo.thumbnail}
                    alt={videoInfo.title}
                    referrerPolicy="no-referrer"
                    onError={() => setThumbFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-800 px-4 text-center text-slate-300">
                    <Film className="h-8 w-8 text-slate-400" aria-hidden="true" />
                    <span className="line-clamp-2 text-xs font-medium">{videoInfo.title}</span>
                  </div>
                )}

                {videoInfo.duration !== null && (
                  <div className="absolute bottom-2 right-2 rounded bg-slate-950/85 px-2 py-0.5 font-mono text-xs font-medium text-white tabular-nums">
                    {formatDuration(videoInfo.duration)}
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <h2 className="font-display text-xl font-bold leading-snug text-slate-900">
                    {videoInfo.title}
                  </h2>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    {videoInfo.author && <span>{videoInfo.author}</span>}
                    {videoInfo.author && <span aria-hidden="true">·</span>}
                    <span className="font-mono tabular-nums">
                      {videoInfo.duration !== null
                        ? formatDuration(videoInfo.duration)
                        : "Stream"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {videoInfo.extractor || (videoInfo.sourceType === "youtube" ? "YouTube" : "Direct Media")}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  {bestVideoFormat && (
                    <button
                      type="button"
                      disabled={preparingId === bestVideoFormat.id}
                      onClick={() => handleDownload(bestVideoFormat)}
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-red-600 px-5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {preparingId === bestVideoFormat.id ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          {t.preparingBtn}
                          {progress !== null ? ` ${progress}%` : ""}
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" aria-hidden="true" />
                          {t.quickDownloadVideo} ({bestVideoFormat.qualityLabel})
                        </>
                      )}
                    </button>
                  )}

                  {bestAudioFormat && (
                    <button
                      type="button"
                      disabled={preparingId === bestAudioFormat.id}
                      onClick={() => handleDownload(bestAudioFormat)}
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {preparingId === bestAudioFormat.id ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          {t.preparingBtn}
                          {progress !== null ? ` ${progress}%` : ""}
                        </>
                      ) : (
                        <>
                          <Music className="h-4 w-4 text-slate-600" aria-hidden="true" />
                          {t.quickDownloadAudio}
                        </>
                      )}
                    </button>
                  )}

                  <a
                    href={videoInfo.webpage_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-10 items-center gap-1.5 px-2 text-xs font-semibold text-slate-600 hover:text-red-600 transition-colors whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.openOriginal}
                  </a>
                </div>
              </div>
            </div>

            {videoInfo.notice && (
              <div className="border-t border-amber-200 bg-amber-50 px-6 py-4">
                <div className="flex items-start gap-2.5 text-sm text-amber-950">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <p>{videoInfo.notice}</p>
                </div>
              </div>
            )}

            {/* Segmented Format Filter Bar */}
            {videoInfo.formats.length > 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 bg-slate-50/70 px-6 py-3">
                  <div
                    className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1"
                    role="tablist"
                    aria-label="Filter stream formats"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "all"}
                      onClick={() => setActiveTab("all")}
                      className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        activeTab === "all"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {t.allFormats} ({tabCounts.all})
                    </button>
                    {tabCounts.combined > 0 && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "combined"}
                        onClick={() => setActiveTab("combined")}
                        className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          activeTab === "combined"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {t.combined} ({tabCounts.combined})
                      </button>
                    )}
                    {tabCounts["video-mux"] > 0 && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "video-mux"}
                        onClick={() => setActiveTab("video-mux")}
                        className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          activeTab === "video-mux"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {t.hdMux} ({tabCounts["video-mux"]})
                      </button>
                    )}
                    {tabCounts.audio > 0 && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "audio"}
                        onClick={() => setActiveTab("audio")}
                        className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          activeTab === "audio"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {t.audioOnly} ({tabCounts.audio})
                      </button>
                    )}
                  </div>
                </div>

                {/* Format Table */}
                <div className="overflow-x-auto border-t border-slate-200">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="px-6 py-3">{t.colQuality}</th>
                        <th className="px-4 py-3">{t.colFormat}</th>
                        <th className="px-4 py-3">{t.colType}</th>
                        <th className="px-4 py-3 text-right">{t.colSize}</th>
                        <th className="px-6 py-3 text-right">{t.colAction}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredFormats.map((fmt) => {
                        const isPreparing = preparingId === fmt.id;
                        return (
                          <tr
                            key={fmt.id}
                            className="hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="px-6 py-3 font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                {fmt.category === "audio" ? (
                                  <Music className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                                ) : (
                                  <Film className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                                )}
                                <span>{fmt.qualityLabel}</span>
                                {fmt.fps && fmt.fps > 30 && (
                                  <span className="text-xs text-slate-500">
                                    {fmt.fps}fps
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-slate-700">
                              <div className="font-medium text-slate-900">{fmt.container}</div>
                              <div className="max-w-xs truncate font-mono text-xs text-slate-500">
                                {fmt.codecs}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                              {describeCategory(fmt.category)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {formatBytes(fmt.contentLengthBytes)}
                            </td>
                            <td className="px-6 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={isPreparing}
                                onClick={() => handleDownload(fmt)}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                {isPreparing ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                    {t.preparingBtn}
                                    {progress !== null ? ` ${progress}%` : ""}
                                  </>
                                ) : (
                                  <>
                                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                    {t.downloadBtn}
                                  </>
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}

        {/* Session Downloads Log */}
        <section id="downloads" className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              {t.downloadsHeading}
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => setHistory([])}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
              >
                {t.clearHistory}
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <div className="px-6 py-6 text-sm text-slate-500">
              {t.downloadsEmpty}
            </div>
          ) : (
            <ul className="divide-y divide-slate-200">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-slate-900">
                      {item.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">{item.qualityLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.ext}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{item.startedAt}</span>
                    </div>
                  </div>
                  <a
                    href={item.webpage_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Source
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4 text-xs text-slate-500">
          <span>StreamFetch Media Utility</span>
          <span>Powered by FFmpeg stream muxing</span>
        </div>
      </footer>
    </div>
  );
}
