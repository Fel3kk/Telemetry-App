import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Session } from "@/lib/f1-shell";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";

export function TelemetrySessionPicker({ sessions, selected, onSelect }: {
  sessions: Session[];
  selected: Session | undefined;
  onSelect: (id: string) => void;
}) {
  const { refresh, loading, error } = useWeekendTelemetry();
  return <div className="telemetry-session-bar">
    <label className="flex min-w-0 flex-1 items-center gap-3 text-xs font-semibold">
      <span className="text-muted-foreground">Session</span>
      <select aria-label="Telemetry session" value={selected?.id ?? ""} onChange={(event) => onSelect(event.target.value)} className="min-h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-foreground sm:max-w-sm">
        {!selected && <option value="">Choose a saved session</option>}
        {sessions.map((session) => <option key={session.id} value={session.id}>{session.session_type || session.category} · {session.driver_name || "Driver"}</option>)}
      </select>
    </label>
    <Button variant="ghost" size="icon" aria-label="Reload telemetry" title="Reload telemetry" disabled={loading} onClick={() => void refresh()}><RefreshCw className={loading ? "animate-spin" : ""} /></Button>
    {error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
  </div>;
}