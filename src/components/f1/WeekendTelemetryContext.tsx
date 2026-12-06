import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef, type ReactNode } from "react";
import { clearSessionsCache, fetchSessions, trackSlug, type Session } from "@/lib/f1-shell";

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

  const requestId = useRef(0);
  const loadSessions = useCallback(async (fresh = false) => {
    const id = ++requestId.current;
    if (fresh) clearSessionsCache();
    setLoading(true);
    setError(null);
    try {
      const sessions = await fetchSessions(season);
      if (id === requestId.current) setSeasonSessions(sessions);
    } catch (cause: unknown) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : "Failed to load telemetry");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [season]);

  useEffect(() => {
    void loadSessions();
    return () => { requestId.current += 1; };
  }, [loadSessions]);

  const weekendSessions = useMemo(
    () => seasonSessions.filter((session) => trackSlug(session.track_name) === trackSlug(track)),
    [seasonSessions, track],
  );

  return (
    <WeekendTelemetryContext.Provider value={{
      seasonSessions,
      weekendSessions,
      loading,
      error,
      removeSession: (id) => setSeasonSessions((current) => current.filter((session) => session.id !== id)),
      refresh: () => loadSessions(true),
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
