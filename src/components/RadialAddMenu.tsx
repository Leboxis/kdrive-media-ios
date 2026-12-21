import { FilePlus2, FolderPlus, Images, Plus, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EASE_OUT, SPRING_RADIAL } from "@/lib/ease";
import { triggerLightHaptic } from "@/lib/storage";
import type { AddMediaAction } from "@/lib/kdrive-upload";
import { getRadialOffset } from "@/lib/utils";
import { LiquidGlass } from "@/registry/opaline/ui/opaline/liquid-glass";

const RADIAL_DISTANCE = 72;
const OPTIONS: ReadonlyArray<{
  id: AddMediaAction;
  label: string;
  icon: LucideIcon;
  x: number;
  y: number;
}> = [
  {
    id: "gallery",
    label: "Galerie photo",
    icon: Images,
    ...getRadialOffset(RADIAL_DISTANCE, 180),
  },
  {
    id: "text",
    label: "Fichier texte",
    icon: FilePlus2,
    ...getRadialOffset(RADIAL_DISTANCE, 135),
  },
  {
    id: "folder",
    label: "Nouveau dossier",
    icon: FolderPlus,
    ...getRadialOffset(RADIAL_DISTANCE, 90),
  },
];

interface RadialAddMenuProps {
  eco60?: boolean;
  onAction: (action: AddMediaAction) => void;
}

export function RadialAddMenu({ eco60 = false, onAction }: RadialAddMenuProps) {
  const systemReduce = useReducedMotion();
  const reduce = Boolean(systemReduce || eco60);
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const pointerDownRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const frame = instant
      ? requestAnimationFrame(() => {
          firstOptionRef.current?.focus({ preventScroll: true });
        })
      : null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setInstant(true);
      setOpen(false);
      mainButtonRef.current?.focus({ preventScroll: true });
    };
    const onPointer = (event: PointerEvent) => {
      pointerDownRef.current = true;
      if (rootRef.current?.contains(event.target as Node)) return;
      setInstant(false);
      setOpen(false);
    };
    const onPointerEnd = () => {
      pointerDownRef.current = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("pointerup", onPointerEnd);
    document.addEventListener("pointercancel", onPointerEnd);
    return () => {
      pointerDownRef.current = false;
      if (frame !== null) cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("pointerup", onPointerEnd);
      document.removeEventListener("pointercancel", onPointerEnd);
    };
  }, [open, instant]);

  const toggleMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    setInstant(event.detail === 0);
    setOpen((current) => !current);
    void triggerLightHaptic();
  };

  const selectOption = (event: ReactMouseEvent<HTMLButtonElement>, action: AddMediaAction) => {
    setInstant(event.detail === 0);
    setOpen(false);
    void triggerLightHaptic();
    mainButtonRef.current?.focus({ preventScroll: true });
    onAction(action);
  };

  return (
    <div
      ref={rootRef}
      className="fixed right-4 z-40 size-14"
      style={{ bottom: "calc(max(env(safe-area-inset-bottom, 0px), 14px) + 68px)" }}
      onBlur={(event) => {
        if (pointerDownRef.current) return;
        const nextFocus = event.relatedTarget as Node | null;
        if (!nextFocus || event.currentTarget.contains(nextFocus)) return;
        setInstant(true);
        setOpen(false);
      }}
    >
      <LiquidGlass asChild bezel={16} className="relative z-10 grid size-14 rounded-full">
        <motion.button
          ref={mainButtonRef}
          type="button"
          aria-label={open ? "Fermer le menu d’ajout" : "Ajouter"}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="radial-add-menu"
          onClick={toggleMenu}
          initial={false}
          animate={{ transform: open ? "rotate(45deg) scale(1.06)" : "rotate(0deg) scale(1)" }}
          transition={
            instant
              ? { duration: 0 }
              : reduce
                ? { duration: 0.12, ease: EASE_OUT }
                : { ...SPRING_RADIAL, duration: 0.24 }
          }
          className="grid size-14 cursor-pointer place-items-center rounded-full text-white/90 outline-none transition-[color,opacity] duration-150 hover:text-white focus-visible:ring-[3px] focus-visible:ring-white/60 active:opacity-75"
        >
          <Plus className="size-6" strokeWidth={2} aria-hidden="true" />
        </motion.button>
      </LiquidGlass>

      <div
        id="radial-add-menu"
        role="dialog"
        aria-label="Actions d’ajout"
        aria-hidden={!open}
        className="pointer-events-none absolute inset-0"
      >
        <AnimatePresence initial={false}>
          {open
            ? OPTIONS.map((option, index) => {
                const Icon = option.icon;
                const finalTransform = `translate(${option.x}px, ${option.y}px) scale(1)`;
                const originTransform = reduce
                  ? finalTransform
                  : "translate(0px, 0px) scale(0.9)";
                return (
                  <LiquidGlass
                    key={option.id}
                    asChild
                    bezel={10}
                    className="absolute left-1/2 top-1/2 -ml-[22px] -mt-[22px] rounded-full"
                  >
                    <motion.button
                      ref={index === 0 ? firstOptionRef : undefined}
                      type="button"
                      aria-label={option.label}
                      data-action={option.id}
                      onClick={(event) => selectOption(event, option.id)}
                      initial={instant ? false : { opacity: 0, transform: originTransform }}
                      animate={{ opacity: 1, transform: finalTransform }}
                      exit={
                        instant
                          ? { opacity: 1, transform: finalTransform, transition: { duration: 0 } }
                          : {
                              opacity: 0,
                              transform: originTransform,
                              transition: { duration: reduce ? 0.1 : 0.16, ease: EASE_OUT },
                            }
                      }
                      transition={
                        instant
                          ? { duration: 0 }
                          : reduce
                            ? { duration: 0.12, ease: EASE_OUT }
                            : { ...SPRING_RADIAL, delay: index * 0.04 }
                      }
                      style={{ pointerEvents: open ? "auto" : "none" }}
                      className="grid size-11 cursor-pointer place-items-center rounded-full text-white/85 outline-none transition-[background-color,color] duration-150 hover:bg-white/[0.12] hover:text-white focus-visible:ring-[3px] focus-visible:ring-white/60 active:bg-white/[0.16]"
                    >
                      <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
                    </motion.button>
                  </LiquidGlass>
                );
              })
            : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
