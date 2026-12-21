import { ChevronLeft } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { EASE_OUT, SPRING_LAYOUT } from "@/lib/ease";
import { fetchMediaUrl, type KDriveFileItem } from "@/lib/kdrive-api";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";

export interface ImageViewerOverlayProps {
  images: KDriveFileItem[];
  activeId: number | null;
  token: string;
  driveId: string;
  isLiveApi: boolean;
  onSelectId: (id: number | null) => void;
}

/**
 * Full-bleed pure OLED image viewer:
 * - No details button, no EXIF drawer, no extra chrome (strictly per user request).
 * - Tap toggles the single Liquid Glass back button; double-tap toggles zoom;
 *   horizontal swipe navigates between adjacent images.
 */
export function ImageViewerOverlay({
  images,
  activeId,
  token,
  driveId,
  isLiveApi,
  onSelectId,
}: ImageViewerOverlayProps) {
  const index = activeId === null ? -1 : images.findIndex((img) => img.id === activeId);
  const current = index >= 0 ? images[index] : null;

  const [src, setSrc] = useState<string | null>(null);
  const [hudVisible, setHudVisible] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const lastTapRef = useRef(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (!current) return;
    setZoomed(false);
    setHudVisible(true);

    if (current.demoThumb && !isLiveApi) {
      setSrc(current.demoThumb);
      return;
    }

    const ctrl = new AbortController();
    let createdUrl: string | null = null;
    setSrc(current.demoThumb ?? null);

    fetchMediaUrl(token, driveId, current.id, current.name, ctrl.signal)
      .then((url) => {
        if (ctrl.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setSrc(url);
      })
      .catch(() => {
        // Fallback silently to thumbnail if download fails
      });

    return () => {
      ctrl.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [current, isLiveApi, token, driveId]);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSelectId(null);
      if (e.key === "ArrowRight" && index < images.length - 1) {
        onSelectId(images[index + 1].id);
      }
      if (e.key === "ArrowLeft" && index > 0) {
        onSelectId(images[index - 1].id);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [current, index, images, onSelectId]);

  const handleCanvasTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 260) {
      setZoomed((z) => !z);
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
      setHudVisible((v) => !v);
    }
  };

  return (
    <AnimatePresence>
      {current ? (
        <motion.div
          key="image-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          onPointerDown={(e) => {
            if (!zoomed) touchStartX.current = e.clientX;
          }}
          onPointerUp={(e) => {
            if (zoomed || touchStartX.current === null) return;
            const dx = e.clientX - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(dx) > 64) {
              if (dx < 0 && index < images.length - 1) onSelectId(images[index + 1].id);
              if (dx > 0 && index > 0) onSelectId(images[index - 1].id);
            }
          }}
          onClick={handleCanvasTap}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black select-none"
        >
          {/* Only control: single discreet Liquid Glass back button */}
          <AnimatePresence>
            {hudVisible ? (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
                className="fixed top-0 left-0 z-20 px-4 pt-safe"
                onClick={(e) => e.stopPropagation()}
              >
                <GlassButton
                  size="icon"
                  aria-label="Fermer"
                  onClick={() => onSelectId(null)}
                >
                  <ChevronLeft className="size-5" />
                </GlassButton>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {src ? (
            <motion.img
              key={current.id}
              src={src}
              alt=""
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: zoomed ? 2 : 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={SPRING_LAYOUT}
              draggable={false}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <div className="size-8 animate-spin rounded-full border-2 border-white/25 border-t-white" />
          )}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
