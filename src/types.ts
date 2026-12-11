export type FormatCategory = "combined" | "video-mux" | "audio" | "direct";
export type DownloadEngine = "ytdlp" | "ytdl" | "direct";

export interface FormatOption {
  id: string;
  engine: DownloadEngine;
  formatId?: string;
  itag?: number;
  audioItag?: number;
  qualityLabel: string;
  container: string;
  codecs: string;
  category: FormatCategory;
  fps?: number;
  audioBitrate?: number;
  contentLengthBytes: number | null;
  needsMuxing: boolean;
  needsTranscode?: boolean;
  targetExt: string;
}

export interface VideoInfoResponse {
  sourceType: "youtube" | "media" | "direct";
  extractor?: string;
  videoId?: string;
  title: string;
  author: string | null;
  thumbnail: string | null;
  duration: number | null;
  webpage_url: string;
  notice?: string;
  formats: FormatOption[];
}

export interface DownloadHistoryItem {
  id: string;
  title: string;
  qualityLabel: string;
  ext: string;
  startedAt: string;
  webpage_url: string;
}
