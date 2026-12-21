import { useCallback, useRef, useState } from "react";
import { AnalyzerView } from "@/components/f1/AnalyzerView";
import { telemetryFileError } from "@/lib/telemetry-upload-validation";

type UploadFileState = { name: string; status: string; msg: string };
type UploadProgress = { phase: string; title: string; files: UploadFileState[] };

export function NativeTelemetryUpload({
  season,
  onSessionsUpdated,
}: {
  season: number;
  onSessionsUpdated: (reason: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [batchId, setBatchId] = useState(0);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [dragging, setDragging] = useState(false);
  const uploading = progress !== null && ["reading", "saving"].includes(progress.phase);

  const selectFiles = (selectedFiles: File[]) => {
    if (!selectedFiles.length || uploading) return;
    const valid: File[] = [];
    const initialFiles = selectedFiles.map((file) => {
      const message = telemetryFileError(file.name, file.size);
      if (!message) valid.push(file);
      return {
        name: file.name,
        status: message ? "error" : "pending",
        msg: message || "Ready to upload",
      };
    });
    setFiles(valid);
    setProgress({
      phase: valid.length ? "reading" : "failed",
      title: valid.length
        ? `Preparing ${valid.length} file${valid.length === 1 ? "" : "s"}…`
        : "No files passed validation",
      files: initialFiles,
    });
    if (valid.length) setBatchId((current) => current + 1);
  };

  const handleProgress = useCallback((next: UploadProgress | null) => {
    if (!next) return;
    setProgress((current) => {
      const incomingNames = new Set(next.files.map((file) => file.name));
      const retained =
        current?.files.filter(
          (file) =>
            (file.status === "error" && !incomingNames.has(file.name)) ||
            (next.files.length === 0 && file.status === "pending"),
        ) ?? [];
      return {
        ...next,
        files: [...retained, ...next.files],
      };
    });
  }, []);

  const onInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    selectFiles(Array.from(event.currentTarget.files ?? []));
    event.currentTarget.value = "";
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    selectFiles(Array.from(event.dataTransfer.files));
  };

  const complete =
    progress?.files.filter((file) => ["ok", "warn", "error"].includes(file.status)).length ?? 0;
  const percent =
    progress?.phase === "saving"
      ? 95
      : progress?.files.length
        ? Math.round((complete / progress.files.length) * 100)
        : 0;

  return (
    <div className="space-y-4">
      <input
        ref={inputRef}
        type="file"
        accept=".json,.txt,.jsonl,application/json,text/plain"
        multiple
        disabled={uploading}
        onChange={onInputChange}
        className="sr-only"
        aria-label="Select telemetry files"
      />
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={onDrop}
        className={`rounded-xl border border-dashed p-6 text-center transition-colors sm:p-8 ${
          dragging ? "border-primary bg-primary/10" : "border-border bg-background/40"
        }`}
      >
        <p className="text-sm font-bold">Drop telemetry exports here</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Multiple JSON, TXT, or JSONL files · up to 25 MB each · Season {season}
        </p>
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Choose files
        </button>
      </div>

      {progress && (
        <section
          className="space-y-3 rounded-lg border border-border bg-card p-4"
          aria-live="polite"
        >
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-bold">{progress.title}</h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{percent}%</span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Upload progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
          {progress.files.length > 0 && (
            <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
              {progress.files.map((file, index) => (
                <li
                  key={`${file.name}-${index}`}
                  className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded px-2 py-1 ${
                    file.status === "error"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-background/60"
                  }`}
                >
                  <span aria-hidden="true">
                    {file.status === "ok"
                      ? "✓"
                      : file.status === "error"
                        ? "✕"
                        : file.status === "working"
                          ? "…"
                          : "•"}
                  </span>
                  <span className="truncate font-medium">{file.name}</span>
                  <span className="text-right text-muted-foreground">{file.msg}</span>
                </li>
              ))}
            </ul>
          )}
          {["done", "failed"].includes(progress.phase) && (
            <button
              type="button"
              onClick={() => setProgress(null)}
              className="rounded border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent"
            >
              Dismiss
            </button>
          )}
        </section>
      )}

      <div className="hidden" aria-hidden="true">
        <AnalyzerView
          season={season}
          view="upload"
          onSessionsUpdated={onSessionsUpdated}
          uploadFiles={files}
          uploadBatchId={batchId}
          onUploadProgress={handleProgress}
        />
      </div>
    </div>
  );
}
