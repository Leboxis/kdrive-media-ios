import { ChevronLeft } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";
import { GlassInput } from "@/registry/opaline/ui/opaline/glass-input";

interface FolderEditorProps {
  open: boolean;
  folderName: string;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string) => Promise<boolean>;
}

export function FolderEditor({
  open,
  folderName,
  onOpenChange,
  onCreate,
}: FolderEditorProps) {
  const [name, setName] = useState("Nouveau dossier");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("Nouveau dossier");
    setSubmitting(false);
    setError(null);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const created = await onCreate(name);
      if (created) {
        onOpenChange(false);
      } else {
        setError("La création a échoué. Le nom est conservé dans le formulaire.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de créer le dossier.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-editor-title"
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
    >
      <header className="flex items-center gap-3 px-4 pb-3 pt-safe">
        <GlassButton
          size="icon"
          aria-label="Fermer l’éditeur"
          disabled={submitting}
          onClick={() => onOpenChange(false)}
        >
          <ChevronLeft className="size-5" />
        </GlassButton>
        <div className="min-w-0">
          <h2 id="folder-editor-title" className="truncate text-[20px] font-bold tracking-tight">
            Nouveau dossier
          </h2>
          <p className="truncate text-[12px] text-white/45">Emplacement : {folderName}</p>
        </div>
      </header>

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="space-y-2">
          <label htmlFor="folder-name" className="text-[13px] font-medium text-white/75">
            Nom du dossier
          </label>
          <GlassInput
            id="folder-name"
            value={name}
            maxLength={255}
            disabled={submitting}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nom du dossier"
            className="h-12 text-[16px]"
          />
        </div>

        {error ? (
          <p role="alert" className="text-[13px] leading-snug text-red-400">
            {error}
          </p>
        ) : null}

        <div className="mt-auto flex items-center justify-end gap-2 pb-safe">
          <GlassButton size="sm" disabled={submitting} onClick={() => onOpenChange(false)}>
            Annuler
          </GlassButton>
          <GlassButton
            size="sm"
            type="submit"
            disabled={submitting || !name.trim()}
            className="bg-white text-black"
            tint="#ffffff"
          >
            {submitting ? "Création…" : "Créer le dossier"}
          </GlassButton>
        </div>
      </form>
    </div>
  );
}
