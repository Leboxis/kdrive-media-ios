import { classifyMediaKind, type KDriveFileItem } from "./kdrive-api";
import { normalizeFileName } from "./kdrive-upload";

export function createLocalFileItem(file: File, id: number, parentId: number): KDriveFileItem {
  const name = normalizeFileName(file.name);
  const url = URL.createObjectURL(file);
  const base: KDriveFileItem = {
    id,
    name,
    type: "file",
    size: file.size,
    mime_type: file.type || "application/octet-stream",
    parent_id: parentId,
    is_favorite: false,
    last_modified_at: Math.floor(Date.now() / 1000),
    demoMediaUrl: url,
  };
  const kind = classifyMediaKind(base);
  const extensionType =
    file.type.startsWith("text/") || name.toLowerCase().endsWith(".txt")
      ? "text"
      : kind === "file"
        ? "unknown"
        : kind;
  return {
    ...base,
    extension_type: extensionType,
    demoThumb: kind === "image" ? url : undefined,
  };
}

export function createLocalFolderItem(name: string, id: number, parentId: number): KDriveFileItem {
  return {
    id,
    name: normalizeFileName(name),
    type: "dir",
    parent_id: parentId,
    color: "#60A5FA",
    is_favorite: false,
    last_modified_at: Math.floor(Date.now() / 1000),
  };
}

export function revokeLocalFileItem(item: KDriveFileItem): void {
  if (item.demoMediaUrl) URL.revokeObjectURL(item.demoMediaUrl);
  if (item.demoThumb && item.demoThumb !== item.demoMediaUrl) {
    URL.revokeObjectURL(item.demoThumb);
  }
}
