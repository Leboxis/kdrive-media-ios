import { FilePlus2, FolderOpen, Images, Plus } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { useState } from "react";
import { triggerLightHaptic } from "@/lib/storage";
import type { AddMediaAction } from "@/lib/kdrive-upload";
import { LiquidGlass } from "@/registry/opaline/ui/opaline/liquid-glass";

const ADD_ACTIONS = [
  { id: "files", label: "Fichiers iOS", icon: FolderOpen },
  { id: "gallery", label: "Galerie photo", icon: Images },
  { id: "text", label: "Texte", icon: FilePlus2 },
] as const;

interface AddMediaMenuProps {
  onAction: (action: AddMediaAction) => void;
}

export function AddMediaMenu({ onAction }: AddMediaMenuProps) {
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) void triggerLightHaptic();
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <LiquidGlass
          asChild
          bezel={16}
          className="fixed right-4 z-40 grid size-14 cursor-pointer place-items-center rounded-full text-white transition-transform active:scale-95"
          style={{ bottom: "calc(max(env(safe-area-inset-bottom, 0px), 14px) + 68px)" }}
        >
          <button type="button" aria-label="Ajouter">
            <Plus className="size-6" strokeWidth={2} aria-hidden="true" />
          </button>
        </LiquidGlass>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="top"
          align="end"
          sideOffset={10}
          collisionPadding={12}
          aria-label="Actions d’ajout"
          className="z-50 w-44 max-w-[calc(100vw-1.5rem)] outline-none"
        >
          <LiquidGlass
            variant="frosted"
            bezel={16}
            className="rounded-[24px] border border-white/15 bg-black/80 p-2 text-white"
          >
            <div className="space-y-0.5">
              {ADD_ACTIONS.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      void triggerLightHaptic();
                      onAction(action.id);
                    }}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-[18px] px-3 py-1.5 text-left outline-none transition-[background-color,color] duration-150 hover:bg-white/[0.08] focus-visible:ring-2 focus-visible:ring-white/50 active:bg-white/[0.12]"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/80">
                      <Icon className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <div className="text-[13px] font-medium text-white">{action.label}</div>
                  </button>
                );
              })}
            </div>
          </LiquidGlass>
          <PopoverPrimitive.Arrow className="fill-[#121215]" width={16} height={8} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
