import Hls from "hls.js";
import { Airplay, ChevronLeft, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, Star } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { FluidSlider } from "@/components/motion/range-slider-fluid";
import { EASE_OUT } from "@/lib/ease";
import {
  cleanTitle,
  fetchMediaUrl,
  formatDuration,
  type KDriveFileItem,
} from "@/lib/kdrive-api";
import { triggerLightHaptic } from "@/lib/storage";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";
import { LiquidGlass } from "@/registry/opaline/ui/opaline/liquid-glass";
import { toast } from "@/registry/opaline/ui/opaline/glass-toast";

type WebKitVideoElement = HTMLVideoElement & {
  webkitShowPlaybackTargetPicker?: () => void;
  webkitSetPresentationMode?: (mode: "inline" | "fullscreen" | "picture-in-picture") => void;
  webkitPresentationMode?: string;
};

export interface VideoPlayerOverlayProps {
  item: KDriveFileItem | null;
  token: string;
  driveId: string;
  isLiveApi: boolean;
  onClose: () => void;
  onToggleFavorite: (item: KDriveFileItem) => void;
  onDurationDiscovered?: (fileId: number, duration: number) => void;
}

export function VideoPlayerOverlay({
  item,
  token,
  driveId,
  isLiveApi,
  onClose,
  onToggleFavorite,
  onDurationDiscovered,
}: VideoPlayerOverlayProps) {
  const videoRef = useRef<WebKitVideoElement | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [hudVisible, setHudVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const isDemo = !isLiveApi;
  const itemId = item?.id ?? null;
  const itemName = item?.name ?? "";
  const itemDuration = item?.duration;
  const itemDemoMediaUrl = item?.demoMediaUrl;
  const itemLastModified = item?.last_modified_at;

  // Load real kDrive stream/blob when connected.
  // Depend on primitive fields so toggling favorite never restarts playback.
  useEffect(() => {
    if (itemId === null) return;
    setCurrentTime(0);
    setDuration(itemDuration ?? 0);
    setPlaying(true);
    setHudVisible(true);

    if (isDemo) {
      setMediaUrl(itemDemoMediaUrl ?? null);
      setLoading(false);
      return;
    }

    const ctrl = new AbortController();
    let createdUrl: string | null = null;
    setLoading(true);
    fetchMediaUrl(token, driveId, itemId, itemName, ctrl.signal, itemLastModified)
      .then((url) => {
        if (ctrl.signal.aborted) {
          if (url.startsWith("blob:")) URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setMediaUrl(url);
        setLoading(false);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setLoading(false);
          toast.error("Impossible de charger la vidéo");
        }
      });

    return () => {
      ctrl.abort();
      if (createdUrl?.startsWith("blob:")) URL.revokeObjectURL(createdUrl);
    };
  }, [itemId, itemName, itemDuration, itemDemoMediaUrl, itemLastModified, isDemo, token, driveId]);

  // Attach HLS if needed, otherwise native HTML5/AVPlayer source
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mediaUrl || !item) return;

    const isHls = item.name.toLowerCase().endsWith(".m3u8");
    if (isHls && Hls.isSupported() && !video.canPlayType("application/vnd.apple.mpegurl")) {
      const hls = new Hls();
      hls.loadSource(mediaUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void video.play().catch(() => setPlaying(false));
      });
      return () => hls.destroy();
    }

    video.src = mediaUrl;
    void video.play().catch(() => setPlaying(false));
  }, [mediaUrl, item]);

  // Demo mode smooth timer so player controls work seamlessly without a live token
  useEffect(() => {
    if (!item || !isDemo || !playing || mediaUrl) return;
    const total = item.duration ?? 180;
    setDuration(total);
    const id = setInterval(() => {
      setCurrentTime((t) => (t + 0.5 >= total ? 0 : t + 0.5));
    }, 500);
    return () => clearInterval(id);
  }, [item, isDemo, playing, mediaUrl]);

  // Escape to close
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const togglePlay = useCallback(() => {
    void triggerLightHaptic();
    if (isDemo && !mediaUrl) {
      setPlaying((p) => !p);
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  }, [isDemo, mediaUrl]);

  const seekTo = useCallback(
    (nextSeconds: number) => {
      const clamped = Math.max(0, Math.min(duration || 1, nextSeconds));
      setCurrentTime(clamped);
      if (videoRef.current && mediaUrl) {
        videoRef.current.currentTime = clamped;
      }
    },
    [duration, isDemo, mediaUrl]
  );

  const handlePip = useCallback(async () => {
    void triggerLightHaptic();
    const v = videoRef.current;
    if (!v) {
      toast.info("Picture-in-Picture disponible avec une vidéo active");
      return;
    }
    try {
      if (typeof v.webkitSetPresentationMode === "function") {
        const next = v.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
        v.webkitSetPresentationMode(next);
      } else if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && typeof v.requestPictureInPicture === "function") {
        await v.requestPictureInPicture();
      } else {
        toast.info("Picture-in-Picture non supporté sur ce navigateur");
      }
    } catch {
      toast.error("Impossible d’activer Picture-in-Picture");
    }
  }, []);

  const handleAirPlay = useCallback(() => {
    void triggerLightHaptic();
    const v = videoRef.current;
    if (v && typeof v.webkitShowPlaybackTargetPicker === "function") {
      v.webkitShowPlaybackTargetPicker();
    } else {
      toast.info("AirPlay disponible sur iOS / Safari");
    }
  }, []);

  return (
    <AnimatePresence>
      {item ? (
        <motion.div
          key="video-player"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className="fixed inset-0 z-50 flex flex-col justify-between bg-black select-none"
        >
          {/* Video surface */}
          <div
            onClick={() => setHudVisible((v) => !v)}
            className="absolute inset-0 flex items-center justify-center bg-black"
          >
            {isDemo && !mediaUrl ? (
              <div className="relative size-full overflow-hidden">
                {item.demoThumb ? (
                  <img
                    src={item.demoThumb}
                    alt=""
                    className="size-full object-cover opacity-85 transition-transform duration-1000"
                    style={{ transform: playing ? "scale(1.04)" : "scale(1)" }}
                  />
                ) : null}
                <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/65" />
              </div>
            ) : (
              <video
                ref={videoRef}
                playsInline
                controls={false}
                x-webkit-airplay="allow"
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDuration(d);
                    onDurationDiscovered?.(item.id, d);
                  }
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                className="max-h-full max-w-full object-contain"
              />
            )}
            {loading ? (
              <div className="absolute inset-0 grid place-items-center bg-black/50">
                <div className="size-8 animate-spin rounded-full border-2 border-white/25 border-t-white" />
              </div>
            ) : null}
          </div>

          {/* Floating Liquid Glass HUD (zero FPS / format clutter) */}
          <AnimatePresence>
            {hudVisible ? (
              <>
                {/* Top bar */}
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="relative z-10 flex items-center justify-between px-4 pt-safe"
                >
                  <GlassButton
                    size="icon"
                    aria-label="Fermer"
                    onClick={onClose}
                  >
                    <ChevronLeft className="size-5" />
                  </GlassButton>

                  <div className="flex items-center gap-2">
                    <GlassButton
                      size="icon"
                      aria-label="Favori"
                      onClick={() => onToggleFavorite(item)}
                      className={item.is_favorite ? "text-amber-300" : "text-white"}
                    >
                      <Star
                        className="size-[18px]"
                        fill={item.is_favorite ? "currentColor" : "none"}
                      />
                    </GlassButton>
                    <GlassButton
                      size="icon"
                      aria-label="Picture-in-Picture"
                      onClick={handlePip}
                    >
                      <PictureInPicture2 className="size-[18px]" />
                    </GlassButton>
                    <GlassButton
                      size="icon"
                      aria-label="AirPlay"
                      onClick={handleAirPlay}
                    >
                      <Airplay className="size-[18px]" />
                    </GlassButton>
                  </div>
                </motion.div>

                {/* Center transport controls */}
                <motion.div
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="relative z-10 flex items-center justify-center gap-7"
                >
                  <GlassButton
                    size="icon-lg"
                    aria-label="Reculer de 10 secondes"
                    onClick={() => seekTo(currentTime - 10)}
                    className="size-13"
                  >
                    <RotateCcw className="size-5" />
                  </GlassButton>

                  <GlassButton
                    size="icon-lg"
                    aria-label={playing ? "Pause" : "Lecture"}
                    onClick={togglePlay}
                    className="size-[68px]"
                  >
                    {playing ? (
                      <Pause className="size-7 fill-current" />
                    ) : (
                      <Play className="size-7 translate-x-0.5 fill-current" />
                    )}
                  </GlassButton>

                  <GlassButton
                    size="icon-lg"
                    aria-label="Avancer de 10 secondes"
                    onClick={() => seekTo(currentTime + 10)}
                    className="size-13"
                  >
                    <RotateCw className="size-5" />
                  </GlassButton>
                </motion.div>

                {/* Bottom Liquid Glass scrubber (reusing beUI FluidSlider) */}
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                  className="relative z-10 mx-auto w-full max-w-lg px-4 pb-safe"
                >
                  <LiquidGlass
                    variant="frosted"
                    className="space-y-3 rounded-[28px] p-4"
                  >
                    <div className="truncate text-center text-[14px] font-medium text-white">
                      {cleanTitle(item.name, false)}
                    </div>

                    <FluidSlider
                      min={0}
                      max={Math.max(1, Math.round(duration))}
                      step={1}
                      value={Math.round(currentTime)}
                      onValueChange={(v) => seekTo(v)}
                      label={formatDuration(currentTime) || "0:00"}
                      format={() => formatDuration(duration) || "0:00"}
                      className="h-10 bg-white/12"
                    />
                  </LiquidGlass>
                </motion.div>
              </>
            ) : null}
          </AnimatePresence>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
