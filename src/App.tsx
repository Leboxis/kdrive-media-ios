import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { ChevronLeft, LayoutGrid, List, Settings } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { AddMediaMenu } from "@/components/AddMediaMenu";
import { RadialAddMenu } from "@/components/RadialAddMenu";
import { FolderEditor } from "@/components/FolderEditor";
import { TextFileEditor } from "@/components/TextFileEditor";
import { ExpandableGlassTabBar, type TabId } from "@/components/ExpandableGlassTabBar";
import { ImageViewerOverlay } from "@/components/ImageViewerOverlay";
import { MediaTileGrid } from "@/components/MediaTileGrid";
import { PdfViewerOverlay } from "@/components/PdfViewerOverlay";
import { SettingsSheet } from "@/components/SettingsSheet";
import { VideoPlayerOverlay } from "@/components/VideoPlayerOverlay";
import { PullToRefresh } from "@/components/motion/pull-to-refresh";
import {
  DEMO_CATEGORIES,
  DEMO_ROOT_ITEMS,
  DEMO_SUBFOLDERS,
  getAllDemoFiles,
} from "@/lib/demo-data";
import { EASE_OUT } from "@/lib/ease";
import {
  classifyMediaKind,
  clearMissingThumbnailCache,
  clearNativeMediaCache,
  clearThumbnailCache,
  invalidateDriveCache,
  listCategoryFiles,
  listDirectoryFiles,
  listDriveCategories,
  listFavoriteFiles,
  listRecentFiles,
  searchDriveFiles,
  setFileFavorite,
  type KDriveCategory,
  type KDriveFileItem,
  type KDrivePagedFiles,
} from "@/lib/kdrive-api";
import {
  createKDriveDirectory,
  createTextFile,
  uploadKDriveFile,
  type AddMediaAction,
} from "@/lib/kdrive-upload";
import {
  createLocalFileItem,
  createLocalFolderItem,
  revokeLocalFileItem,
} from "@/lib/media-import";
import {
  loadSettings,
  saveSettings,
  triggerLightHaptic,
  type AppSettings,
} from "@/lib/storage";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";
import { GlassToaster, toast } from "@/registry/opaline/ui/opaline/glass-toast";
import { LiquidGlassProvider } from "@/registry/opaline/ui/opaline/liquid-glass";

interface FolderCrumb {
  id: number;
  name: string;
}

const TAB_TITLES: Record<TabId, string> = {
  recents: "Récents",
  tags: "Tags",
  drive: "Drive",
  favorites: "Favoris",
};

export function App() {
  const [settings, setSettings] = useState<AppSettings>({
    token: "",
    driveId: "",
    driveName: "",
    refreshMode: "auto",
    viewMode: "grid",
    addMenuMode: "popover",
  });
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const [activeTab, setActiveTab] = useState<TabId>("drive");
  const [folderStack, setFolderStack] = useState<FolderCrumb[]>([{ id: 1, name: "Drive" }]);

  const [categories, setCategories] = useState<KDriveCategory[]>(DEMO_CATEGORIES);
  const [activeTagId, setActiveTagId] = useState<number | null>(null);

  const [items, setItems] = useState<KDriveFileItem[]>(DEMO_ROOT_ITEMS);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Local favorite overrides for Demo mode
  const [demoFavOverrides, setDemoFavOverrides] = useState<Record<number, boolean>>({});
  const [durationCache, setDurationCache] = useState<Record<number, number>>({});
  const [demoImports, setDemoImports] = useState<Record<number, KDriveFileItem[]>>({});
  const demoImportsRef = useRef<Record<number, KDriveFileItem[]>>({});
  const nextDemoImportId = useRef(-1);
  const activeUploadRef = useRef<AbortController | null>(null);
  const viewRequestSeqRef = useRef(0);
  const activeViewCtrlRef = useRef<AbortController | null>(null);
  const activeAppendCtrlRef = useRef<AbortController | null>(null);
  const prevAuthRef = useRef<{ token: string; driveId: string } | null>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Search (lives inside the expandable Liquid Glass tab bar)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Overlays
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [textEditorOpen, setTextEditorOpen] = useState(false);
  const [folderEditorOpen, setFolderEditorOpen] = useState(false);
  const [activeVideo, setActiveVideo] = useState<KDriveFileItem | null>(null);
  const [activeImageId, setActiveImageId] = useState<number | null>(null);
  const [activePdf, setActivePdf] = useState<KDriveFileItem | null>(null);

  const isLiveApi = Boolean(settings.token && settings.driveId);
  const currentFolder = folderStack[folderStack.length - 1];
  const importedFiles = useMemo(() => Object.values(demoImports).flat(), [demoImports]);
  const allDemoFiles = useMemo(() => [...getAllDemoFiles(), ...importedFiles], [importedFiles]);

  useEffect(() => {
    demoImportsRef.current = demoImports;
  }, [demoImports]);

  useEffect(
    () => () => {
      activeUploadRef.current?.abort();
      activeViewCtrlRef.current?.abort();
      activeAppendCtrlRef.current?.abort();
      Object.values(demoImportsRef.current).flat().forEach(revokeLocalFileItem);
    },
    []
  );

  useEffect(() => {
    void clearNativeMediaCache().catch((error) => {
      console.warn("Impossible de vider le cache média natif.", error);
    });
  }, []);

  // Hydrate persisted settings & configure iOS status bar
  useEffect(() => {
    loadSettings().then((loaded) => {
      setSettings(loaded);
      setSettingsLoaded(true);
    });
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    }
  }, []);

  // Apply refresh mode attribute silently (never displayed in UI)
  useEffect(() => {
    document.documentElement.dataset.refreshMode = settings.refreshMode;
  }, [settings.refreshMode]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      void saveSettings(next);
      return next;
    });
  }, []);

  // Invalidate cached views, thumbnails, and native cache when credentials or drive change
  useEffect(() => {
    if (!settingsLoaded) return;
    invalidateDriveCache();
    clearMissingThumbnailCache();
    const prev = prevAuthRef.current;
    const changed =
      prev !== null && (prev.token !== settings.token || prev.driveId !== settings.driveId);
    prevAuthRef.current = { token: settings.token, driveId: settings.driveId };
    if (changed) {
      clearThumbnailCache();
      void clearNativeMediaCache().catch(() => {});
    }
  }, [settingsLoaded, settings.token, settings.driveId]);

  // Load categories when entering Tags or switching connection
  useEffect(() => {
    if (!settingsLoaded) return;
    if (!isLiveApi) {
      setCategories(DEMO_CATEGORIES);
      return;
    }
    const ctrl = new AbortController();
    listDriveCategories(settings.token, settings.driveId, ctrl.signal)
      .then((list) => {
        if (!ctrl.signal.aborted) setCategories(list);
      })
      .catch(() => {
        // Keep existing categories if transient network error
      });
    return () => ctrl.abort();
  }, [settingsLoaded, isLiveApi, settings.token, settings.driveId]);

  const applyLocalEnrichment = useCallback(
    (list: KDriveFileItem[]): KDriveFileItem[] =>
      list.map((it) => ({
        ...it,
        is_favorite:
          !isLiveApi && demoFavOverrides[it.id] !== undefined
            ? demoFavOverrides[it.id]
            : it.is_favorite,
        duration: it.duration ?? durationCache[it.id],
      })),
    [isLiveApi, demoFavOverrides, durationCache]
  );

  const enrichedItems = useMemo(() => {
    const mapped = applyLocalEnrichment(items);
    if (!isLiveApi && !searchQuery.trim() && activeTab === "favorites") {
      return mapped.filter((it) => it.is_favorite);
    }
    return mapped;
  }, [items, applyLocalEnrichment, isLiveApi, searchQuery, activeTab]);

  // Core data loader for active tab / folder / tag / search.
  // Intentionally decoupled from durationCache / demoFavOverrides so discovering
  // a video's duration never reloads or wipes out paginated pages.
  const loadCurrentView = useCallback(
    async (
      signal?: AbortSignal,
      options?: { forceRefresh?: boolean; appendCursor?: string }
    ) => {
      const trimmedSearch = searchQuery.trim();
      const appendCursor = options?.appendCursor;
      const forceRefresh = Boolean(options?.forceRefresh);

      if (!isLiveApi) {
        viewRequestSeqRef.current += 1;
        activeViewCtrlRef.current?.abort();
        activeViewCtrlRef.current = null;
        setNextCursor(null);
        setHasMore(false);
        setLoadingMore(false);
        const allDemo = allDemoFiles;
        if (trimmedSearch) {
          const q = trimmedSearch.toLowerCase();
          setItems(allDemo.filter((it) => it.name.toLowerCase().includes(q)));
          return;
        }
        if (activeTab === "recents") {
          setItems([...DEMO_ROOT_ITEMS.filter((it) => it.type === "file"), ...importedFiles]);
          return;
        }
        if (activeTab === "favorites") {
          setItems(allDemo);
          return;
        }
        if (activeTab === "tags") {
          if (activeTagId === null) {
            setItems(DEMO_ROOT_ITEMS);
          } else {
            setItems(
              allDemo.filter((it) =>
                it.categories?.some((c) => (c.id ?? c.category_id) === activeTagId)
              )
            );
          }
          return;
        }
        // Drive tab
        const folderItems =
          currentFolder.id === 1
            ? [...DEMO_ROOT_ITEMS, ...(demoImports[1] ?? [])]
            : [
                ...(DEMO_SUBFOLDERS[currentFolder.id] ?? []),
                ...(demoImports[currentFolder.id] ?? []),
              ];
        setItems(folderItems);
        return;
      }

      const seq = appendCursor ? viewRequestSeqRef.current : ++viewRequestSeqRef.current;
      const ctrl = new AbortController();
      const onOuterAbort = () => ctrl.abort();
      if (signal) {
        if (signal.aborted) return;
        signal.addEventListener("abort", onOuterAbort, { once: true });
      }
      if (!appendCursor) {
        activeViewCtrlRef.current?.abort();
        activeAppendCtrlRef.current?.abort();
        activeAppendCtrlRef.current = null;
        activeViewCtrlRef.current = ctrl;
        setNextCursor(null);
        setHasMore(false);
        setLoadingMore(false);
        setLoading(true);
      } else {
        activeAppendCtrlRef.current?.abort();
        activeAppendCtrlRef.current = ctrl;
        setLoadingMore(true);
      }

      try {
        const listOpts = {
          signal: ctrl.signal,
          cursor: appendCursor ?? null,
          forceRefresh,
        };
        let page: KDrivePagedFiles;
        if (trimmedSearch) {
          page = await searchDriveFiles(
            settings.token,
            settings.driveId,
            trimmedSearch,
            listOpts
          );
        } else if (activeTab === "recents") {
          page = await listRecentFiles(settings.token, settings.driveId, listOpts);
        } else if (activeTab === "favorites") {
          page = await listFavoriteFiles(settings.token, settings.driveId, listOpts);
        } else if (activeTab === "tags") {
          page =
            activeTagId !== null
              ? await listCategoryFiles(settings.token, settings.driveId, activeTagId, listOpts)
              : await listDirectoryFiles(settings.token, settings.driveId, 1, listOpts);
        } else {
          page = await listDirectoryFiles(
            settings.token,
            settings.driveId,
            currentFolder.id,
            listOpts
          );
        }
        if (ctrl.signal.aborted || seq !== viewRequestSeqRef.current) return;
        if (appendCursor) {
          setItems((prev) => {
            const seen = new Set(prev.map((it) => it.id));
            return [...prev, ...page.files.filter((it) => !seen.has(it.id))];
          });
        } else {
          setItems(page.files);
        }
        setNextCursor(page.cursor);
        setHasMore(page.hasMore && Boolean(page.cursor));
      } catch (err) {
        if (!ctrl.signal.aborted && seq === viewRequestSeqRef.current) {
          toast.error(err instanceof Error ? err.message : "Erreur de chargement");
        }
      } finally {
        signal?.removeEventListener("abort", onOuterAbort);
        if (activeViewCtrlRef.current === ctrl) activeViewCtrlRef.current = null;
        if (activeAppendCtrlRef.current === ctrl) activeAppendCtrlRef.current = null;
        if (seq === viewRequestSeqRef.current) {
          if (appendCursor) setLoadingMore(false);
          else setLoading(false);
        }
      }
    },
    [
      isLiveApi,
      searchQuery,
      activeTab,
      activeTagId,
      currentFolder.id,
      settings.token,
      settings.driveId,
      allDemoFiles,
      importedFiles,
      demoImports,
    ]
  );

  // Debounce when typing search, immediate otherwise.
  // Immediately invalidate previous view cursor/requests so stale cursors cannot fire during debounce.
  useEffect(() => {
    if (!settingsLoaded) return;
    viewRequestSeqRef.current += 1;
    activeViewCtrlRef.current?.abort();
    activeAppendCtrlRef.current?.abort();
    activeViewCtrlRef.current = null;
    activeAppendCtrlRef.current = null;
    setNextCursor(null);
    setHasMore(false);
    setLoadingMore(false);

    const ctrl = new AbortController();
    const delay = searchQuery.trim() ? 240 : 0;
    const timer = setTimeout(() => {
      void loadCurrentView(ctrl.signal);
    }, delay);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [settingsLoaded, loadCurrentView, searchQuery]);

  const importFiles = useCallback(
    async (files: File[]): Promise<boolean> => {
      if (files.length === 0) return false;
      activeUploadRef.current?.abort();

      if (!isLiveApi) {
        const imported = files.map((file) =>
          createLocalFileItem(file, nextDemoImportId.current--, currentFolder.id)
        );
        setDemoImports((prev) => ({
          ...prev,
          [currentFolder.id]: [...imported, ...(prev[currentFolder.id] ?? [])],
        }));
        toast.success(
          files.length === 1 ? "Fichier ajouté au mode démo" : "Fichiers ajoutés au mode démo",
          { description: `${files.length} dans ${currentFolder.name}` }
        );
        return true;
      }

      const controller = new AbortController();
      activeUploadRef.current = controller;
      const toastId = toast.loading(`Import 1/${files.length}`, {
        description: files[0].name,
      });
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      let completedBytes = 0;
      let uploadedCount = 0;
      let currentIndex = 0;
      let lastPercent = -1;

      try {
        for (; currentIndex < files.length; currentIndex += 1) {
          const file = files[currentIndex];
          lastPercent = -1;
          toast.update(toastId, `Import ${currentIndex + 1}/${files.length}`, {
            description: `${file.name} — 0 %`,
            variant: "loading",
            duration: Infinity,
          });
          await uploadKDriveFile({
            token: settings.token,
            driveId: settings.driveId,
            directoryId: currentFolder.id,
            file,
            signal: controller.signal,
            onProgress: (loaded, total) => {
              const ratio =
                totalBytes > 0
                  ? (completedBytes + loaded) / totalBytes
                  : (currentIndex + (total > 0 ? loaded / total : 0)) / files.length;
              const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)));
              if (percent === lastPercent) return;
              lastPercent = percent;
              toast.update(toastId, `Import ${currentIndex + 1}/${files.length}`, {
                description: `${file.name} — ${percent} %`,
                variant: "loading",
                duration: Infinity,
              });
            },
          });
          completedBytes += file.size;
          uploadedCount += 1;
        }
        await loadCurrentView(controller.signal);
        if (controller.signal.aborted) {
          toast.dismiss(toastId);
          return false;
        }
        toast.update(
          toastId,
          uploadedCount === 1 ? "Fichier importé" : "Fichiers importés",
          {
            variant: "success",
            duration: 4000,
            description: `${uploadedCount} dans ${currentFolder.name}`,
          }
        );
        return true;
      } catch (error) {
        if (controller.signal.aborted) {
          toast.dismiss(toastId);
          return false;
        }
        const message = error instanceof Error ? error.message : "Erreur inconnue";
        const fileName = files[Math.min(currentIndex, files.length - 1)]?.name ?? "Fichier";
        toast.update(toastId, "Échec de l’import", {
          variant: "error",
          duration: 5000,
          description: `${fileName} : ${message}${
            uploadedCount > 0 ? ` · ${uploadedCount} importé(s) avant l’erreur` : ""
          }`,
        });
        return false;
      } finally {
        if (activeUploadRef.current === controller) activeUploadRef.current = null;
      }
    },
    [
      isLiveApi,
      settings.token,
      settings.driveId,
      currentFolder.id,
      currentFolder.name,
      loadCurrentView,
    ]
  );

  const handleAddAction = useCallback((action: AddMediaAction) => {
    if (action === "folder") {
      setFolderEditorOpen(true);
      return;
    }
    if (action === "text") {
      setTextEditorOpen(true);
      return;
    }
    const input = action === "files" ? filesInputRef.current : galleryInputRef.current;
    input?.click();
  }, []);

  const handleFilesSelected = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (files.length > 0) void importFiles(files);
    },
    [importFiles]
  );

  const handleCreateText = useCallback(
    async (name: string, content: string): Promise<boolean> => {
      try {
        return await importFiles([createTextFile(name, content)]);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Nom de fichier invalide");
        return false;
      }
    },
    [importFiles]
  );

  const handleCreateFolder = useCallback(
    async (name: string): Promise<boolean> => {
      activeUploadRef.current?.abort();
      if (!isLiveApi) {
        try {
          const folder = createLocalFolderItem(name, nextDemoImportId.current--, currentFolder.id);
          setDemoImports((prev) => ({
            ...prev,
            [currentFolder.id]: [folder, ...(prev[currentFolder.id] ?? [])],
            [folder.id]: [],
          }));
          toast.success("Dossier créé", {
            description: `${folder.name} dans ${currentFolder.name}`,
          });
          return true;
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Nom de dossier invalide");
          return false;
        }
      }

      const controller = new AbortController();
      activeUploadRef.current = controller;
      const toastId = toast.loading("Création du dossier…", { description: name });
      try {
        await createKDriveDirectory({
          token: settings.token,
          driveId: settings.driveId,
          parentId: currentFolder.id,
          name,
          signal: controller.signal,
        });
        await loadCurrentView(controller.signal);
        if (controller.signal.aborted) {
          toast.dismiss(toastId);
          return false;
        }
        toast.update(toastId, "Dossier créé", {
          variant: "success",
          duration: 4000,
          description: `${name} dans ${currentFolder.name}`,
        });
        return true;
      } catch (error) {
        if (controller.signal.aborted) {
          toast.dismiss(toastId);
          return false;
        }
        toast.update(toastId, "Échec de la création", {
          variant: "error",
          duration: 5000,
          description: error instanceof Error ? error.message : "Erreur inconnue",
        });
        return false;
      } finally {
        if (activeUploadRef.current === controller) activeUploadRef.current = null;
      }
    },
    [
      isLiveApi,
      settings.token,
      settings.driveId,
      currentFolder.id,
      currentFolder.name,
      loadCurrentView,
    ]
  );

  const imageItems = useMemo(
    () => enrichedItems.filter((it) => classifyMediaKind(it) === "image"),
    [enrichedItems]
  );

  const handleSelectItem = useCallback((item: KDriveFileItem) => {
    void triggerLightHaptic();
    const kind = classifyMediaKind(item);
    if (kind === "dir") {
      setSearchOpen(false);
      setSearchQuery("");
      setActiveTab("drive");
      setFolderStack((prev) => [...prev, { id: item.id, name: item.name }]);
      return;
    }
    if (kind === "video") {
      setActiveVideo(item);
      return;
    }
    if (kind === "image") {
      setActiveImageId(item.id);
      return;
    }
    if (kind === "pdf") {
      setActivePdf(item);
      return;
    }
    toast.info(item.name);
  }, []);

  const handleToggleFavorite = useCallback(
    async (item: KDriveFileItem) => {
      const nextFav = !item.is_favorite;
      if (!isLiveApi) {
        setDemoFavOverrides((prev) => ({ ...prev, [item.id]: nextFav }));
        setActiveVideo((v) => (v && v.id === item.id ? { ...v, is_favorite: nextFav } : v));
        toast.success(nextFav ? "Ajouté aux favoris" : "Retiré des favoris");
        return;
      }
      try {
        await setFileFavorite(settings.token, settings.driveId, item.id, nextFav);
        setItems((prev) =>
          prev.map((f) => (f.id === item.id ? { ...f, is_favorite: nextFav } : f))
        );
        setActiveVideo((v) => (v && v.id === item.id ? { ...v, is_favorite: nextFav } : v));
        toast.success(nextFav ? "Ajouté aux favoris" : "Retiré des favoris");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Erreur favori");
      }
    },
    [isLiveApi, settings.token, settings.driveId]
  );

  const handleTabChange = useCallback((nextTab: TabId) => {
    setActiveTab(nextTab);
    if (nextTab === "drive") {
      setFolderStack([{ id: 1, name: "Drive" }]);
    }
  }, []);

  const inSubfolder = activeTab === "drive" && folderStack.length > 1 && !searchQuery.trim();
  const headerTitle = searchQuery.trim()
    ? "Recherche"
    : inSubfolder
      ? currentFolder.name
      : TAB_TITLES[activeTab];

  return (
    <LiquidGlassProvider ior={1.55} surface="squircle" specular={0.28} saturation={1.65}>
      <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-black text-white">
        <GlassToaster position="top-center" />

        {/* Pull-to-refresh main scroll container (reuses beUI PullToRefresh) */}
        <PullToRefresh
          onRefresh={() => loadCurrentView(undefined, { forceRefresh: true })}
          labels={{ pulling: "", release: "", refreshing: "" }}
          className="flex-1 no-scrollbar"
        >
          <main className="mx-auto w-full max-w-2xl px-3.5 pb-44 pt-safe">
            {/* Minimalist iOS Header (no subtitles, no item counts, no Hz display) */}
            <header className="mb-4 flex items-center justify-between gap-2 pt-1">
              <div className="flex min-w-0 items-center gap-2">
                {inSubfolder ? (
                  <GlassButton
                    size="icon-sm"
                    aria-label="Retour"
                    onClick={() => {
                      void triggerLightHaptic();
                      setFolderStack((prev) => prev.slice(0, -1));
                    }}
                  >
                    <ChevronLeft className="size-4" />
                  </GlassButton>
                ) : null}
                <h1 className="truncate text-[28px] font-bold tracking-tight leading-none text-white">
                  {headerTitle}
                </h1>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <GlassButton
                  size="icon-sm"
                  aria-label="Changer l’affichage"
                  onClick={() => {
                    void triggerLightHaptic();
                    updateSettings({
                      viewMode: settings.viewMode === "grid" ? "list" : "grid",
                    });
                  }}
                >
                  {settings.viewMode === "grid" ? (
                    <List className="size-4" />
                  ) : (
                    <LayoutGrid className="size-4" />
                  )}
                </GlassButton>

                <GlassButton
                  size="icon-sm"
                  aria-label="Réglages"
                  onClick={() => {
                    void triggerLightHaptic();
                    setSettingsOpen(true);
                  }}
                >
                  <Settings className="size-4" />
                </GlassButton>
              </div>
            </header>

            {/* Tags Filter Strip (only on Tags tab, Apple TV white active accent) */}
            {activeTab === "tags" && !searchQuery.trim() ? (
              <div className="mb-4 flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => {
                    void triggerLightHaptic();
                    setActiveTagId(null);
                  }}
                  className={`shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-[13px] font-medium transition active:scale-95 ${
                    activeTagId === null
                      ? "bg-white text-black"
                      : "border border-white/10 bg-white/[0.07] text-white/80"
                  }`}
                >
                  Tous
                </button>
                {categories.map((cat) => {
                  const active = activeTagId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        void triggerLightHaptic();
                        setActiveTagId(cat.id);
                      }}
                      className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition active:scale-95 ${
                        active
                          ? "bg-white text-black"
                          : "border border-white/10 bg-white/[0.07] text-white/80"
                      }`}
                    >
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: cat.color || "#60A5FA" }}
                      />
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Maximized Thumbnail Grid */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${activeTab}-${currentFolder.id}-${activeTagId ?? "all"}-${searchQuery.trim() ? "s" : "n"}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{
                  duration: settings.refreshMode === "60" ? 0.12 : 0.18,
                  ease: EASE_OUT,
                }}
              >
                <MediaTileGrid
                  items={enrichedItems}
                  viewMode={settings.viewMode}
                  token={settings.token}
                  driveId={settings.driveId}
                  isLiveApi={isLiveApi}
                  loading={loading}
                  onSelect={handleSelectItem}
                />
                {isLiveApi && hasMore && nextCursor && !loading ? (
                  <div className="mt-6 flex justify-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => {
                        void loadCurrentView(undefined, { appendCursor: nextCursor });
                      }}
                      className="cursor-pointer rounded-full border border-white/10 bg-white/[0.07] px-5 py-2 text-[13px] font-medium text-white/85 transition active:scale-95 disabled:opacity-50"
                    >
                      {loadingMore ? "Chargement…" : "Charger plus"}
                    </button>
                  </div>
                ) : null}
              </motion.div>
            </AnimatePresence>
          </main>
        </PullToRefresh>

        <input
          ref={filesInputRef}
          type="file"
          multiple
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFilesSelected}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFilesSelected}
        />

        {!searchOpen ? (
          settings.addMenuMode === "radial" ? (
            <RadialAddMenu
              eco60={settings.refreshMode === "60"}
              onAction={handleAddAction}
            />
          ) : (
            <AddMediaMenu onAction={handleAddAction} />
          )
        ) : null}

        {/* Floating Expandable Liquid Glass Nav Bar (Récents -> Tags -> Drive -> Favoris) */}
        <ExpandableGlassTabBar
          activeTab={activeTab}
          onTabChange={handleTabChange}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          eco60={settings.refreshMode === "60"}
        />

        {/* Video Player Overlay */}
        <VideoPlayerOverlay
          item={activeVideo}
          token={settings.token}
          driveId={settings.driveId}
          isLiveApi={isLiveApi}
          onClose={() => setActiveVideo(null)}
          onToggleFavorite={handleToggleFavorite}
          onDurationDiscovered={(fileId, d) =>
            setDurationCache((prev) => ({ ...prev, [fileId]: d }))
          }
        />

        {/* Pure Full-Bleed Image Viewer (no details button or drawer) */}
        <ImageViewerOverlay
          images={imageItems}
          activeId={activeImageId}
          token={settings.token}
          driveId={settings.driveId}
          isLiveApi={isLiveApi}
          onSelectId={setActiveImageId}
        />

        {/* Minimal PDF Viewer */}
        <PdfViewerOverlay
          item={activePdf}
          token={settings.token}
          driveId={settings.driveId}
          isLiveApi={isLiveApi}
          onClose={() => setActivePdf(null)}
        />

        <FolderEditor
          open={folderEditorOpen}
          folderName={currentFolder.name}
          onOpenChange={setFolderEditorOpen}
          onCreate={handleCreateFolder}
        />

        <TextFileEditor
          open={textEditorOpen}
          folderName={currentFolder.name}
          onOpenChange={setTextEditorOpen}
          onCreate={handleCreateText}
        />

        {/* Opaline GlassSheet Settings */}
        <SettingsSheet
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={settings}
          onUpdateSettings={updateSettings}
        />
      </div>
    </LiquidGlassProvider>
  );
}

export default App;
