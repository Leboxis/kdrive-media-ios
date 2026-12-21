import { ChevronLeft } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { GlassButton } from "@/registry/opaline/ui/opaline/glass-button";
import { GlassInput } from "@/registry/opaline/ui/opaline/glass-input";

interface TextFileEditorProps {
  open: boolean;
  folderName: string;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string, content: string) => Promise<boolean>;
}

export function TextFileEditor({
  open,
  folderName,
  onOpenChange,
  onCreate,
}: TextFileEditorProps) {
  const [name, setName] = useState("Nouvelle note");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("Nouvelle note");
    setContent("");
    setSubmitting(false);
    setError(null);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const created = await onCreate(name, content);
      if (created) {
        onOpenChange(false);
      } else {
        setError("L’import a échoué. Ton texte est conservé dans le formulaire.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de créer le fichier.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="text-editor-title"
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
          <h2 id="text-editor-title" className="truncate text-[20px] font-bold tracking-tight">
            Nouveau fichier texte
          </h2>
          <p className="truncate text-[12px] text-white/45">Destination : {folderName}</p>
        </div>
      </header>

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="space-y-2">
          <label htmlFor="text-file-name" className="text-[13px] font-medium text-white/75">
            Nom du fichier
          </label>
          <GlassInput
            id="text-file-name"
            value={name}
            maxLength={255}
            disabled={submitting}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nom du fichier"
            className="h-12 text-[16px]"
          />
          <p className="text-[11px] text-white/40">L’extension .txt est ajoutée automatiquement.</p>
        </div>

        <div className="flex min-h-48 flex-1 flex-col space-y-2">
          <label htmlFor="text-file-content" className="text-[13px] font-medium text-white/75">
            Contenu
          </label>
          <textarea
            id="text-file-content"
            value={content}
            disabled={submitting}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Écris ton texte…"
            className="min-h-48 w-full flex-1 resize-none rounded-[20px] border border-white/10 bg-[#121215] p-4 text-[16px] leading-relaxed text-white outline-none placeholder:text-white/30 focus:border-white/30 focus:ring-2 focus:ring-white/20"
          />
        </div>

        {error ? (
          <p role="alert" className="text-[13px] leading-snug text-red-400">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 pb-safe">
          <GlassButton
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            Annuler
          </GlassButton>
          <GlassButton
            size="sm"
            type="submit"
            disabled={submitting || !name.trim()}
            className="bg-white text-black"
            tint="#ffffff"
          >
            {submitting ? "Création…" : "Créer le fichier"}
          </GlassButton>
        </div>
      </form>
    </div>
  );
}
