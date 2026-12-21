import { Clock, Folder, Search, Star, Tag, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EASE_OUT } from "@/lib/ease";
import { triggerLightHaptic } from "@/lib/storage";
import { cn, getKeyboardOffset } from "@/lib/utils";
import { LiquidGlass } from "@/registry/opaline/ui/opaline/liquid-glass";

export type TabId = "recents" | "tags" | "drive" | "favorites";

interface TabDef {
  id: TabId;
  label: string;
  icon: ReactNode;
}

/** Exact required order: Récents -> Tags -> Drive -> Favoris */
const TABS: TabDef[] = [
  { id: "recents", label: "Récents", icon: <Clock className="size-[19px]" strokeWidth={1.9} /> },
  { id: "tags", label: "Tags", icon: <Tag className="size-[19px]" strokeWidth={1.9} /> },
  { id: "drive", label: "Drive", icon: <Folder className="size-[19px]" strokeWidth={1.9} /> },
  { id: "favorites", label: "Favoris", icon: <Star className="size-[19px]" strokeWidth={1.9} /> },
];

// Critically-tuned spring physics (no overshoot bounce glitch on height collapse)
const SHELL_SPRING = { type: "spring", stiffness: 380, damping: 34, mass: 0.8 } as const;
const TAB_CHANGE_SPRING = { type: "spring", stiffness: 420, damping: 34, mass: 0.7 } as const;
const LABEL_OPEN = { type: "spring", stiffness: 400, damping: 32, mass: 0.65 } as const;
const LABEL_CLOSE = { duration: 0.14, ease: EASE_OUT } as const;

const BAR_HEIGHT = 58;
const SEARCH_TRAY_HEIGHT = 54;
const EXPANDED_HEIGHT = BAR_HEIGHT + SEARCH_TRAY_HEIGHT;

const ICON_SLOT_W = 44;
const ACTIVE_PAD_L = 13;
const ACTIVE_PAD_R = 15;
const ICON_W = 19;
const LABEL_GAP = 7;

export interface ExpandableGlassTabBarProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  eco60?: boolean;
}

/**
 * Floating iOS 26 Liquid Glass tab bar combining Opaline's `LiquidGlass` /
 * `GlassTabBar` material & sliding glass lens with smooth upward spring
 * expansion for Search (zero layout shift, single-surface glass, anchored tabs).
 */
export function ExpandableGlassTabBar({
  activeTab,
  onTabChange,
  searchOpen,
  onSearchOpenChange,
  searchQuery,
  onSearchQueryChange,
  eco60 = false,
}: ExpandableGlassTabBarProps) {
  const systemReduce = useReducedMotion();
  const reduce = Boolean(systemReduce || eco60);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  const labelRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const [labelWidths, setLabelWidths] = useState<Record<string, number>>({});

  const measureLabels = useCallback(() => {
    const next: Record<string, number> = {};
    for (const tab of TABS) {
      const node = labelRefs.current[tab.id];
      if (node) next[tab.id] = Math.ceil(node.offsetWidth);
    }
    setLabelWidths((prev) => {
      const same =
        Object.keys(next).length === Object.keys(prev).length &&
        Object.keys(next).every((k) => prev[k] === next[k]);
      return same ? prev : next;
    });
  }, []);

  useLayoutEffect(() => {
    measureLabels();
  }, [measureLabels]);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measureLabels);
    for (const tab of TABS) {
      const node = labelRefs.current[tab.id];
      if (node) ro.observe(node);
    }
    return () => ro.disconnect();
  }, [measureLabels]);

  useEffect(() => {
    if (!searchOpen) {
      setKeyboardOffset(0);
      return;
    }
    const viewport = window.visualViewport ?? null;
    const updateOffset = () => {
      setKeyboardOffset(getKeyboardOffset(window.innerHeight, viewport));
    };
    updateOffset();
    window.addEventListener("resize", updateOffset);
    viewport?.addEventListener("resize", updateOffset);
    viewport?.addEventListener("scroll", updateOffset);
    return () => {
      window.removeEventListener("resize", updateOffset);
      viewport?.removeEventListener("resize", updateOffset);
      viewport?.removeEventListener("scroll", updateOffset);
    };
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) {
      inputRef.current?.blur();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onSearchQueryChange("");
        onSearchOpenChange(false);
        searchButtonRef.current?.focus({ preventScroll: true });
      }
    };
    const onOutside = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !searchQuery.trim()) {
        onSearchOpenChange(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onOutside);
    };
  }, [searchOpen, searchQuery, onSearchOpenChange, onSearchQueryChange]);

  const handleToggleSearch = () => {
    void triggerLightHaptic();
    if (searchOpen) {
      onSearchQueryChange("");
      onSearchOpenChange(false);
    } else {
      onSearchOpenChange(true);
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  return (
    <>
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center px-4 pb-safe"
        style={{ bottom: searchOpen ? keyboardOffset : 0 }}
      >
        <div
          aria-hidden
          className="pointer-events-none fixed inset-x-0 bottom-0 -z-10 h-28 bg-gradient-to-t from-black via-black/80 to-transparent"
        />

        <div
          ref={rootRef}
          className="pointer-events-auto flex w-full max-w-[388px] items-end justify-center gap-2.5"
        >
          {/* Main Opaline Liquid Glass Shell: fixed flex-1 width, smooth explicit height expansion */}
          <LiquidGlass
            asChild
            bezel={16}
            className="relative flex-1 overflow-hidden rounded-[29px]"
          >
            <motion.div
              initial={false}
              animate={{ height: searchOpen ? EXPANDED_HEIGHT : BAR_HEIGHT }}
              transition={reduce ? { duration: 0.16, ease: EASE_OUT } : SHELL_SPRING}
              style={{ willChange: "height" }}
            >
              {/* Top Expandable Search Tray (clipped cleanly above the fixed tab row) */}
              <div
                aria-hidden={!searchOpen}
                className="absolute inset-x-0 top-0 px-2 pt-2"
                style={{ height: SEARCH_TRAY_HEIGHT }}
              >
                <motion.div
                  initial={false}
                  animate={{
                    opacity: searchOpen ? 1 : 0,
                    y: searchOpen ? 0 : 10,
                    scale: searchOpen ? 1 : 0.96,
                  }}
                  transition={
                    reduce
                      ? { duration: 0.12, ease: EASE_OUT }
                      : searchOpen
                        ? { type: "spring", stiffness: 360, damping: 30, delay: 0.03 }
                        : { duration: 0.12, ease: EASE_OUT }
                  }
                  className={cn(
                    "flex h-[42px] w-full items-center gap-2.5 rounded-full border border-white/[0.12] bg-white/[0.08] px-3.5 text-white",
                    !searchOpen && "pointer-events-none"
                  )}
                >
                  <Search className="size-4 shrink-0 text-white/55" strokeWidth={2} />
                  <input
                    ref={inputRef}
                    tabIndex={searchOpen ? 0 : -1}
                    value={searchQuery}
                    onChange={(e) => onSearchQueryChange(e.target.value)}
                    placeholder="Rechercher…"
                    className="h-full w-full min-w-0 bg-transparent text-[14px] text-white outline-none placeholder:text-white/40"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => onSearchQueryChange("")}
                      aria-label="Effacer"
                      className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full bg-white/15 text-white/85 transition active:scale-90"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </motion.div>
              </div>

              {/* Anchored Opaline Tab Bar Row */}
              <nav
                data-slot="glass-tab-bar"
                aria-label="Navigation"
                className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 px-1.5"
                style={{ height: BAR_HEIGHT }}
              >
                {TABS.map((tab) => {
                  const isActive = tab.id === activeTab;
                  const measured = labelWidths[tab.id] ?? 54;
                  const targetWidth = isActive
                    ? ACTIVE_PAD_L + ICON_W + LABEL_GAP + measured + ACTIVE_PAD_R
                    : ICON_SLOT_W;

                  return (
                    <motion.button
                      key={tab.id}
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      aria-label={tab.label}
                      onClick={() => {
                        void triggerLightHaptic();
                        onTabChange(tab.id);
                      }}
                      animate={{ width: targetWidth }}
                      transition={reduce ? { duration: 0.14, ease: EASE_OUT } : TAB_CHANGE_SPRING}
                      className={cn(
                        "relative isolate flex h-[46px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full outline-none select-none active:scale-95",
                        isActive ? "text-white" : "text-white/55 hover:text-white/85"
                      )}
                    >
                      {isActive ? (
                        <motion.span
                          layoutId="opaline-expandable-pill"
                          transition={reduce ? { duration: 0.14 } : TAB_CHANGE_SPRING}
                          className="pointer-events-none absolute inset-0 -z-10 rounded-full border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.36)]"
                          style={{ background: "var(--glass-highlight)" }}
                        />
                      ) : null}

                      <span className="grid shrink-0 place-items-center">{tab.icon}</span>

                      <motion.span
                        aria-hidden={!isActive}
                        initial={false}
                        animate={{
                          width: isActive ? measured : 0,
                          opacity: isActive ? 1 : 0,
                          marginLeft: isActive ? LABEL_GAP : 0,
                        }}
                        transition={
                          reduce ? { duration: 0.12 } : isActive ? LABEL_OPEN : LABEL_CLOSE
                        }
                        className="inline-block overflow-hidden text-[13px] font-semibold tracking-[-0.01em] whitespace-nowrap"
                      >
                        {tab.label}
                      </motion.span>
                    </motion.button>
                  );
                })}
              </nav>
            </motion.div>
          </LiquidGlass>

          {/* Detached Circular Opaline Search / Close Button — icon morphs smoothly */}
          <LiquidGlass
            asChild
            bezel={16}
            className="grid size-[58px] shrink-0 cursor-pointer place-items-center rounded-full text-white transition-transform active:scale-92"
          >
            <button
              ref={searchButtonRef}
              type="button"
              aria-label={searchOpen ? "Fermer la recherche" : "Recherche"}
              aria-expanded={searchOpen}
              onClick={handleToggleSearch}
            >
              <AnimatePresence mode="wait" initial={false}>
                {searchOpen ? (
                  <motion.span
                    key="icon-close"
                    initial={reduce ? { opacity: 0 } : { opacity: 0, rotate: -90, scale: 0.7 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, rotate: 90, scale: 0.7 }}
                    transition={{ duration: 0.16, ease: EASE_OUT }}
                    className="grid place-items-center"
                  >
                    <X className="size-[20px]" strokeWidth={2.1} />
                  </motion.span>
                ) : (
                  <motion.span
                    key="icon-search"
                    initial={reduce ? { opacity: 0 } : { opacity: 0, rotate: 90, scale: 0.7 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, rotate: -90, scale: 0.7 }}
                    transition={{ duration: 0.16, ease: EASE_OUT }}
                    className="grid place-items-center"
                  >
                    <Search className="size-[20px]" strokeWidth={2} />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          </LiquidGlass>
        </div>
      </div>

      {/* Hidden label measurement container */}
      <div aria-hidden className="pointer-events-none fixed left-0 top-0 -z-50 flex opacity-0">
        {TABS.map((tab) => (
          <span
            key={tab.id}
            ref={(node) => {
              labelRefs.current[tab.id] = node;
            }}
            className="text-[13px] font-semibold tracking-[-0.01em] whitespace-nowrap"
          >
            {tab.label}
          </span>
        ))}
      </div>
    </>
  );
}
