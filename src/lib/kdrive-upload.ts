import { Capacitor } from "@capacitor/core";
import {
  KDriveApiError,
  KDriveAuthError,
  assertValidDriveId,
  delayWithSignal,
  fetchWithRetry,
  getBaseUrl,
  invalidateDriveCache,
  parseApiEnvelope,
  resolveApiEnvelope,
  type KDriveFileItem,
} from "./kdrive-api";

export type AddMediaAction = "files" | "gallery" | "text" | "folder";

type UploadSession = {
  token?: string | null;
  session_token?: string | null;
  upload_session_token?: string | null;
  upload_url?: string;
  result?: boolean;
  message?: string | null;
};

type ClosingSession = {
  file?: KDriveFileItem;
  result?: boolean;
  message?: string | null;
};

type ChunkResponse = {
  status?: string;
};

export type UploadFileOptions = {
  token: string;
  driveId: string;
  directoryId: number;
  file: File;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
};

// Verified thresholds & concurrency settings (matching Orvian-PC).
export const DIRECT_UPLOAD_MAX = 95 * 1024 * 1024;
const MAX_FILE_SIZE = 1_099_511_627_776;
const CHUNK_TARGET_SIZE = 8 * 1024 * 1024;
const MAX_CHUNK_SIZE = 1_000_000_000;
const MAX_CHUNKS = 10_000;
const MAX_CONCURRENT_CHUNKS = 4;
const CHUNK_MAX_ATTEMPTS = 3;
const API_BASE_ORIGIN = "https://api.infomaniak.com";

const ERROR_LABELS: Record<string, string> = {
  access_denied: "Accès refusé par kDrive.",
  conflict_error: "Conflit détecté pendant l’envoi.",
  file_already_exists_error: "Un fichier porte déjà ce nom.",
  forbidden_error: "Droits insuffisants pour ce dossier.",
  invalid_file_name_error: "Nom de fichier invalide.",
  invalid_path_error: "Chemin de dossier invalide.",
  not_a_directory_error: "La destination n’est pas un dossier.",
  drive_is_in_maintenance_error: "kDrive est en maintenance.",
  invalid_upload_token_error: "Session d’envoi invalide ou expirée.",
  limit_exceeded_error: "Limite de taille atteinte.",
  lock_error: "Le fichier ou le dossier est verrouillé.",
  quota_exceeded_error: "Le quota de stockage kDrive est atteint.",
  upload_destination_not_found_error: "Dossier de destination introuvable.",
  upload_destination_not_writable_error: "Le dossier de destination n’est pas accessible en écriture.",
  upload_error: "L’envoi a échoué. Réessaie.",
  upload_failed_error: "Le contenu reçu est invalide. Recommence l’envoi.",
  upload_not_terminated_error: "L’envoi est incomplet.",
};

function mapUploadError(code: string | undefined, description: string | undefined, status: number): string {
  return (code ? ERROR_LABELS[code] : undefined) ?? description ?? `Erreur kDrive (HTTP ${status}).`;
}

function abortError(): DOMException {
  return new DOMException("Import annulé", "AbortError");
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function fileLastModifiedSecs(file: File): number {
  const ms = Number.isFinite(file.lastModified) && file.lastModified > 0 ? file.lastModified : Date.now();
  return Math.floor(ms / 1000);
}

function isTransientUploadError(error: unknown): boolean {
  if (error instanceof KDriveAuthError || isAbortError(error)) return false;
  if (error instanceof KDriveApiError) {
    return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
  }
  return error instanceof TypeError;
}

/**
 * Validates that an upload session origin belongs strictly to Infomaniak HTTPS hosts
 * before attaching the Bearer token (matching Orvian-PC's validate_upload_origin).
 */
export function validateUploadOrigin(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, "");
  if (trimmed.toLowerCase() === API_BASE_ORIGIN) {
    return API_BASE_ORIGIN;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Origine d’envoi invalide.");
  }
  const host = parsed.hostname.toLowerCase();
  const allowedHost =
    parsed.protocol === "https:" &&
    (host === "infomaniak.com" ||
      host.endsWith(".infomaniak.com") ||
      host.endsWith(".infomaniak.ch"));
  const hasTrailingQueryOrHash = trimmed.includes("?") || trimmed.includes("#");
  if (
    !allowedHost ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    hasTrailingQueryOrHash
  ) {
    throw new Error(`Origine d’envoi non autorisée : ${trimmed}`);
  }
  return parsed.port ? `https://${host}:${parsed.port}` : `https://${host}`;
}

function extractUploadOrigin(uploadUrl?: string): string | null {
  if (!uploadUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(uploadUrl);
  } catch {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Origine d’envoi invalide.");
  }
  return validateUploadOrigin(parsed.origin);
}

export function resolveUploadSessionToken(session: UploadSession): string | null {
  for (const candidate of [session.session_token, session.token, session.upload_session_token]) {
    if (candidate && candidate.length > 0) return candidate;
  }
  if (session.upload_url) {
    const rest = session.upload_url.split("/upload/session/")[1];
    const raw = rest?.split(/[/?#]/)[0];
    if (raw) {
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

function buildRequestUrl(path: string, origin: string | null = null): string {
  if (!origin || origin === API_BASE_ORIGIN) {
    return `${getBaseUrl()}${path}`;
  }
  return `${validateUploadOrigin(origin)}${path}`;
}

export function normalizeFileName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\/\\]/g, ":")
    .replace(/[\u0000-\u001f]/g, "")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("Le nom du fichier est vide ou invalide.");
  }
  if (new TextEncoder().encode(cleaned).length > 255) {
    throw new Error("Le nom du fichier dépasse 255 octets.");
  }
  return cleaned;
}

export function createTextFile(name: string, content: string): File {
  const base = normalizeFileName(name.replace(/\.txt$/i, ""));
  return new File([content], normalizeFileName(`${base}.txt`), {
    type: "text/plain;charset=utf-8",
  });
}

export function getChunkPlan(size: number): { chunkSize: number; totalChunks: number } {
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("La taille du fichier est invalide.");
  }
  let chunkSize = CHUNK_TARGET_SIZE;
  let totalChunks = Math.ceil(size / chunkSize);
  if (totalChunks > MAX_CHUNKS) {
    chunkSize = Math.ceil(size / MAX_CHUNKS);
    totalChunks = Math.ceil(size / chunkSize);
  }
  if (chunkSize > MAX_CHUNK_SIZE || totalChunks > MAX_CHUNKS) {
    throw new Error("Le fichier est trop volumineux pour une session d’envoi.");
  }
  return { chunkSize, totalChunks };
}

function createClientToken(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function requestJson<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  token: string,
  body?: unknown,
  signal?: AbortSignal,
  origin: string | null = null
): Promise<T> {
  const response = await fetchWithRetry(
    buildRequestUrl(path, origin),
    {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { signal, timeoutMs: 60_000, retry: method !== "POST" }
  );
  const payload = parseApiEnvelope<unknown>(await response.text(), response.status);
  const resolved = await resolveApiEnvelope<T>(payload, response.status, token, signal, mapUploadError);
  return resolved.data;
}

function requestBinary<T>(
  url: string,
  body: File,
  token: string,
  signal?: AbortSignal,
  onProgress?: (loaded: number, total: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const cleanup = () => signal?.removeEventListener("abort", abort);
    const abort = () => xhr.abort();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.onerror = () => {
      cleanup();
      // Capacitor native bridge rejections leave xhr.status undefined; fail fast (-1)
      // instead of retrying non-transient serialization errors as status 0.
      const status = typeof xhr.status === "number" ? xhr.status : -1;
      reject(new KDriveApiError("Erreur réseau pendant l’envoi.", status, "network_error"));
    };
    xhr.onabort = () => {
      cleanup();
      reject(abortError());
    };
    xhr.onload = () => {
      cleanup();
      try {
        const status = typeof xhr.status === "number" ? xhr.status : -1;
        const payload = parseApiEnvelope<unknown>(xhr.responseText ?? "", status);
        void resolveApiEnvelope<T>(payload, status, token, signal, mapUploadError).then(
          (resolved) => resolve(resolved.data),
          reject
        );
      } catch (error) {
        reject(error);
      }
    };
    if (signal?.aborted) {
      cleanup();
      reject(abortError());
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });
}

async function uploadDirect(
  options: UploadFileOptions,
  safeDriveId: string,
  fileName: string,
  lastModifiedAt: number
): Promise<KDriveFileItem> {
  const { token, directoryId, file, signal, onProgress } = options;
  const query = new URLSearchParams({
    directory_id: String(directoryId),
    file_name: fileName,
    total_size: String(file.size),
    conflict: "rename",
    last_modified_at: String(lastModifiedAt),
    client_token: createClientToken(),
  });
  return requestBinary<KDriveFileItem>(
    buildRequestUrl(`/3/drive/${safeDriveId}/upload?${query.toString()}`),
    file,
    token,
    signal,
    onProgress
  );
}

async function cancelUploadSession(
  safeDriveId: string,
  sessionToken: string,
  token: string,
  origin: string | null
): Promise<void> {
  const encoded = encodeURIComponent(sessionToken);
  try {
    await requestJson("DELETE", `/3/drive/${safeDriveId}/upload/session/${encoded}`, token, undefined, undefined, origin);
  } catch {
    // Best-effort cleanup; never mask the primary upload error (matching Orvian-PC).
  }
}

async function uploadSession(
  options: UploadFileOptions,
  safeDriveId: string,
  fileName: string,
  lastModifiedAt: number
): Promise<KDriveFileItem> {
  const { token, directoryId, file, signal, onProgress } = options;
  const { chunkSize, totalChunks } = getChunkPlan(file.size);
  const session = await requestJson<UploadSession>(
    "POST",
    `/3/drive/${safeDriveId}/upload/session/start`,
    token,
    {
      directory_id: directoryId,
      file_name: fileName,
      conflict: "rename",
      total_size: file.size,
      total_chunks: totalChunks,
      last_modified_at: lastModifiedAt,
    },
    signal
  );
  if (session.result === false) {
    throw new KDriveApiError(mapUploadError(session.message ?? "upload_error", undefined, 400), 400, session.message ?? "upload_error");
  }
  const sessionToken = resolveUploadSessionToken(session);
  if (!sessionToken || sessionToken === "." || sessionToken === "..") {
    throw new Error("kDrive n’a pas fourni de session d’envoi valide.");
  }
  const uploadOrigin = extractUploadOrigin(session.upload_url);
  const encodedToken = encodeURIComponent(sessionToken);

  const sessionCtrl = new AbortController();
  const onOuterAbort = () => sessionCtrl.abort();
  if (signal?.aborted) {
    await cancelUploadSession(safeDriveId, sessionToken, token, uploadOrigin);
    throw abortError();
  }
  signal?.addEventListener("abort", onOuterAbort, { once: true });

  const chunkLoaded = new Float64Array(totalChunks);
  const emitAggregateProgress = () => {
    if (!onProgress) return;
    let sum = 0;
    for (let i = 0; i < totalChunks; i += 1) sum += chunkLoaded[i];
    onProgress(Math.min(sum, Math.max(0, file.size - 1)), file.size);
  };

  let nextChunkIndex = 0;
  let firstError: unknown = null;

  const uploadSingleChunk = async (chunkIndex: number): Promise<void> => {
    const chunkNumber = chunkIndex + 1;
    const start = chunkIndex * chunkSize;
    // Wrap slice in File so iOS CapacitorHttp serializes it as base64 dataType="file"
    // instead of falling through to JSON `{}` (plain Blob is unsupported in native-bridge.js).
    const chunk = new File(
      [file.slice(start, Math.min(start + chunkSize, file.size))],
      `chunk-${chunkNumber}.bin`,
      { type: "application/octet-stream" }
    );
    const url = buildRequestUrl(
      `/3/drive/${safeDriveId}/upload/session/${encodedToken}/chunk?chunk_number=${chunkNumber}&chunk_size=${chunk.size}`,
      uploadOrigin
    );

    for (let attempt = 1; ; attempt += 1) {
      if (sessionCtrl.signal.aborted) throw abortError();
      chunkLoaded[chunkIndex] = 0;
      try {
        const res = await requestBinary<ChunkResponse>(
          url,
          chunk,
          token,
          sessionCtrl.signal,
          (loaded) => {
            chunkLoaded[chunkIndex] = Math.min(loaded, chunk.size);
            emitAggregateProgress();
          }
        );
        if (res?.status && res.status !== "ok") {
          throw new KDriveApiError(
            `Segment ${chunkNumber} rejeté (${res.status}).`,
            503,
            "chunk_rejected"
          );
        }
        chunkLoaded[chunkIndex] = chunk.size;
        emitAggregateProgress();
        return;
      } catch (error) {
        if (sessionCtrl.signal.aborted) throw abortError();
        if (attempt < CHUNK_MAX_ATTEMPTS && isTransientUploadError(error)) {
          chunkLoaded[chunkIndex] = 0;
          emitAggregateProgress();
          await delayWithSignal(700 * attempt, sessionCtrl.signal);
          continue;
        }
        throw error;
      }
    }
  };

  try {
    // Limit parallel base64-encoded chunks on iOS native to avoid memory spikes.
    const maxConcurrency = Capacitor.isNativePlatform() ? 2 : MAX_CONCURRENT_CHUNKS;
    const workerCount = Math.min(maxConcurrency, totalChunks);
    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        if (sessionCtrl.signal.aborted || firstError !== null) return;
        const idx = nextChunkIndex;
        nextChunkIndex += 1;
        if (idx >= totalChunks) return;
        try {
          await uploadSingleChunk(idx);
        } catch (error) {
          if (firstError === null) firstError = error;
          sessionCtrl.abort();
          return;
        }
      }
    });
    await Promise.all(workers);
    if (firstError !== null) {
      throw firstError;
    }
    if (signal?.aborted) {
      throw abortError();
    }

    const closing = await requestJson<ClosingSession>(
      "POST",
      `/3/drive/${safeDriveId}/upload/session/${encodedToken}/finish`,
      token,
      { last_modified_at: lastModifiedAt },
      signal,
      uploadOrigin
    );
    if (closing.result === false || !closing.file) {
      const code = closing.message ?? "upload_not_terminated_error";
      throw new KDriveApiError(mapUploadError(code, undefined, 400), 400, code);
    }
    onProgress?.(file.size, file.size);
    return closing.file;
  } catch (error) {
    await cancelUploadSession(safeDriveId, sessionToken, token, uploadOrigin);
    throw error;
  } finally {
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

export async function createKDriveDirectory(options: {
  token: string;
  driveId: string;
  parentId: number;
  name: string;
  color?: string;
  signal?: AbortSignal;
}): Promise<KDriveFileItem> {
  const safeDriveId = assertValidDriveId(options.driveId);
  const name = normalizeFileName(options.name);
  const body: { name: string; color?: string } = { name };
  const color = (options.color ?? "#60A5FA").trim();
  if (color) body.color = color;
  const created = await requestJson<KDriveFileItem>(
    "POST",
    `/3/drive/${safeDriveId}/files/${options.parentId}/directory`,
    options.token,
    body,
    options.signal
  );
  invalidateDriveCache();
  return created;
}

export async function uploadKDriveFile(options: UploadFileOptions): Promise<KDriveFileItem> {
  const { file } = options;
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_FILE_SIZE) {
    throw new Error("La taille du fichier est invalide ou dépasse la limite kDrive.");
  }
  const safeDriveId = assertValidDriveId(options.driveId);
  const fileName = normalizeFileName(file.name);
  const lastModifiedAt = fileLastModifiedSecs(file);

  let uploaded: KDriveFileItem;
  if (file.size <= DIRECT_UPLOAD_MAX) {
    try {
      uploaded = await uploadDirect(options, safeDriveId, fileName, lastModifiedAt);
    } catch (error) {
      // Automatic fallback to chunked session if direct upload hits HTTP 413.
      if (error instanceof KDriveApiError && error.status === 413 && file.size > 0) {
        uploaded = await uploadSession(options, safeDriveId, fileName, lastModifiedAt);
      } else {
        throw error;
      }
    }
  } else {
    uploaded = await uploadSession(options, safeDriveId, fileName, lastModifiedAt);
  }
  invalidateDriveCache();
  return uploaded;
}
