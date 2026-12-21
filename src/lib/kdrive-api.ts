import { Capacitor } from "@capacitor/core";
import { FileTransfer } from "@capacitor/file-transfer";
import { Directory, Filesystem } from "@capacitor/filesystem";

export type MediaKind = "dir" | "video" | "image" | "pdf" | "file";

export interface KDriveAccountDrive {
  id: number;
  name: string;
  account_id?: number;
  size?: number;
  used_size?: number;
}

export interface KDriveCategory {
  id: number;
  name: string;
  color: string;
  is_predefined?: boolean;
  user_uses?: number;
}

export interface KDriveFileItem {
  id: number;
  name: string;
  type: "dir" | "file";
  size?: number;
  mime_type?: string;
  extension_type?: string;
  parent_id?: number | null;
  path?: string;
  is_favorite?: boolean;
  last_modified_at?: number;
  color?: string;
  categories?: Array<{ id?: number; category_id?: number; name?: string; color?: string }>;
  /** Populated locally when known (demo items or cached video metadata) */
  duration?: number;
  /** Local demo artwork or resolved thumbnail URL */
  demoThumb?: string;
  /** Local demo full media URL */
  demoMediaUrl?: string;
}

export interface ApiEnvelope<T> {
  result: "success" | "error" | "asynchronous";
  data?: T;
  cursor?: string | null;
  has_more?: boolean;
  error?: { code?: string; description?: string };
}

function getBaseUrl(): string {
  if (Capacitor.isNativePlatform()) {
    return "https://api.infomaniak.com";
  }
  if (import.meta.env.DEV) {
    return "/kdrive-api";
  }
  return "https://api.infomaniak.com";
}

const NATIVE_CACHE_ROOT = "kdrive-media";
const NATIVE_THUMB_DIR = `${NATIVE_CACHE_ROOT}/thumbnails`;
const NATIVE_MEDIA_DIR = `${NATIVE_CACHE_ROOT}/media`;

async function ensureNativeDirectory(path: string): Promise<void> {
  try {
    await Filesystem.stat({ directory: Directory.Cache, path });
  } catch {
    try {
      await Filesystem.mkdir({ directory: Directory.Cache, path, recursive: true });
    } catch (mkdirError) {
      try {
        await Filesystem.stat({ directory: Directory.Cache, path });
      } catch {
        throw mkdirError;
      }
    }
  }
}

async function getNativeCachedFileUrl(path: string): Promise<string | null> {
  try {
    await Filesystem.stat({ directory: Directory.Cache, path });
    const { uri } = await Filesystem.getUri({ directory: Directory.Cache, path });
    return Capacitor.convertFileSrc(uri);
  } catch {
    return null;
  }
}

async function downloadNativeFile(
  path: string,
  url: string,
  token: string
): Promise<string> {
  const parent = path.slice(0, path.lastIndexOf("/"));
  await ensureNativeDirectory(parent);
  const { uri } = await Filesystem.getUri({ directory: Directory.Cache, path });
  await FileTransfer.downloadFile({
    url,
    path: uri,
    headers: { Authorization: `Bearer ${token}` },
    connectTimeout: 30_000,
    readTimeout: 120_000,
  });
  return Capacitor.convertFileSrc(uri);
}

function mediaExtension(fileName?: string): string {
  return /\.([a-z0-9]{1,10})$/i.exec(fileName ?? "")?.[1]?.toLowerCase() ?? "bin";
}

export async function clearNativeMediaCache(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Filesystem.stat({ directory: Directory.Cache, path: NATIVE_CACHE_ROOT });
  } catch {
    return;
  }
  await Filesystem.rmdir({
    directory: Directory.Cache,
    path: NATIVE_CACHE_ROOT,
    recursive: true,
  });
}

async function apiGet<T>(path: string, token: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${getBaseUrl()}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal,
  });

  const payload = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !payload || payload.result === "error") {
    const msg = payload?.error?.description || payload?.error?.code || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return payload.data as T;
}

async function apiMutate(
  method: "POST" | "DELETE",
  path: string,
  token: string
): Promise<void> {
  const res = await fetch(`${getBaseUrl()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as ApiEnvelope<unknown> | null;
    throw new Error(payload?.error?.description || `HTTP ${res.status}`);
  }
}

export async function listAccessibleDrives(
  token: string,
  accountId: string
): Promise<KDriveAccountDrive[]> {
  const params = new URLSearchParams({ account_id: accountId.trim(), per_page: "50" });
  return apiGet<KDriveAccountDrive[]>(`/2/drive?${params.toString()}`, token);
}

export async function listDriveCategories(
  token: string,
  driveId: string,
  signal?: AbortSignal
): Promise<KDriveCategory[]> {
  return apiGet<KDriveCategory[]>(`/2/drive/${driveId}/categories`, token, signal);
}

export async function listDirectoryFiles(
  token: string,
  driveId: string,
  directoryId = 1,
  signal?: AbortSignal
): Promise<KDriveFileItem[]> {
  const params = new URLSearchParams({
    with: "categories",
    limit: "100",
    order_by: "type",
  });
  return apiGet<KDriveFileItem[]>(
    `/3/drive/${driveId}/files/${directoryId}/files?${params.toString()}`,
    token,
    signal
  );
}

export async function listRecentFiles(
  token: string,
  driveId: string,
  signal?: AbortSignal
): Promise<KDriveFileItem[]> {
  const params = new URLSearchParams({ with: "categories", limit: "100" });
  return apiGet<KDriveFileItem[]>(
    `/3/drive/${driveId}/files/recents?${params.toString()}`,
    token,
    signal
  );
}

export async function listFavoriteFiles(
  token: string,
  driveId: string,
  signal?: AbortSignal
): Promise<KDriveFileItem[]> {
  const params = new URLSearchParams({ with: "categories", limit: "100" });
  return apiGet<KDriveFileItem[]>(
    `/3/drive/${driveId}/files/favorites?${params.toString()}`,
    token,
    signal
  );
}

export async function listCategoryFiles(
  token: string,
  driveId: string,
  categoryId: number,
  signal?: AbortSignal
): Promise<KDriveFileItem[]> {
  const params = new URLSearchParams({ with: "categories", limit: "100" });
  return apiGet<KDriveFileItem[]>(
    `/3/drive/${driveId}/categories/${categoryId}/files?${params.toString()}`,
    token,
    signal
  );
}

export async function searchDriveFiles(
  token: string,
  driveId: string,
  query: string,
  signal?: AbortSignal
): Promise<KDriveFileItem[]> {
  const params = new URLSearchParams({
    query: query.trim(),
    with: "categories",
    limit: "80",
  });
  return apiGet<KDriveFileItem[]>(
    `/3/drive/${driveId}/files/search?${params.toString()}`,
    token,
    signal
  );
}

export async function setFileFavorite(
  token: string,
  driveId: string,
  fileId: number,
  favorite: boolean
): Promise<void> {
  await apiMutate(
    favorite ? "POST" : "DELETE",
    `/2/drive/${driveId}/files/${fileId}/favorite`,
    token
  );
}

// In-memory LRU cache for authenticated Blob thumbnails
const thumbCache = new Map<string, string>();
const MAX_THUMB_CACHE = 240;

export function clearThumbnailCache(): number {
  const count = thumbCache.size;
  for (const url of thumbCache.values()) {
    URL.revokeObjectURL(url);
  }
  thumbCache.clear();
  return count;
}

export function getThumbnailCacheCount(): number {
  return thumbCache.size;
}

function rememberThumbnail(key: string, url: string): string {
  if (thumbCache.size >= MAX_THUMB_CACHE) {
    const oldestKey = thumbCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = thumbCache.get(oldestKey);
      if (oldUrl?.startsWith("blob:")) URL.revokeObjectURL(oldUrl);
      thumbCache.delete(oldestKey);
    }
  }
  thumbCache.set(key, url);
  return url;
}

export async function fetchThumbnailUrl(
  token: string,
  driveId: string,
  fileId: number,
  signal?: AbortSignal
): Promise<string | null> {
  const key = `${driveId}:${fileId}`;
  const cached = thumbCache.get(key);
  if (cached) return cached;

  const endpoint = `${getBaseUrl()}/2/drive/${driveId}/files/${fileId}/thumbnail?width=480&height=480`;

  if (Capacitor.isNativePlatform()) {
    const path = `${NATIVE_THUMB_DIR}/${driveId}-${fileId}.jpg`;
    try {
      const url =
        (await getNativeCachedFileUrl(path)) ??
        (await downloadNativeFile(path, endpoint, token));
      if (signal?.aborted) return null;
      return rememberThumbnail(key, url);
    } catch {
      return null;
    }
  }

  try {
    const res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    return rememberThumbnail(key, URL.createObjectURL(blob));
  } catch {
    return null;
  }
}

export async function fetchMediaUrl(
  token: string,
  driveId: string,
  fileId: number,
  fileName?: string,
  signal?: AbortSignal
): Promise<string> {
  const endpoint = `${getBaseUrl()}/2/drive/${driveId}/files/${fileId}/download`;

  if (Capacitor.isNativePlatform()) {
    const path = `${NATIVE_MEDIA_DIR}/${driveId}-${fileId}-${Date.now()}.${mediaExtension(fileName)}`;
    return downloadNativeFile(path, endpoint, token);
  }

  const res = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function classifyMediaKind(item: KDriveFileItem): MediaKind {
  if (item.type === "dir") return "dir";
  const extType = (item.extension_type || "").toLowerCase();
  const mime = (item.mime_type || "").toLowerCase();
  const lower = item.name.toLowerCase();

  if (
    extType === "video" ||
    mime.startsWith("video/") ||
    /\.(mp4|mov|m4v|m3u8|webm|mkv)$/.test(lower)
  ) {
    return "video";
  }
  if (
    extType === "image" ||
    mime.startsWith("image/") ||
    /\.(jpg|jpeg|png|webp|heic|heif|gif|avif)$/.test(lower)
  ) {
    return "image";
  }
  if (extType === "pdf" || mime === "application/pdf" || lower.endsWith(".pdf")) {
    return "pdf";
  }
  return "file";
}

/** Strips file extensions so no file format clutter is displayed in titles. */
export function cleanTitle(name: string, isDir: boolean): string {
  if (isDir) return name;
  const idx = name.lastIndexOf(".");
  if (idx <= 0 || idx < name.length - 6) return name;
  return name.slice(0, idx);
}

export function formatFileSize(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return "";
  if (bytes === 0) return "0 o";
  const units = ["o", "Ko", "Mo", "Go", "To"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  const formatted = val >= 10 || i <= 1 ? Math.round(val).toString() : val.toFixed(1).replace(".", ",");
  return `${formatted} ${units[i]}`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
