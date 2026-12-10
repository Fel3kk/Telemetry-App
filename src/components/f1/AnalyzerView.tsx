import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export function AnalyzerView({ season, track, view, cat, onSessionsUpdated }: {
  season: number; track?: string; view: string; cat?: string;
  onSessionsUpdated?: (reason: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    setError(false);
    setLoading(true);
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const timeout = window.setTimeout(() => { if (!cancelled) { setLoading(false); setError(true); } }, 20_000);
    void Promise.all([
      import("./analyzer/markup"), import("./analyzer/styles.css?raw"),
      import("./analyzer/engine.js"), import("./analyzer/chart-theme.js"),
      import("./analyzer/runtime"), import("chart.js"),
    ]).then(([markup, css, engine, theme, runtimeModule, chartModule]) => {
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
        if (message.type === "f1-sessions-updated") onSessionsUpdated?.(message.reason ?? "upload");
      });
      chartModule.Chart.register(...chartModule.registerables);
      theme.applyAnalyzerChartTheme(chartModule.Chart, runtime.context.document);
      const unmount = engine.mountAnalyzer({ ...runtime.context, Chart: chartModule.Chart });
      dispose = () => { runtime.dispose(); unmount(); shadow.replaceChildren(); };
      runtime.start();
      if (view === "upload") { window.clearTimeout(timeout); setLoading(false); }
    }).catch(() => { if (!cancelled) { window.clearTimeout(timeout); setError(true); setLoading(false); } });
    return () => { cancelled = true; window.clearTimeout(timeout); dispose?.(); };
  }, [season, track, view, cat, retry, onSessionsUpdated]);

  return <div className="min-w-0" aria-label={view === "upload" ? "Upload telemetry files" : "Telemetry analysis"}>
    {loading && <p role="status" className="py-4 text-sm text-muted-foreground">Loading telemetry…</p>}
    {error && <div role="alert" className="flex items-center gap-3 py-4 text-sm text-destructive">
      Telemetry could not load. Check your connection and try again.
      <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button>
    </div>}
    <div ref={ref} className="min-w-0" />
  </div>;
}