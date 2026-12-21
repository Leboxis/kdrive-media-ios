import { ChevronLeft } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { EASE_OUT } from "@/lib/ease";
import { cleanTitle, fetchMediaUrl, type KDriveFileItem } from "@/lib/kdrive-api";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";

export interface PdfViewerOverlayProps {
  item: KDriveFileItem | null;
  token: string;
  driveId: string;
  isLiveApi: boolean;
  onClose: () => void;
}

export function PdfViewerOverlay({
  item,
  token,
  driveId,
  isLiveApi,
  onClose,
}: PdfViewerOverlayProps) {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const itemId = item?.id ?? null;
  const itemName = item?.name ?? "";
  const itemDemoMediaUrl = item?.demoMediaUrl;
  const itemLastModified = item?.last_modified_at;

  useEffect(() => {
    if (itemId === null) {
      setPdfUrl(null);
      return;
    }
    if (!isLiveApi) {
      setPdfUrl(itemDemoMediaUrl ?? null);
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
        setPdfUrl(url);
        setLoading(false);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => {
      ctrl.abort();
      if (createdUrl?.startsWith("blob:")) URL.revokeObjectURL(createdUrl);
    };
  }, [itemId, itemName, itemDemoMediaUrl, itemLastModified, isLiveApi, token, driveId]);

  return (
    <AnimatePresence>
      {item ? (
        <motion.div
          key="pdf-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          className="fixed inset-0 z-50 flex flex-col bg-black"
        >
          <div className="flex items-center gap-3 px-4 pb-3 pt-safe">
            <GlassButton size="icon" aria-label="Fermer" onClick={onClose}>
              <ChevronLeft className="size-5" />
            </GlassButton>
            <div className="truncate text-[16px] font-semibold text-white">
              {cleanTitle(item.name, false)}
            </div>
          </div>

          <div className="flex-1 overflow-hidden px-3 pb-safe">
            {loading ? (
              <div className="grid size-full place-items-center">
                <div className="size-8 animate-spin rounded-full border-2 border-white/25 border-t-white" />
              </div>
            ) : pdfUrl ? (
              <iframe
                src={pdfUrl}
                title={item.name}
                className="size-full rounded-2xl border border-white/10 bg-[#121215]"
              />
            ) : (
              <div className="flex size-full flex-col items-center justify-center rounded-3xl border border-white/[0.08] bg-[#121215] p-8 text-center">
                <div className="text-[15px] font-medium text-white/90">
                  {cleanTitle(item.name, false)}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
