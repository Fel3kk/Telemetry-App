import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ChartConfiguration, Plugin } from "chart.js";
import { ChartCanvas } from "./ChartCanvas";

const STORAGE_KEY = "f1.chartCollapsed.v1";
function savedCollapsed(): Set<string> {
  try { const rows = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); return new Set(Array.isArray(rows) ? rows.map(String) : []); }
  catch { return new Set(); }
}

export function NativeChartCard({ id, title, config, plugins, wide = false, auto = false, children, chartFooter }: {
  id: string; title: string; config?: ChartConfiguration; plugins?: Plugin[]; wide?: boolean; auto?: boolean; children?: ReactNode; chartFooter?: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { setCollapsed(savedCollapsed().has(id)); }, [id]);
  const toggle = () => {
    setCollapsed((current) => {
      const next = !current;
      const saved = savedCollapsed();
      if (next) saved.add(id); else saved.delete(id);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...saved])); } catch { /* storage unavailable */ }
      return next;
    });
  };
  return <section className={`nt-chart${wide ? " nt-wide" : ""}${auto ? " nt-auto" : ""}${!config ? " nt-no-canvas" : ""}${collapsed ? " nt-collapsed" : ""}`} id={`chart-${id}`}>
    <button type="button" className="nt-chart-title" aria-expanded={!collapsed} aria-controls={`chart-body-${id}`} onClick={toggle}>
      <span>{title}</span>{collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
    </button>
    <div className="nt-chart-body" id={`chart-body-${id}`}>
      {config && chartFooter ? (
        <>
          <div className="nt-chart-plot"><ChartCanvas config={config} plugins={plugins} /></div>
          {chartFooter}
        </>
      ) : config ? <ChartCanvas config={config} plugins={plugins} /> : children}
    </div>
  </section>;
}
