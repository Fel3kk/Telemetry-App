import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";
import { getActiveCareer } from "@/lib/career";
import { clearSessionsCache, fetchSessions, type Session } from "@/lib/f1-shell";
import { processUploadJson, type UploadStatus } from "@/lib/native-upload";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  season: number;
  onUploaded: (sessions: Session[]) => void;
};

export function NativeUploadDialog({ open, onOpenChange, season, onUploaded }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [statuses, setStatuses] = useState<UploadStatus[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    const nextStatuses: UploadStatus[] = files.map((file) => ({ name: file.name, status: "pending", message: "Waiting" }));
    setStatuses(nextStatuses);
    const sessions: any[] = [];

    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      const status = nextStatuses[index];
      status.status = "working";
      status.message = "Reading...";
      setStatuses([...nextStatuses]);
      try {
        if (!/\.(json|txt|jsonl)$/i.test(file.name)) throw new Error("Not a JSON file");
        if (!file.size) throw new Error("File is empty");
        if (file.size > 25 * 1024 * 1024) throw new Error("File is larger than 25 MB");
        const text = await file.text();
        const parsed = processUploadJson(text, file.name, season);
        sessions.push(...parsed);
        status.status = "ok";
        status.message = `${parsed.length} session${parsed.length === 1 ? "" : "s"} ready`;
      } catch (cause: any) {
        status.status = "error";
        status.message = cause?.message || "Couldn't process this file";
      }
      setStatuses([...nextStatuses]);
    }

    if (!sessions.length) {
      setBusy(false);
      return;
    }

    try {
      const { data: userData, error: authError } = await supabase.auth.getUser();
      if (authError || !userData.user) throw new Error("You must be signed in to save sessions.");
      const careerSlot = getActiveCareer();
      const rows = sessions.map((session) => ({ ...session, user_id: userData.user!.id, career_slot: careerSlot }));

      for (const row of rows) {
        let query = supabase
          .from("telemetry_sessions")
          .delete()
          .match({
            driver_name: row.driver_name,
            track_name: row.track_name,
            season: row.season,
            category: row.category,
          });
        if (row.career_slot) query = query.eq("career_slot", row.career_slot);
        if (row.session_type) query = query.eq("session_type", row.session_type);
        await query;
      }

      const { error: insertError } = await supabase.from("telemetry_sessions").insert(rows);
      if (insertError) throw insertError;
      clearSessionsCache();
      const refreshed = await fetchSessions(season);
      onUploaded(refreshed);
      setError(null);
      setStatuses((current) => current.map((status) => status.status === "ok" ? { ...status, message: "Saved" } : status));
      window.setTimeout(() => onOpenChange(false), 700);
    } catch (cause: any) {
      setError(cause?.message || "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Upload telemetry</DialogTitle>
          <DialogDescription>
            Choose original telemetry JSON or a pre-processed session summary for Season {season}.
          </DialogDescription>
        </DialogHeader>
        <input
          ref={inputRef}
          type="file"
          accept=".json,.txt,.jsonl,application/json,text/plain"
          multiple
          className="hidden"
          onChange={(event) => upload(Array.from(event.target.files || []))}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-primary/50 bg-primary/5 text-sm font-bold text-foreground transition hover:bg-primary/10 disabled:opacity-50"
        >
          <Upload className="h-7 w-7 text-primary" />
          {busy ? "Processing..." : "Choose telemetry files"}
        </button>
        {error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
        {statuses.length > 0 && (
          <ul className="space-y-2">
            {statuses.map((status) => (
              <li key={status.name} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card/50 px-3 py-2 text-xs">
                <span className="min-w-0 truncate font-semibold">{status.name}</span>
                <span className={status.status === "error" ? "text-red-400" : status.status === "ok" ? "text-emerald-400" : "text-muted-foreground"}>
                  {status.status === "ok" ? "✓ " : status.status === "error" ? "✕ " : "• "}{status.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
