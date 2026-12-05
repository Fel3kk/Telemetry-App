import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchSessions, trackSlug, type Session } from "@/lib/f1-shell";

type WeekendTelemetryValue = {
  seasonSessions: Session[];
  weekendSessions: Session[];
  loading: boolean;
  error: string | null;
  removeSession: (id: string) => void;
  refresh: () => Promise<void>;
};

const WeekendTelemetryContext = createContext<WeekendTelemetryValue | null>(null);

export function WeekendTelemetryProvider({
  season,
  track,
  children,
}: {
  season: number;
  track: string;
  children: ReactNode;
}) {
  const [seasonSessions, setSeasonSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadSessions() {
    setLoading(true);
    setError(null);
    try {
      const sessions = await fetchSessions(season);
      setSeasonSessions(sessions);
    } catch (cause: any) {
      setError(cause?.message || "Failed to load telemetry");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSessions();
  }, [season]);

  const weekendSessions = useMemo(
    () => seasonSessions.filter((session) => trackSlug(session.track_name) === track),
    [seasonSessions, track],
  );

  return (
    <WeekendTelemetryContext.Provider value={{
      seasonSessions,
      weekendSessions,
      loading,
      error,
      removeSession: (id) => setSeasonSessions((current) => current.filter((session) => session.id !== id)),
      refresh: loadSessions,
    }}>
      {children}
    </WeekendTelemetryContext.Provider>
  );
}

export function useWeekendTelemetry() {
  const value = useContext(WeekendTelemetryContext);
  if (!value) throw new Error("useWeekendTelemetry must be used inside WeekendTelemetryProvider");
  return value;
}
