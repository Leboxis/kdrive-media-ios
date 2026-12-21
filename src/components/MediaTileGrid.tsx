import { FileText, Folder } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { SPRING_PRESS } from "@/lib/ease";
import {
  classifyMediaKind,
  cleanTitle,
  fetchThumbnailUrl,
  formatDuration,
  formatFileSize,
  releaseThumbnailUrl,
  retainThumbnailUrl,
  shouldFetchThumbnail,
  type KDriveFileItem,
} from "@/lib/kdrive-api";
import type { ViewMode } from "@/lib/storage";

interface MediaTileProps {
  item: KDriveFileItem;
  viewMode: ViewMode;
  token: string;
  driveId: string;
  isLiveApi: boolean;
  onSelect: (item: KDriveFileItem) => void;
}

function MediaTile({
  item,
  viewMode,
  token,
  driveId,
  isLiveApi,
  onSelect,
}: MediaTileProps) {
  const kind = classifyMediaKind(item);
  const title = cleanTitle(item.name, kind === "dir");
  const sizeLabel = formatFileSize(item.size);
  const durationLabel = kind === "video" ? formatDuration(item.duration) : "";

  const tileRef = useRef<HTMLButtonElement | null>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
  const [thumbUrl, setThumbUrl] = useState<string | null>(item.demoThumb ?? null);

  useEffect(() => {
    if (inView || !isLiveApi || !shouldFetchThumbnail(item)) return;
    const node = tileRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "320px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, isLiveApi, item.id, item.has_thumbnail, item.supported_by, item.type]);

  useEffect(() => {
    if (item.demoThumb) {
      setThumbUrl(item.demoThumb);
      return;
    }
    if (!isLiveApi || !shouldFetchThumbnail(item) || !token || !driveId) {
      setThumbUrl(null);
      return;
    }
    if (!inView) return;
    setThumbUrl(null);
    const ctrl = new AbortController();
    let retainedUrl: string | null = null;
    fetchThumbnailUrl(token, driveId, item.id, ctrl.signal).then((url) => {
      if (ctrl.signal.aborted || !url) return;
      retainThumbnailUrl(url);
      retainedUrl = url;
      setThumbUrl(url);
    });
    return () => {
      ctrl.abort();
      if (retainedUrl) releaseThumbnailUrl(retainedUrl);
    };
  }, [inView, item.id, item.demoThumb, item.has_thumbnail, item.supported_by, isLiveApi, kind, token, driveId]);

  const folderTint = item.color || "#60A5FA";

  const renderThumbContent = (compact = false) => {
    if (thumbUrl) {
      return (
        <img
          src={thumbUrl}
          alt={title}
          loading="lazy"
          decoding="async"
          className="size-full object-cover transition-opacity duration-300"
        />
      );
    }
    if (kind === "dir") {
      return (
        <div
          className="flex size-full items-center justify-center"
          style={{
            background: `radial-gradient(circle at 50% 35%, ${folderTint}2e, transparent 66%), linear-gradient(160deg, #16171d 0%, #0d0e12 100%)`,
          }}
        >
          <Folder
            className={compact ? "size-6" : "size-11"}
            style={{ color: folderTint }}
            fill="currentColor"
            fillOpacity={0.9}
            strokeWidth={1.4}
          />
        </div>
      );
    }
    return (
      <div className="flex size-full items-center justify-center bg-gradient-to-b from-[#1a1a1f] to-[#101014] text-white/45">
        <FileText className={compact ? "size-5" : "size-9"} strokeWidth={1.5} />
      </div>
    );
  };

  if (viewMode === "list") {
    return (
      <motion.button
        ref={tileRef}
        type="button"
        whileTap={{ scale: 0.975 }}
        transition={SPRING_PRESS}
        onClick={() => onSelect(item)}
        className="flex w-full cursor-pointer items-center gap-3.5 rounded-[18px] border border-white/[0.08] bg-[#121215] p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-white/40"
      >
        <div className="relative size-15 shrink-0 overflow-hidden rounded-[13px] border border-white/[0.08] bg-[#0e0e11]">
          {renderThumbContent(true)}
          {durationLabel ? (
            <span className="absolute right-1 bottom-1 rounded bg-black/45 px-1 py-[1px] text-[9px] font-medium text-white/85 tabular-nums backdrop-blur-xs">
              {durationLabel}
            </span>
          ) : null}
        </div>
        <div className="min-w-0 flex-1 pr-1">
          <div className="truncate text-[14px] font-medium text-white/95">{title}</div>
          {sizeLabel ? (
            <div className="mt-0.5 text-[11px] text-white/45 tabular-nums">{sizeLabel}</div>
          ) : null}
        </div>
      </motion.button>
    );
  }

  return (
    <motion.button
      ref={tileRef}
      type="button"
      whileTap={{ scale: 0.96 }}
      transition={SPRING_PRESS}
      onClick={() => onSelect(item)}
      className="group flex w-full cursor-pointer flex-col text-center outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded-[20px]"
    >
      {/* Maximized thumbnail container */}
      <div className="relative aspect-[4/3.6] w-full overflow-hidden rounded-[18px] border border-white/[0.08] bg-[#111114]">
        {renderThumbContent(false)}
        {durationLabel ? (
          <span className="absolute right-2 bottom-2 rounded-md bg-black/38 px-1.5 py-0.5 text-[10px] font-medium text-white/85 tabular-nums backdrop-blur-sm">
            {durationLabel}
          </span>
        ) : null}
      </div>

      {/* Centered title + smaller centered weight underneath */}
      <div className="mt-1.5 w-full px-1 text-center">
        <div className="truncate text-[13px] font-medium leading-tight text-white/95">
          {title}
        </div>
        {sizeLabel ? (
          <div className="mt-0.5 text-[11px] leading-tight text-white/45 tabular-nums">
            {sizeLabel}
          </div>
        ) : null}
      </div>
    </motion.button>
  );
}

export interface MediaTileGridProps {
  items: KDriveFileItem[];
  viewMode: ViewMode;
  token: string;
  driveId: string;
  isLiveApi: boolean;
  loading?: boolean;
  onSelect: (item: KDriveFileItem) => void;
}

export function MediaTileGrid({
  items,
  viewMode,
  token,
  driveId,
  isLiveApi,
  loading = false,
  onSelect,
}: MediaTileGridProps) {
  if (loading && items.length === 0) {
    return (
      <div className={viewMode === "grid" ? "grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-3" : "space-y-2"}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="animate-pulse">
            <div className={viewMode === "grid" ? "aspect-[4/3.6] w-full rounded-[18px] bg-white/[0.06]" : "h-18 w-full rounded-[18px] bg-white/[0.06]"} />
            {viewMode === "grid" ? (
              <div className="mt-2 flex flex-col items-center gap-1.5">
                <div className="h-3 w-24 rounded-full bg-white/[0.07]" />
                <div className="h-2.5 w-12 rounded-full bg-white/[0.05]" />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex min-h-[42vh] items-center justify-center text-sm text-white/35">
        Aucun élément
      </div>
    );
  }

  return (
    <div
      className={
        viewMode === "grid"
          ? "grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-3 md:grid-cols-4"
          : "space-y-2"
      }
    >
      {items.map((item) => (
        <MediaTile
          key={item.id}
          item={item}
          viewMode={viewMode}
          token={token}
          driveId={driveId}
          isLiveApi={isLiveApi}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
