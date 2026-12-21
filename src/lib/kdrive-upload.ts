import { Capacitor } from "@capacitor/core";
import type { ApiEnvelope, KDriveFileItem } from "./kdrive-api";

export type AddMediaAction = "files" | "gallery" | "text" | "folder";

type UploadEnvelope<T> = ApiEnvelope<T> & { task_uuid?: string };

type UploadSession = {
  token?: string | null;
  upload_url?: string;
  result?: boolean;
  message?: string | null;
};

type ClosingSession = {
  file?: KDriveFileItem;
  result?: boolean;
  message?: string | null;
};

type AsyncTask = {
  status: "executed" | "failed" | "running" | "spooled";
  response?: unknown;
  error?: { code?: string; description?: string };
};

export type UploadFileOptions = {
  token: string;
  driveId: string;
  directoryId: number;
  file: File;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
};

const DIRECT_UPLOAD_MAX = 100_000_000;
const MAX_FILE_SIZE = 1_099_511_627_776;
const CHUNK_TARGET_SIZE = 8 * 1024 * 1024;
const MAX_CHUNK_SIZE = 1_000_000_000;
const MAX_CHUNKS = 10_000;
const ASYNC_POLL_INTERVAL = 2_000;
const ASYNC_TIMEOUT = 4 * 60 * 60 * 1000;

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

function toRequestUrl(input: string): string {
  if (!import.meta.env?.DEV || Capacitor.isNativePlatform()) return input;
  if (input.startsWith("/kdrive-api/")) return input;
  const url = new URL(input, "https://api.infomaniak.com");
  if (url.origin === "https://api.infomaniak.com") {
    return `/kdrive-api${url.pathname}${url.search}`;
  }
  return url.toString();
}

function withQuery(input: string, params: Record<string, string>): string {
  const url = new URL(input, "https://api.infomaniak.com");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return toRequestUrl(url.toString());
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

function abortError(): DOMException {
  return new DOMException("Import annulé", "AbortError");
}

function getApiError(payload: UploadEnvelope<unknown> | null, status: number): Error {
  const dataMessage = (payload?.data as { message?: string | null } | undefined)?.message;
  const code = payload?.error?.code ?? dataMessage ?? undefined;
  const description = payload?.error?.description;
  return new Error(
    (code ? ERROR_LABELS[code] : undefined) ?? description ?? `Erreur kDrive (HTTP ${status}).`
  );
}

function parsePayload(text: string, status: number): UploadEnvelope<unknown> {
  if (!text.trim()) {
    return {
      result: status >= 200 && status < 300 ? "success" : "error",
      error: { description: `HTTP ${status}` },
    };
  }
  try {
    return JSON.parse(text) as UploadEnvelope<unknown>;
  } catch {
    throw new Error(`Réponse kDrive illisible (HTTP ${status}).`);
  }
}

function isEnvelope<T>(value: unknown): value is UploadEnvelope<T> {
  if (!value || typeof value !== "object" || !("result" in value)) return false;
  return ["success", "error", "asynchronous"].includes(String(value.result));
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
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

async function resolvePayload<T>(
  payload: UploadEnvelope<unknown>,
  status: number,
  token: string,
  signal?: AbortSignal
): Promise<T> {
  if (status < 200 || status >= 300 || payload.result === "error") {
    throw getApiError(payload, status);
  }
  if (payload.result === "asynchronous") {
    const taskId =
      payload.task_uuid ??
      (payload.data as { task_uuid?: string } | undefined)?.task_uuid;
    if (!taskId) {
      throw new Error("kDrive n’a pas fourni l’identifiant de la tâche asynchrone.");
    }
    return pollAsyncTask<T>(taskId, token, signal);
  }
  if (payload.data === undefined) {
    throw new Error("Réponse kDrive vide.");
  }
  return payload.data as T;
}

async function pollAsyncTask<T>(
  taskId: string,
  token: string,
  signal?: AbortSignal
): Promise<T> {
  const deadline = Date.now() + ASYNC_TIMEOUT;
  while (Date.now() < deadline) {
    const task = await requestJson<AsyncTask>("GET", `/1/async/tasks/${taskId}`, token, undefined, signal);
    if (task.status === "executed") {
      if (isEnvelope<T>(task.response)) {
        return resolvePayload<T>(task.response, 200, token, signal);
      }
      if (task.response === undefined) {
        throw new Error("La tâche kDrive est terminée sans réponse.");
      }
      return task.response as T;
    }
    if (task.status === "failed") {
      throw getApiError({ result: "error", error: task.error }, 500);
    }
    await delay(ASYNC_POLL_INTERVAL, signal);
  }
  throw new Error("Le traitement kDrive a expiré.");
}

async function requestJson<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  token: string,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch(toRequestUrl(path), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
  });
  const payload = parsePayload(await response.text(), response.status);
  return resolvePayload<T>(payload, response.status, token, signal);
}

function requestBinary<T>(
  path: string,
  body: Blob,
  token: string,
  signal?: AbortSignal,
  onProgress?: (loaded: number, total: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const cleanup = () => signal?.removeEventListener("abort", abort);
    const abort = () => xhr.abort();
    xhr.open("POST", toRequestUrl(path));
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error("Erreur réseau pendant l’envoi."));
    };
    xhr.onabort = () => {
      cleanup();
      reject(abortError());
    };
    xhr.onload = () => {
      cleanup();
      try {
        const payload = parsePayload(xhr.responseText, xhr.status);
        void resolvePayload<T>(payload, xhr.status, token, signal).then(resolve, reject);
      } catch (error) {
        reject(error);
      }
    };
    if (signal?.aborted) {
      xhr.abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });
}

async function uploadDirect(options: UploadFileOptions, fileName: string): Promise<KDriveFileItem> {
  const { token, driveId, directoryId, file, signal, onProgress } = options;
  const query = new URLSearchParams({
    directory_id: String(directoryId),
    file_name: fileName,
    total_size: String(file.size),
    conflict: "rename",
    client_token: createClientToken(),
  });
  return requestBinary<KDriveFileItem>(
    `/3/drive/${driveId}/upload?${query.toString()}`,
    file,
    token,
    signal,
    onProgress
  );
}

async function uploadSession(options: UploadFileOptions, fileName: string): Promise<KDriveFileItem> {
  const { token, driveId, directoryId, file, signal, onProgress } = options;
  const { chunkSize, totalChunks } = getChunkPlan(file.size);
  const session = await requestJson<UploadSession>(
    "POST",
    `/3/drive/${driveId}/upload/session/start`,
    token,
    {
      directory_id: directoryId,
      file_name: fileName,
      conflict: "rename",
      total_size: file.size,
      total_chunks: totalChunks,
    },
    signal
  );
  if (session.result === false || session.message) {
    throw getApiError(
      { result: "error", error: { code: session.message ?? "upload_error" } },
      400
    );
  }
  if (!session.token || !session.upload_url) {
    throw new Error("kDrive n’a pas fourni de session d’envoi valide.");
  }

  try {
    let uploaded = 0;
    for (let chunkNumber = 1; chunkNumber <= totalChunks; chunkNumber += 1) {
      const start = (chunkNumber - 1) * chunkSize;
      const chunk = file.slice(start, Math.min(start + chunkSize, file.size));
      await requestBinary(
        withQuery(session.upload_url, {
          chunk_number: String(chunkNumber),
          chunk_size: String(chunk.size),
        }),
        chunk,
        token,
        signal,
        (loaded) => onProgress?.(uploaded + loaded, file.size)
      );
      uploaded += chunk.size;
      onProgress?.(uploaded, file.size);
    }
    const closing = await requestJson<ClosingSession>(
      "POST",
      `/3/drive/${driveId}/upload/session/${session.token}/finish`,
      token,
      {},
      signal
    );
    if (closing.result === false || !closing.file) {
      throw getApiError(
        { result: "error", error: { code: closing.message ?? "upload_not_terminated_error" } },
        400
      );
    }
    return closing.file;
  } catch (error) {
    try {
      await requestJson("DELETE", `/3/drive/${driveId}/upload/session/${session.token}`, token);
    } catch (cancelError) {
      throw new AggregateError([error, cancelError], "L’import et l’annulation de session ont échoué.");
    }
    throw error;
  }
}

export async function createKDriveDirectory(options: {
  token: string;
  driveId: string;
  parentId: number;
  name: string;
  signal?: AbortSignal;
}): Promise<KDriveFileItem> {
  const name = normalizeFileName(options.name);
  return requestJson<KDriveFileItem>(
    "POST",
    `/3/drive/${options.driveId}/files/${options.parentId}/directory`,
    options.token,
    { name, color: "#60A5FA" },
    options.signal
  );
}

export async function uploadKDriveFile(options: UploadFileOptions): Promise<KDriveFileItem> {
  const { file } = options;
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_FILE_SIZE) {
    throw new Error("La taille du fichier est invalide ou dépasse la limite kDrive.");
  }
  const fileName = normalizeFileName(file.name);
  if (file.size <= DIRECT_UPLOAD_MAX) {
    return uploadDirect(options, fileName);
  }
  return uploadSession(options, fileName);
}
