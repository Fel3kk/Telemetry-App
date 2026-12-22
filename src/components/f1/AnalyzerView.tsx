import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

type UploadProgress = {
  phase: string;
  title: string;
  files: { name: string; status: string; msg: string }[];
};
export type UploadedTelemetryReference = {
  session_id: string | null;
  session_uid: string | null;
};

export function AnalyzerView({
  season,
  track,
  view,
  cat,
  onSessionsUpdated,
  uploadFiles,
  uploadBatchId,
  onUploadProgress,
}: {
  season: number;
  track?: string;
  view: string;
  cat?: string;
  onSessionsUpdated?: (reason: string, sessions?: UploadedTelemetryReference[]) => void;
  uploadFiles?: File[];
  uploadBatchId?: number;
  onUploadProgress?: (progress: UploadProgress | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const uploadFilesRef = useRef(uploadFiles);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    uploadFilesRef.current = uploadFiles;
  }, [uploadFiles]);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    setError(false);
    setLoading(true);
    setReady(false);
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const timeout = window.setTimeout(() => {
      if (!cancelled) {
        setLoading(false);
        setError(true);
        if (view === "upload") {
          onUploadProgress?.({
            phase: "failed",
            title: "Uploader failed to load",
            files: (uploadFilesRef.current ?? []).map((file) => ({
              name: file.name,
              status: "error",
              msg: "The upload service did not start.",
            })),
          });
        }
      }
    }, 20_000);
    void Promise.all([
      import("./analyzer/markup"),
      import("./analyzer/styles.css?raw"),
      import("./analyzer/engine.js"),
      import("./analyzer/chart-theme.js"),
      import("./analyzer/runtime"),
      import("chart.js"),
    ])
      .then(([markup, css, engine, theme, runtimeModule, chartModule]) => {
        if (cancelled) return;
        const style = document.createElement("style");
        style.textContent = css.default;
        const root = document.createElement("div");
        root.className = `analyzer-root ${view === "upload" ? "embed-upload" : "embed-mode"}`;
        root.innerHTML = markup.analyzerMarkup;
        shadow.replaceChildren(style, root);
        const params = new URLSearchParams({ season: String(season), view });
        if (track) params.set("track", track);
        if (cat) params.set("cat", cat);
        const runtime = runtimeModule.createAnalyzerRuntime(root, `?${params}`, (message) => {
          if (cancelled) return;
          if (message.type === "f1-embed-ready") {
            window.clearTimeout(timeout);
            setLoading(false);
            setError(message.status === "error");
          }
          if (message.type === "f1-sessions-updated") {
            const sessions = Array.isArray(message.sessions)
              ? message.sessions.flatMap((session): UploadedTelemetryReference[] => {
                  if (typeof session !== "object" || session === null) return [];
                  const record = session as Record<string, unknown>;
                  return [
                    {
                      session_id: typeof record.session_id === "string" ? record.session_id : null,
                      session_uid:
                        typeof record.session_uid === "string" ? record.session_uid : null,
                    },
                  ];
                })
              : [];
            onSessionsUpdated?.(message.reason ?? "upload", sessions);
          }
          if (message.type === "f1-upload-progress") onUploadProgress?.(message.progress ?? null);
        });
        chartModule.Chart.register(...chartModule.registerables);
        theme.applyAnalyzerChartTheme(chartModule.Chart, runtime.context.document);
        const unmount = engine.mountAnalyzer({ ...runtime.context, Chart: chartModule.Chart });
        dispose = () => {
          runtime.dispose();
          unmount();
          shadow.replaceChildren();
        };
        runtime.start();
        if (view === "upload") {
          window.clearTimeout(timeout);
          setLoading(false);
          setReady(true);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          window.clearTimeout(timeout);
          setError(true);
          setLoading(false);
          if (view === "upload") {
            console.error("Unable to load the telemetry upload service.", error);
            onUploadProgress?.({
              phase: "failed",
              title: "Uploader failed to load",
              files: (uploadFilesRef.current ?? []).map((file) => ({
                name: file.name,
                status: "error",
                msg: "The upload service did not start.",
              })),
            });
          }
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      dispose?.();
    };
  }, [season, track, view, cat, retry, onSessionsUpdated, onUploadProgress]);

  useEffect(() => {
    if (view !== "upload" || !uploadFiles?.length || uploadBatchId === undefined) return;
    if (!ready) {
      if (error) {
        onUploadProgress?.({
          phase: "failed",
          title: "Uploader failed to load",
          files: uploadFiles.map((file) => ({
            name: file.name,
            status: "error",
            msg: "The upload service did not start.",
          })),
        });
      }
      return;
    }
    const input = ref.current?.shadowRoot?.querySelector<HTMLInputElement>("#fileInput");
    if (!input) {
      onUploadProgress?.({
        phase: "failed",
        title: "Upload could not start",
        files: uploadFiles.map((file) => ({
          name: file.name,
          status: "error",
          msg: "Upload control is unavailable.",
        })),
      });
      return;
    }
    try {
      const transfer = new DataTransfer();
      uploadFiles.forEach((file) => transfer.items.add(file));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (error) {
      console.error("Unable to pass selected files to the telemetry parser.", error);
      onUploadProgress?.({
        phase: "failed",
        title: "Upload could not start",
        files: uploadFiles.map((file) => ({
          name: file.name,
          status: "error",
          msg: "The selected files could not be opened.",
        })),
      });
    }
  }, [view, ready, error, uploadFiles, uploadBatchId, onUploadProgress]);

  return (
    <div
      className="min-w-0"
      aria-label={view === "upload" ? "Upload telemetry files" : "Telemetry analysis"}
    >
      {loading && (
        <p role="status" className="py-4 text-sm text-muted-foreground">
          Loading telemetry…
        </p>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-3 py-4 text-sm text-destructive">
          Telemetry could not load. Check your connection and try again.
          <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>
            Retry
          </Button>
        </div>
      )}
      <div ref={ref} className="min-w-0" />
    </div>
  );
}
