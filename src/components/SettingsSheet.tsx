import { useState } from "react";
import { clearThumbnailCache, getThumbnailCacheCount } from "@/lib/kdrive-api";
import type { AppSettings, RefreshMode } from "@/lib/storage";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";
import { GlassInput } from "@/registry/opaline/ui/opaline/glass-input";
import { GlassSegmented, GlassSegmentedItem } from "@/registry/opaline/ui/opaline/glass-segmented";
import { GlassSwitch } from "@/registry/opaline/ui/opaline/glass-switch";
import {
  GlassSheet,
  GlassSheetContent,
  GlassSheetHeader,
  GlassSheetTitle,
} from "@/registry/opaline/ui/opaline/glass-sheet";
import { toast } from "@/registry/opaline/ui/opaline/glass-toast";

export interface SettingsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export function SettingsSheet({
  open,
  onOpenChange,
  settings,
  onUpdateSettings,
}: SettingsSheetProps) {
  const [tokenDraft, setTokenDraft] = useState(settings.token);
  const [driveIdDraft, setDriveIdDraft] = useState(settings.driveId);
  const [cacheCount, setCacheCount] = useState(getThumbnailCacheCount());

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setTokenDraft(settings.token);
      setDriveIdDraft(settings.driveId);
      setCacheCount(getThumbnailCacheCount());
    }
    onOpenChange(next);
  };

  const handleSaveConnection = () => {
    const cleanToken = tokenDraft.trim();
    const cleanDrive = driveIdDraft.trim();
    if (cleanDrive && !/^\d+$/.test(cleanDrive)) {
      toast.error("Drive ID invalide (chiffres uniquement)");
      return;
    }
    onUpdateSettings({
      token: cleanToken,
      driveId: cleanDrive,
      driveName: settings.driveName,
    });
    toast.success(cleanToken && cleanDrive ? "Connecté à kDrive" : "Mode démo actif");
    onOpenChange(false);
  };

  const handleDisconnect = () => {
    setTokenDraft("");
    setDriveIdDraft("");
    onUpdateSettings({ token: "", driveId: "", driveName: "" });
    toast.info("Déconnecté");
  };

  const handleClearCache = () => {
    const cleared = clearThumbnailCache();
    setCacheCount(0);
    toast.success(`${cleared} miniature(s) supprimée(s)`);
  };

  return (
    <GlassSheet open={open} onOpenChange={handleOpenChange}>
      <GlassSheetContent
        side="bottom"
        className="mx-auto max-w-lg border border-white/15 bg-black/80 text-white"
      >
        <GlassSheetHeader>
          <GlassSheetTitle className="text-[20px] font-bold tracking-tight text-white">
            Réglages
          </GlassSheetTitle>
        </GlassSheetHeader>

        <div className="space-y-5 overflow-y-auto pb-2 no-scrollbar">
          {/* Refresh Rate Mode (only place Hz choice appears) */}
          <div className="space-y-2.5">
            <div className="text-[13px] font-medium text-white/75">Affichage</div>
            <GlassSegmented
              aria-label="Fréquence d’affichage"
              value={settings.refreshMode}
              onValueChange={(v) => onUpdateSettings({ refreshMode: v as RefreshMode })}
              className="mx-auto flex w-fit"
            >
              <GlassSegmentedItem value="auto" label="Auto" className="flex-none text-[13px]" />
              <GlassSegmentedItem value="120" label="120 Hz" className="flex-none text-[13px]" />
              <GlassSegmentedItem value="60" label="60 Hz" className="flex-none text-[13px]" />
            </GlassSegmented>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-[22px] border border-white/[0.08] bg-[#121215]/90 px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-white">Menu radial animé</div>
              <div className="text-[11px] text-white/45">Trois icônes qui émergent du bouton +</div>
            </div>
            <GlassSwitch
              aria-label="Activer le menu radial animé"
              checked={settings.addMenuMode === "radial"}
              onCheckedChange={(checked) =>
                onUpdateSettings({ addMenuMode: checked ? "radial" : "popover" })
              }
            />
          </div>

          {/* Infomaniak Personal Token */}
          <div className="space-y-3 rounded-[22px] border border-white/[0.08] bg-[#121215]/90 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-white">Infomaniak kDrive</span>
              <span
                className={`size-2 rounded-full ${
                  settings.token && settings.driveId ? "bg-emerald-400" : "bg-white/25"
                }`}
              />
            </div>

            <GlassInput
              type="password"
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
              placeholder="Token API personnel"
              className="h-11"
            />

            <GlassInput
              inputMode="numeric"
              value={driveIdDraft}
              onChange={(e) => setDriveIdDraft(e.target.value)}
              placeholder="Drive ID"
              className="h-11"
            />

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <GlassButton
                size="sm"
                onClick={handleSaveConnection}
                className="bg-white text-black"
                tint="#ffffff"
              >
                Enregistrer
              </GlassButton>
              {settings.token ? (
                <GlassButton size="sm" variant="destructive" onClick={handleDisconnect}>
                  Déconnecter
                </GlassButton>
              ) : null}
            </div>
          </div>

          {/* Thumbnail cache */}
          <div className="flex items-center justify-between rounded-[22px] border border-white/[0.08] bg-[#121215]/90 px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-white">Cache miniatures</div>
              <div className="text-[11px] text-white/45 tabular-nums">
                {cacheCount} en mémoire
              </div>
            </div>
            <GlassButton size="sm" onClick={handleClearCache}>
              Vider
            </GlassButton>
          </div>
        </div>
      </GlassSheetContent>
    </GlassSheet>
  );
}
