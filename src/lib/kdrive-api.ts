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
  added_at?: number;
  created_at?: number;
  last_modified_at?: number;
  has_thumbnail?: boolean;
  supported_by?: string[];
  color?: string;
  categories?: Array<{ id?: number; category_id?: number; name?: string; color?: string }>;
  /** Populated locally when known (demo items or cached video metadata) */
  duration?: number;
  /** Local demo artwork or resolved thumbnail URL */
  demoThumb?: string;
  /** Local demo full media URL */
  demoMediaUrl?: string;
}

export interface KDrivePagedFiles {
  files: KDriveFileItem[];
  cursor: string | null;
  hasMore: boolean;
}

export interface KDriveListOptions {
  cursor?: string | null;
  limit?: number;
  orderBy?: "name" | "size" | "added_at" | "last_modified_at" | "type";
  orderDir?: "asc" | "desc";
  forceRefresh?: boolean;
  signal?: AbortSignal;
}

export interface ApiEnvelope<T> {
  result: "success" | "error" | "asynchronous";
  data?: T;
  task_uuid?: string;
  cursor?: string | null;
  has_more?: boolean;
  error?: { code?: string; description?: string };
}

interface ActivityFileEntry {
  added_at?: number;
  created_at?: number;
  file?: KDriveFileItem | null;
}

interface AsyncTask {
  uuid?: string;
  status: "executed" | "failed" | "running" | "spooled";
  response?: unknown;
  error?: { code?: string; description?: string };
}

export class KDriveApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "KDriveApiError";
    this.status = status;
    this.code = code;
  }
}

export class KDriveAuthError extends KDriveApiError {
  constructor(message = "Session kDrive invalide ou expirée (401).") {
    super(message, 401, "not_authorized");
    this.name = "KDriveAuthError";
  }
}

export function getBaseUrl(): string {
  if (Capacitor.isNativePlatform()) {
    return "https://api.infomaniak.com";
  }
  if (import.meta.env?.DEV) {
    return "/kdrive-api";
  }
  return "https://api.infomaniak.com";
}

// Verified Infomaniak kDrive v3 parameters (matching Orvian-PC).
const FILE_WITH_FIELDS = "categories,is_favorite,supported_by";
const FAVORITES_WITH_FIELDS = "categories,supported_by";
const MAX_API_PAGE_LIMIT = 1000;
const FALLBACK_PAGE_LIMIT = 200;
const MAX_RETRIES = 3;
const API_TIMEOUT_MS = 60_000;
const THUMBNAIL_TIMEOUT_MS = 10_000;
const ASYNC_INITIAL_DELAY_MS = 250;
const ASYNC_MAX_DELAY_MS = 2_000;
const ASYNC_MAX_ATTEMPTS = 80;
const VIEW_CACHE_TTL_MS = 45_000;
const MAX_VIEW_CACHE_ENTRIES = 80;
const MAX_THUMB_CACHE = 400;
const MAX_MISSING_THUMBS = 1024;
const NEGATIVE_THUMB_TTL_MS = 60_000;
const MAX_CONCURRENT_THUMBS = 6;
const DEFAULT_THUMB_SIZE = 400;
const DEFAULT_PREVIEW_SIZE = 1920;
const DEFAULT_PREVIEW_QUALITY = 85;
const NATIVE_MEDIA_TIMEOUT_MS = 300_000;
const NATIVE_PREVIEW_TIMEOUT_MS = 30_000;
const NATIVE_THUMB_TIMEOUT_MS = 15_000;

// Automatically drops from 1000 to 200 if a server rejects limit > 200 with 400/422.
let preferredPageLimit = MAX_API_PAGE_LIMIT;
let cacheGeneration = 0;
let thumbGeneration = 0;

interface CachedViewEntry extends KDrivePagedFiles {
  fetchedAt: number;
}

interface InflightThumbEntry {
  promise: Promise<string | null>;
  controller: AbortController;
  waiters: number;
}

const viewCache = new Map<string, CachedViewEntry>();
const thumbCache = new Map<string, string>();
const missingThumbCache = new Map<string, number>();
const inflightThumbs = new Map<string, InflightThumbEntry>();
const blobUrlRefs = new Map<string, number>();
const pendingRevokeBlobUrls = new Set<string>();
let nativeCacheReady: Promise<void> = Promise.resolve();

export function assertValidDriveId(driveId: string): string {
  const clean = driveId.trim();
  if (!/^\d+$/.test(clean)) {
    throw new Error("Identifiant de Drive invalide (chiffres uniquement).");
  }
  return clean;
}

const NATIVE_CACHE_ROOT = "kdrive-media";
const NATIVE_THUMB_DIR = `${NATIVE_CACHE_ROOT}/thumbnails`;
const NATIVE_MEDIA_DIR = `${NATIVE_CACHE_ROOT}/media`;

function abortError(): DOMException {
  return new DOMException("Requête annulée", "AbortError");
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function createTimeoutController(
  timeoutMs: number,
  outerSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      outerSignal?.removeEventListener("abort", onOuterAbort);
    },
  };
}

export function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  const secs = Number(trimmed);
  if (!Number.isFinite(secs) || secs < 0) return null;
  return Math.min(secs, 15) * 1000;
}

function retryBackoffMs(attempt: number): number {
  const baseMs = 300 * Math.pow(2, attempt);
  const jitterMs = (attempt * 73 + 41) % 150;
  return baseMs + jitterMs;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options?: { signal?: AbortSignal; timeoutMs?: number; retry?: boolean }
): Promise<Response> {
  const timeoutMs = options?.timeoutMs ?? API_TIMEOUT_MS;
  const maxRetries = options?.retry === false ? 0 : MAX_RETRIES;

  for (let attempt = 0; ; attempt += 1) {
    const outerSignal = options?.signal ?? init.signal ?? undefined;
    if (outerSignal?.aborted) throw abortError();
    const guard = createTimeoutController(timeoutMs, outerSignal);
    try {
      const res = await fetch(url, { ...init, signal: guard.signal });
      if (
        (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) &&
        attempt < maxRetries
      ) {
        const waitMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? retryBackoffMs(attempt);
        guard.cleanup();
        await delayWithSignal(waitMs, outerSignal);
        continue;
      }
      return res;
    } catch (error) {
      if (outerSignal?.aborted) {
        throw abortError();
      }
      const isTransient = guard.didTimeout() || error instanceof TypeError;
      if (isTransient && attempt < maxRetries) {
        guard.cleanup();
        await delayWithSignal(retryBackoffMs(attempt), outerSignal);
        continue;
      }
      throw error;
    } finally {
      guard.cleanup();
    }
  }
}

export function isApiEnvelope<T>(value: unknown): value is ApiEnvelope<T> {
  if (!value || typeof value !== "object" || !("result" in value)) return false;
  return ["success", "error", "asynchronous"].includes(String(value.result));
}

export function parseApiEnvelope<T>(text: string, status: number): ApiEnvelope<T> {
  if (!text.trim()) {
    return {
      result: status >= 200 && status < 300 ? "success" : "error",
      error: status >= 200 && status < 300 ? undefined : { code: `http_${status}`, description: `HTTP ${status}` },
    };
  }
  try {
    return JSON.parse(text) as ApiEnvelope<T>;
  } catch {
    if (status < 200 || status >= 300) {
      const snippet = text.trim().slice(0, 200);
      return {
        result: "error",
        error: { code: `http_${status}`, description: snippet || `HTTP ${status}` },
      };
    }
    throw new Error(`Réponse kDrive illisible (HTTP ${status}).`);
  }
}

function buildApiError(
  payload: ApiEnvelope<unknown>,
  status: number,
  mapError?: (code: string | undefined, description: string | undefined, status: number) => string | undefined
): Error {
  const dataMessage = (payload.data as { message?: string | null } | undefined)?.message ?? undefined;
  const code = payload.error?.code ?? dataMessage ?? `http_${status}`;
  const description = payload.error?.description;
  const mapped = mapError?.(code, description, status);
  return new KDriveApiError(mapped ?? description ?? code ?? `HTTP ${status}`, status, code);
}

export async function pollAsyncTask<T>(
  taskId: string,
  token: string,
  signal?: AbortSignal,
  mapError?: (code: string | undefined, description: string | undefined, status: number) => string | undefined
): Promise<T> {
  let delayMs = ASYNC_INITIAL_DELAY_MS;
  for (let attempt = 0; attempt < ASYNC_MAX_ATTEMPTS; attempt += 1) {
    const res = await fetchWithRetry(
      `${getBaseUrl()}/1/async/tasks/${encodeURIComponent(taskId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      },
      { signal }
    );
    if (res.status === 401) throw new KDriveAuthError();
    const payload = parseApiEnvelope<AsyncTask>(await res.text(), res.status);
    const task = await resolveApiEnvelope<AsyncTask>(payload, res.status, token, signal, mapError);
    if (!task.data || typeof task.data !== "object") {
      throw new Error("Réponse de tâche asynchrone invalide.");
    }
    if (task.data.status === "executed") {
      if (isApiEnvelope<T>(task.data.response)) {
        const inner = await resolveApiEnvelope<T>(task.data.response, 200, token, signal, mapError);
        return inner.data;
      }
      if (task.data.response === undefined) {
        throw new Error("La tâche kDrive est terminée sans réponse.");
      }
      return task.data.response as T;
    }
    if (task.data.status === "failed") {
      throw buildApiError({ result: "error", error: task.data.error }, 500, mapError);
    }
    await delayWithSignal(delayMs, signal);
    delayMs = Math.min(delayMs * 2, ASYNC_MAX_DELAY_MS);
  }
  throw new Error("Le traitement kDrive a expiré.");
}

export async function resolveApiEnvelope<T>(
  payload: ApiEnvelope<unknown>,
  status: number,
  token: string,
  signal?: AbortSignal,
  mapError?: (code: string | undefined, description: string | undefined, status: number) => string | undefined,
  allowEmptyData = false
): Promise<{ data: T; cursor: string | null; hasMore: boolean }> {
  if (status === 401) {
    throw new KDriveAuthError();
  }
  if (!payload || typeof payload !== "object" || !("result" in payload)) {
    if (status < 200 || status >= 300) {
      throw new KDriveApiError(`HTTP ${status}`, status, `http_${status}`);
    }
    throw new Error(`Réponse kDrive invalide (HTTP ${status}).`);
  }
  if (status < 200 || status >= 300 || payload.result === "error") {
    throw buildApiError(payload, status, mapError);
  }
  if (payload.result === "asynchronous") {
    // Infomaniak v2/v3 returns data.uuid; keep task_uuid fallback for compatibility.
    const dataObj =
      payload.data && typeof payload.data === "object"
        ? (payload.data as { uuid?: string; task_uuid?: string })
        : undefined;
    const taskId = dataObj?.uuid ?? payload.task_uuid ?? dataObj?.task_uuid;
    if (!taskId) {
      throw new Error("kDrive n’a pas fourni l’identifiant de la tâche asynchrone.");
    }
    const resolved = await pollAsyncTask<T>(taskId, token, signal, mapError);
    return { data: resolved, cursor: null, hasMore: false };
  }
  if (payload.data === undefined) {
    if (allowEmptyData) {
      return { data: undefined as T, cursor: null, hasMore: false };
    }
    throw new Error("Réponse kDrive vide.");
  }
  return {
    data: payload.data as T,
    cursor: payload.cursor ?? null,
    hasMore: Boolean(payload.has_more),
  };
}

function normalizeItems(items: KDriveFileItem[]): KDriveFileItem[] {
  for (const item of items) {
    if (!item.has_thumbnail && item.supported_by?.includes("thumbnail")) {
      item.has_thumbnail = true;
    }
  }
  return items;
}

function isLimitRejection(error: unknown): boolean {
  return error instanceof KDriveApiError && (error.status === 400 || error.status === 422);
}

export function invalidateDriveCache(): void {
  cacheGeneration += 1;
  viewCache.clear();
}

export function clearMissingThumbnailCache(): void {
  missingThumbCache.clear();
}

function getCachedView(key: string): KDrivePagedFiles | null {
  const entry = viewCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt >= VIEW_CACHE_TTL_MS) {
    viewCache.delete(key);
    return null;
  }
  viewCache.delete(key);
  viewCache.set(key, entry);
  return { files: entry.files, cursor: entry.cursor, hasMore: entry.hasMore };
}

function setCachedView(key: string, page: KDrivePagedFiles, startGen: number): void {
  if (startGen !== cacheGeneration) return;
  viewCache.delete(key);
  if (viewCache.size >= MAX_VIEW_CACHE_ENTRIES) {
    const oldestKey = viewCache.keys().next().value;
    if (oldestKey !== undefined) viewCache.delete(oldestKey);
  }
  viewCache.set(key, { ...page, fetchedAt: Date.now() });
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function appendSortParams(
  params: URLSearchParams,
  orderBy?: KDriveListOptions["orderBy"],
  orderDir?: KDriveListOptions["orderDir"]
): void {
  if (!orderBy) return;
  params.append("order_by[]", orderBy);
  params.append(`order_for[${orderBy}]`, orderDir ?? "asc");
}

async function apiGetEnvelope<T>(
  path: string,
  token: string,
  signal?: AbortSignal
): Promise<{ data: T; cursor: string | null; hasMore: boolean }> {
  const res = await fetchWithRetry(
    `${getBaseUrl()}${path}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    },
    { signal }
  );
  if (res.status === 401) throw new KDriveAuthError();
  const payload = parseApiEnvelope<T>(await res.text(), res.status);
  return resolveApiEnvelope<T>(payload, res.status, token, signal);
}

async function apiMutate(
  method: "POST" | "DELETE",
  path: string,
  token: string,
  retry = true
): Promise<void> {
  const res = await fetchWithRetry(
    `${getBaseUrl()}${path}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    },
    { retry }
  );
  if (res.status === 401) throw new KDriveAuthError();
  const payload = parseApiEnvelope<unknown>(await res.text(), res.status);
  await resolveApiEnvelope<unknown>(payload, res.status, token, undefined, undefined, true);
}

async function fetchPagedList(
  token: string,
  endpointPath: string,
  options: {
    withFields: string;
    cacheKeyPrefix?: string;
    cursor?: string | null;
    limit?: number;
    orderBy?: KDriveListOptions["orderBy"];
    orderDir?: KDriveListOptions["orderDir"];
    forceRefresh?: boolean;
    markFavorites?: boolean;
    rememberLimitFallback?: boolean;
    signal?: AbortSignal;
  }
): Promise<KDrivePagedFiles> {
  const requestedLimit = options.limit ?? preferredPageLimit;
  const cacheKey = options.cacheKeyPrefix
    ? `${options.cacheKeyPrefix}:l=${requestedLimit}:ob=${options.orderBy ?? ""}:od=${options.orderDir ?? ""}`
    : undefined;
  const useCache = Boolean(cacheKey) && !options.cursor && !options.forceRefresh;
  if (useCache && cacheKey) {
    const cached = getCachedView(cacheKey);
    if (cached) return cached;
  }

  const startGen = cacheGeneration;
  let activeLimit = clamp(requestedLimit, 5, MAX_API_PAGE_LIMIT);
  if (options.limit === undefined) {
    activeLimit = Math.min(activeLimit, preferredPageLimit);
  }

  for (;;) {
    const params = new URLSearchParams({
      with: options.withFields,
      limit: String(activeLimit),
    });
    appendSortParams(params, options.orderBy, options.orderDir);
    if (options.cursor) params.set("cursor", options.cursor);

    try {
      const env = await apiGetEnvelope<KDriveFileItem[]>(
        `${endpointPath}?${params.toString()}`,
        token,
        options.signal
      );
      const files = normalizeItems(env.data ?? []);
      if (options.markFavorites) {
        for (const item of files) {
          item.is_favorite = true;
        }
      }
      const page: KDrivePagedFiles = {
        files,
        cursor: env.cursor,
        hasMore: env.hasMore,
      };
      if (cacheKey && !options.cursor) {
        setCachedView(cacheKey, page, startGen);
      }
      return page;
    } catch (error) {
      if (isLimitRejection(error) && activeLimit > FALLBACK_PAGE_LIMIT) {
        if (options.rememberLimitFallback !== false) {
          preferredPageLimit = FALLBACK_PAGE_LIMIT;
        }
        activeLimit = FALLBACK_PAGE_LIMIT;
        continue;
      }
      throw error;
    }
  }
}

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
  await nativeCacheReady;
  try {
    const stat = await Filesystem.stat({ directory: Directory.Cache, path });
    if (!stat.size || stat.size <= 0) return null;
    const { uri } = await Filesystem.getUri({ directory: Directory.Cache, path });
    return Capacitor.convertFileSrc(uri);
  } catch {
    return null;
  }
}

async function downloadNativeFile(
  path: string,
  url: string,
  token: string,
  timeoutMs = NATIVE_MEDIA_TIMEOUT_MS
): Promise<string> {
  await nativeCacheReady;
  const parent = path.slice(0, path.lastIndexOf("/"));
  await ensureNativeDirectory(parent);
  const { uri } = await Filesystem.getUri({ directory: Directory.Cache, path });
  // Note: @capacitor/file-transfer on iOS uses connectTimeout as the total request timeout.
  await FileTransfer.downloadFile({
    url,
    path: uri,
    headers: { Authorization: `Bearer ${token}` },
    connectTimeout: timeoutMs,
    readTimeout: timeoutMs,
  });
  return Capacitor.convertFileSrc(uri);
}

function mediaExtension(fileName?: string): string {
  return /\.([a-z0-9]{1,10})$/i.exec(fileName ?? "")?.[1]?.toLowerCase() ?? "bin";
}

export function clearNativeMediaCache(): Promise<void> {
  const run = async () => {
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
  };
  nativeCacheReady = nativeCacheReady.then(run, run);
  return nativeCacheReady;
}

export async function listAccessibleDrives(
  token: string,
  accountId: string
): Promise<KDriveAccountDrive[]> {
  const params = new URLSearchParams({ account_id: accountId.trim(), per_page: "50" });
  const env = await apiGetEnvelope<KDriveAccountDrive[]>(`/2/drive?${params.toString()}`, token);
  return env.data;
}

export async function listDriveCategories(
  token: string,
  driveId: string,
  signal?: AbortSignal
): Promise<KDriveCategory[]> {
  const safeDriveId = assertValidDriveId(driveId);
  const env = await apiGetEnvelope<KDriveCategory[]>(`/2/drive/${safeDriveId}/categories`, token, signal);
  return env.data;
}

export async function listDirectoryFiles(
  token: string,
  driveId: string,
  directoryId = 1,
  options: KDriveListOptions = {}
): Promise<KDrivePagedFiles> {
  const safeDriveId = assertValidDriveId(driveId);
  const orderBy = options.orderBy ?? "type";
  const orderDir = options.orderDir ?? "asc";
  return fetchPagedList(token, `/3/drive/${safeDriveId}/files/${directoryId}/files`, {
    withFields: FILE_WITH_FIELDS,
    cacheKeyPrefix: `${safeDriveId}:drive:${directoryId}`,
    cursor: options.cursor,
    limit: options.limit,
    orderBy,
    orderDir,
    forceRefresh: options.forceRefresh,
    signal: options.signal,
  });
}

export async function listRecentFiles(
  token: string,
  driveId: string,
  options: KDriveListOptions = {}
): Promise<KDrivePagedFiles> {
  const safeDriveId = assertValidDriveId(driveId);
  const capped = clamp(options.limit ?? 100, 5, FALLBACK_PAGE_LIMIT);
  const cacheKey = `${safeDriveId}:recents:${capped}`;
  const useCache = !options.cursor && !options.forceRefresh;
  if (useCache) {
    const cached = getCachedView(cacheKey);
    if (cached) return cached;
  }

  const startGen = cacheGeneration;
  const isFallbackCursor = Boolean(options.cursor?.startsWith("lm:"));
  let attempts = 0;
  let failures = 0;
  let lastError: unknown = null;

  if (!isFallbackCursor) {
    // Primary source (matching Orvian-PC): v3 file activities filtered on file_create.
    attempts += 1;
    try {
      const seen = new Set<number>();
      const out: KDriveFileItem[] = [];
      let cur: string | null = options.cursor ?? null;
      let hasMore = false;

      for (let page = 0; page < 3; page += 1) {
        const probe = Math.min(100, Math.max(50, capped * 2));
        const params = new URLSearchParams({
          limit: String(probe),
          depth: "unlimited",
          order_by: "created_at",
          order: "desc",
          with: "file,file.categories",
        });
        params.append("actions[]", "file_create");
        if (cur) params.set("cursor", cur);

        const env = await apiGetEnvelope<ActivityFileEntry[]>(
          `/3/drive/${safeDriveId}/files/activities?${params.toString()}`,
          token,
          options.signal
        );
        cur = env.cursor;
        hasMore = env.hasMore;

        for (const entry of env.data ?? []) {
          const file = entry.file;
          if (!file || file.type === "dir" || !file.name) continue;
          if (seen.has(file.id)) continue;
          seen.add(file.id);
          if (file.created_at === undefined && entry.created_at !== undefined) {
            file.created_at = entry.created_at;
          }
          out.push(file);
        }

        if (out.length >= capped || !hasMore || !cur) break;
      }

      if (out.length > 0 || Boolean(options.cursor)) {
        const result: KDrivePagedFiles = {
          files: normalizeItems(out),
          cursor: cur,
          hasMore,
        };
        if (!options.cursor) setCachedView(cacheKey, result, startGen);
        return result;
      }
    } catch (error) {
      if (isAbortError(error) || error instanceof KDriveAuthError) throw error;
      failures += 1;
      lastError = error;
    }
  }

  // Fallback (matching Orvian-PC): paginated files/last_modified with lightweight with=categories.
  attempts += 1;
  try {
    const lmCursor = options.cursor?.startsWith("lm:") ? options.cursor.slice(3) : options.cursor;
    const params = new URLSearchParams({
      limit: String(capped),
      with: "categories",
    });
    if (lmCursor) params.set("cursor", lmCursor);

    const env = await apiGetEnvelope<KDriveFileItem[]>(
      `/3/drive/${safeDriveId}/files/last_modified?${params.toString()}`,
      token,
      options.signal
    );
    const files = normalizeItems((env.data ?? []).filter((f) => f.type !== "dir" && Boolean(f.name)));
    const result: KDrivePagedFiles = {
      files,
      cursor: env.cursor ? `lm:${env.cursor}` : null,
      hasMore: env.hasMore,
    };
    if (!options.cursor) setCachedView(cacheKey, result, startGen);
    return result;
  } catch (error) {
    if (isAbortError(error) || error instanceof KDriveAuthError) throw error;
    failures += 1;
    if (failures === attempts) {
      throw lastError ?? error;
    }
    return { files: [], cursor: null, hasMore: false };
  }
}

export async function listFavoriteFiles(
  token: string,
  driveId: string,
  options: KDriveListOptions = {}
): Promise<KDrivePagedFiles> {
  const safeDriveId = assertValidDriveId(driveId);
  return fetchPagedList(token, `/3/drive/${safeDriveId}/files/favorites`, {
    withFields: FAVORITES_WITH_FIELDS,
    cacheKeyPrefix: `${safeDriveId}:favorites`,
    cursor: options.cursor,
    limit: options.limit,
    orderBy: options.orderBy,
    orderDir: options.orderDir,
    forceRefresh: options.forceRefresh,
    markFavorites: true,
    rememberLimitFallback: false,
    signal: options.signal,
  });
}

export async function listCategoryFiles(
  token: string,
  driveId: string,
  categoryId: number,
  options: KDriveListOptions = {}
): Promise<KDrivePagedFiles> {
  const safeDriveId = assertValidDriveId(driveId);
  return fetchPagedList(token, `/3/drive/${safeDriveId}/categories/${categoryId}/files`, {
    withFields: FILE_WITH_FIELDS,
    cacheKeyPrefix: `${safeDriveId}:category:${categoryId}`,
    cursor: options.cursor,
    limit: options.limit,
    orderBy: options.orderBy,
    orderDir: options.orderDir,
    forceRefresh: options.forceRefresh,
    rememberLimitFallback: false,
    signal: options.signal,
  });
}

export async function searchDriveFiles(
  token: string,
  driveId: string,
  query: string,
  options: KDriveListOptions = {}
): Promise<KDrivePagedFiles> {
  const safeDriveId = assertValidDriveId(driveId);
  const trimmed = query.trim();
  const requestedLimit = options.limit ?? preferredPageLimit;
  const cacheKey = `${safeDriveId}:search:${trimmed}:l=${requestedLimit}:ob=${options.orderBy ?? ""}:od=${options.orderDir ?? ""}`;
  const useCache = !options.cursor && !options.forceRefresh;
  if (useCache) {
    const cached = getCachedView(cacheKey);
    if (cached) return cached;
  }

  const startGen = cacheGeneration;
  let activeLimit = clamp(requestedLimit, 5, MAX_API_PAGE_LIMIT);
  if (options.limit === undefined) {
    activeLimit = Math.min(activeLimit, preferredPageLimit);
  }

  for (;;) {
    const params = new URLSearchParams({
      with: FILE_WITH_FIELDS,
      limit: String(activeLimit),
    });
    if (trimmed) params.set("query", trimmed);
    appendSortParams(params, options.orderBy, options.orderDir);
    if (options.cursor) params.set("cursor", options.cursor);

    try {
      const env = await apiGetEnvelope<KDriveFileItem[]>(
        `/3/drive/${safeDriveId}/files/search?${params.toString()}`,
        token,
        options.signal
      );
      const page: KDrivePagedFiles = {
        files: normalizeItems(env.data ?? []),
        cursor: env.cursor,
        hasMore: env.hasMore,
      };
      if (!options.cursor) setCachedView(cacheKey, page, startGen);
      return page;
    } catch (error) {
      if (isLimitRejection(error) && activeLimit > FALLBACK_PAGE_LIMIT) {
        preferredPageLimit = FALLBACK_PAGE_LIMIT;
        activeLimit = FALLBACK_PAGE_LIMIT;
        continue;
      }
      throw error;
    }
  }
}

export async function setFileFavorite(
  token: string,
  driveId: string,
  fileId: number,
  favorite: boolean
): Promise<void> {
  const safeDriveId = assertValidDriveId(driveId);
  await apiMutate(
    favorite ? "POST" : "DELETE",
    `/2/drive/${safeDriveId}/files/${fileId}/favorite`,
    token,
    true
  );
  invalidateDriveCache();
}

// Thumbnail concurrency semaphore (matching Orvian-PC's priority lane of 6).
let activeThumbRequests = 0;
const thumbWaitQueue: Array<() => void> = [];

async function withThumbSlot<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return null;
  if (activeThumbRequests >= MAX_CONCURRENT_THUMBS) {
    const acquired = await new Promise<boolean>((resolve) => {
      const wake = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(true);
      };
      const onAbort = () => {
        const idx = thumbWaitQueue.indexOf(wake);
        if (idx >= 0) thumbWaitQueue.splice(idx, 1);
        resolve(false);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      thumbWaitQueue.push(wake);
    });
    if (!acquired || signal?.aborted) return null;
  }
  activeThumbRequests += 1;
  try {
    return await fn();
  } finally {
    activeThumbRequests -= 1;
    const next = thumbWaitQueue.shift();
    if (next) next();
  }
}

function isThumbMissing(key: string): boolean {
  const ts = missingThumbCache.get(key);
  if (ts === undefined) return false;
  if (Date.now() - ts < NEGATIVE_THUMB_TTL_MS) return true;
  missingThumbCache.delete(key);
  return false;
}

function markThumbMissing(key: string): void {
  missingThumbCache.delete(key);
  if (missingThumbCache.size >= MAX_MISSING_THUMBS) {
    const oldestKey = missingThumbCache.keys().next().value;
    if (oldestKey !== undefined) missingThumbCache.delete(oldestKey);
  }
  missingThumbCache.set(key, Date.now());
}

function scheduleBlobRevoke(url: string): void {
  if (!url.startsWith("blob:")) return;
  if ((blobUrlRefs.get(url) ?? 0) > 0) {
    pendingRevokeBlobUrls.add(url);
    return;
  }
  pendingRevokeBlobUrls.delete(url);
  URL.revokeObjectURL(url);
}

export function retainThumbnailUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith("blob:")) return;
  blobUrlRefs.set(url, (blobUrlRefs.get(url) ?? 0) + 1);
}

export function releaseThumbnailUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith("blob:")) return;
  const next = (blobUrlRefs.get(url) ?? 0) - 1;
  if (next > 0) {
    blobUrlRefs.set(url, next);
    return;
  }
  blobUrlRefs.delete(url);
  if (pendingRevokeBlobUrls.has(url)) {
    pendingRevokeBlobUrls.delete(url);
    URL.revokeObjectURL(url);
  }
}

export function clearThumbnailCache(): number {
  thumbGeneration += 1;
  const count = thumbCache.size;
  for (const url of thumbCache.values()) {
    scheduleBlobRevoke(url);
  }
  thumbCache.clear();
  missingThumbCache.clear();
  return count;
}

export function getThumbnailCacheCount(): number {
  return thumbCache.size;
}

function getCachedThumbnail(key: string): string | null {
  const cached = thumbCache.get(key);
  if (!cached) return null;
  // Touch entry for true LRU eviction order.
  thumbCache.delete(key);
  thumbCache.set(key, cached);
  return cached;
}

function rememberThumbnail(key: string, url: string, startGen: number): string {
  if (startGen !== thumbGeneration) {
    scheduleBlobRevoke(url);
    return url;
  }
  const existing = thumbCache.get(key);
  if (existing) {
    if (existing !== url) scheduleBlobRevoke(existing);
    thumbCache.delete(key);
  } else if (thumbCache.size >= MAX_THUMB_CACHE) {
    const oldestKey = thumbCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = thumbCache.get(oldestKey);
      if (oldUrl) scheduleBlobRevoke(oldUrl);
      thumbCache.delete(oldestKey);
    }
  }
  thumbCache.set(key, url);
  missingThumbCache.delete(key);
  return url;
}

function shouldNegativeCacheNativeThumbError(error: unknown): boolean {
  const raw = error as { httpStatus?: number; status?: number; message?: string } | null;
  const httpStatus = raw?.httpStatus ?? raw?.status;
  if (httpStatus === 404 || httpStatus === 415 || httpStatus === 422) return true;
  const msg = raw?.message ?? "";
  return /\b(404|415|422)\b/.test(msg);
}

export function shouldFetchThumbnail(item: KDriveFileItem): boolean {
  if (item.type === "dir") return false;
  // Only skip when the API explicitly returned supported_by without "thumbnail".
  if (!item.has_thumbnail && Array.isArray(item.supported_by)) {
    return false;
  }
  return true;
}

export async function fetchThumbnailUrl(
  token: string,
  driveId: string,
  fileId: number,
  signal?: AbortSignal,
  size = DEFAULT_THUMB_SIZE
): Promise<string | null> {
  if (signal?.aborted) return null;
  const safeDriveId = assertValidDriveId(driveId);
  const dim = clamp(size, 10, 400);
  const key = `${safeDriveId}:${fileId}:${dim}`;
  const cached = getCachedThumbnail(key);
  if (cached) return cached;
  if (isThumbMissing(key)) return null;

  if (Capacitor.isNativePlatform()) {
    const path = `${NATIVE_THUMB_DIR}/${safeDriveId}-${fileId}-${dim}.jpg`;
    const localUrl = await getNativeCachedFileUrl(path);
    if (localUrl) {
      if (signal?.aborted) return null;
      return rememberThumbnail(key, localUrl, thumbGeneration);
    }
  }

  let entry = inflightThumbs.get(key);
  if (!entry) {
    const startGen = thumbGeneration;
    const controller = new AbortController();
    const endpoint = `${getBaseUrl()}/2/drive/${safeDriveId}/files/${fileId}/thumbnail?width=${dim}&height=${dim}`;

    const promise = withThumbSlot(async (): Promise<string | null> => {
      if (controller.signal.aborted || startGen !== thumbGeneration) return null;
      if (Capacitor.isNativePlatform()) {
        const path = `${NATIVE_THUMB_DIR}/${safeDriveId}-${fileId}-${dim}.jpg`;
        try {
          const url = await downloadNativeFile(path, endpoint, token, NATIVE_THUMB_TIMEOUT_MS);
          return rememberThumbnail(key, url, startGen);
        } catch (error) {
          if (startGen === thumbGeneration && shouldNegativeCacheNativeThumbError(error)) {
            markThumbMissing(key);
          }
          return null;
        }
      }

      try {
        const res = await fetchWithRetry(
          endpoint,
          { headers: { Authorization: `Bearer ${token}` } },
          { signal: controller.signal, timeoutMs: THUMBNAIL_TIMEOUT_MS, retry: false }
        );
        if (res.status === 401) throw new KDriveAuthError();
        if (!res.ok) {
          if (startGen === thumbGeneration) markThumbMissing(key);
          return null;
        }
        const blob = await res.blob();
        if (!blob.size) {
          if (startGen === thumbGeneration) markThumbMissing(key);
          return null;
        }
        if (startGen !== thumbGeneration) return null;
        return rememberThumbnail(key, URL.createObjectURL(blob), startGen);
      } catch (error) {
        if (controller.signal.aborted || error instanceof KDriveAuthError) return null;
        if (startGen === thumbGeneration) markThumbMissing(key);
        return null;
      }
    }, controller.signal).finally(() => {
      if (inflightThumbs.get(key) === entry) {
        inflightThumbs.delete(key);
      }
    });

    entry = { promise, controller, waiters: 0 };
    inflightThumbs.set(key, entry);
  }

  const activeEntry = entry;
  activeEntry.waiters += 1;

  if (!signal) {
    return activeEntry.promise.finally(() => {
      activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
    });
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
      resolve(value);
    };
    const onAbort = () => {
      activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
      if (activeEntry.waiters === 0) {
        activeEntry.controller.abort();
        if (inflightThumbs.get(key) === activeEntry) {
          inflightThumbs.delete(key);
        }
      }
      if (!settled) {
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(null);
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    activeEntry.promise.then(
      (value) => finish(signal.aborted ? null : value),
      () => finish(null)
    );
  });
}

/**
 * Loads a resized HD image preview via Infomaniak's `/preview` endpoint
 * (matching Orvian-PC), avoiding downloading multi-megabyte raw originals.
 */
export async function fetchPreviewUrl(
  token: string,
  driveId: string,
  fileId: number,
  options?: {
    width?: number;
    height?: number;
    quality?: number;
    lastModifiedAt?: number;
    signal?: AbortSignal;
  }
): Promise<string> {
  const safeDriveId = assertValidDriveId(driveId);
  const width = clamp(options?.width ?? DEFAULT_PREVIEW_SIZE, 10, 10_000);
  const height = clamp(options?.height ?? DEFAULT_PREVIEW_SIZE, 10, 10_000);
  const quality = clamp(options?.quality ?? DEFAULT_PREVIEW_QUALITY, 1, 100);
  const stamp = options?.lastModifiedAt ?? 0;
  const endpoint = `${getBaseUrl()}/2/drive/${safeDriveId}/files/${fileId}/preview?width=${width}&height=${height}&quality=${quality}`;

  if (Capacitor.isNativePlatform()) {
    const path = `${NATIVE_THUMB_DIR}/${safeDriveId}-${fileId}-${stamp}-preview-${width}x${height}q${quality}.jpg`;
    const cached = await getNativeCachedFileUrl(path);
    if (cached) return cached;
    return downloadNativeFile(path, endpoint, token, NATIVE_PREVIEW_TIMEOUT_MS);
  }

  const res = await fetchWithRetry(
    endpoint,
    { headers: { Authorization: `Bearer ${token}` } },
    { signal: options?.signal, timeoutMs: NATIVE_PREVIEW_TIMEOUT_MS, retry: false }
  );
  if (res.status === 401) throw new KDriveAuthError();
  if (!res.ok) {
    throw new KDriveApiError(`HTTP ${res.status}`, res.status, "preview_error");
  }
  const blob = await res.blob();
  if (!blob.size) {
    throw new Error("Aperçu vide");
  }
  return URL.createObjectURL(blob);
}

export async function fetchMediaUrl(
  token: string,
  driveId: string,
  fileId: number,
  fileName?: string,
  signal?: AbortSignal,
  lastModifiedAt?: number
): Promise<string> {
  const safeDriveId = assertValidDriveId(driveId);
  const endpoint = `${getBaseUrl()}/2/drive/${safeDriveId}/files/${fileId}/download`;

  if (Capacitor.isNativePlatform()) {
    const stamp = lastModifiedAt ?? 0;
    const path = `${NATIVE_MEDIA_DIR}/${safeDriveId}-${fileId}-${stamp}.${mediaExtension(fileName)}`;
    const cached = await getNativeCachedFileUrl(path);
    if (cached) return cached;
    return downloadNativeFile(path, endpoint, token, NATIVE_MEDIA_TIMEOUT_MS);
  }

  const res = await fetchWithRetry(
    endpoint,
    { headers: { Authorization: `Bearer ${token}` } },
    { signal, timeoutMs: API_TIMEOUT_MS, retry: false }
  );
  if (res.status === 401) throw new KDriveAuthError();
  if (!res.ok) {
    throw new KDriveApiError(`HTTP ${res.status}`, res.status, "download_error");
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
