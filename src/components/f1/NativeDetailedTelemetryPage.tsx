import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getActiveCareer } from "@/lib/career";
import {
  telemetryDetailQuery,
  telemetryQueryErrorMessage,
  weekendSessionsQuery,
} from "@/lib/telemetry-queries";
import { supabase } from "@/lib/supabase";
import { readPngtArchive } from "@/lib/pngt-telemetry";
import { DetailedTelemetryTraces } from "@/components/f1/TelemetryGraphs";
import "@/components/f1/native-telemetry.css";

type SessionIndex = {
  id: string;
  category: string;
  session_type: string | null;
  created_at: string | null;
};

function matchesCategory(session: SessionIndex, category: string) {
  const label = `${session.category} ${session.session_type ?? ""}`;
  if (/^sprint$/i.test(category)) return /sprint/i.test(label);
  if (/^race$/i.test(category)) return /race/i.test(label) && !/sprint/i.test(label);
  if (category) return label.toLowerCase().includes(category.toLowerCase());
  return /race/i.test(label) || /sprint/i.test(label);
}

function sessionLabel(session: SessionIndex) {
  const type = session.session_type?.trim() || session.category;
  const timestamp = Date.parse(session.created_at ?? "");
  const date = Number.isFinite(timestamp)
    ? new Date(timestamp).toLocaleString(undefined, {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";
  return date ? `${type} · ${date}` : type;
}

function sessionArchiveQuery(owner: string | null, sessionId: string | undefined) {
  return {
    queryKey: ["native-detailed-telemetry-archive", owner, sessionId],
    enabled: Boolean(owner && sessionId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: archiveRow, error: archiveError } = await supabase
        .from("telemetry_channel_archives")
        .select("session_uid,object_path,player_object_path")
        .eq("session_id", sessionId!)
        .eq("user_id", owner!)
        .maybeSingle();
      if (archiveError) throw archiveError;
      if (!archiveRow) return null;

      const objectPath = archiveRow.player_object_path || archiveRow.object_path;
      const { data: file, error: downloadError } = await supabase.storage
        .from("telemetry-channel-archives")
        .download(objectPath);
      if (downloadError) throw downloadError;
      if (!file) throw new Error("The detailed telemetry archive was not returned.");

      const archive = readPngtArchive(new Uint8Array(await file.arrayBuffer()));
      if (archive.sessionUid !== String(archiveRow.session_uid)) {
        throw new Error("The detailed telemetry archive does not match this saved session.");
      }
      return archive;
    },
  };
}

export function NativeDetailedTelemetryPage({
  season,
  track,
  cat = "",
}: {
  season: number;
  track: string;
  cat?: string;
}) {
  const [owner, setOwner] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const career = getActiveCareer();

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) console.error("Unable to resolve the detailed telemetry owner.", error);
        setOwner(data.session?.user.id ?? null);
        setAuthReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Unable to resolve the detailed telemetry owner.", error);
        setAuthReady(true);
      });
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setOwner(session?.user.id ?? null);
      setAuthReady(true);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const sessionsQuery = useQuery({
    ...weekendSessionsQuery(season, track, career, owner ?? ""),
    enabled: authReady && Boolean(owner),
  });
  const sessions = useMemo(
    () =>
      (sessionsQuery.data ?? []).flatMap((row): SessionIndex[] => {
        if (typeof row.id !== "string" || typeof row.category !== "string") return [];
        return [
          {
            id: row.id,
            category: row.category,
            session_type: typeof row.session_type === "string" ? row.session_type : null,
            created_at: typeof row.created_at === "string" ? row.created_at : null,
          },
        ];
      }),
    [sessionsQuery.data],
  );
  const preferredSession = useMemo(() => {
    const matches = sessions.filter((row) => matchesCategory(row, cat));
    if (!cat) {
      return (
        matches.find(
          (row) =>
            /race/i.test(`${row.category} ${row.session_type ?? ""}`) &&
            !/sprint/i.test(`${row.category} ${row.session_type ?? ""}`),
        ) ??
        matches[0] ??
        sessions[0] ??
        null
      );
    }
    return matches[0] ?? sessions[0] ?? null;
  }, [sessions, cat]);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [comparisonSessionId, setComparisonSessionId] = useState("");
  useEffect(() => {
    setSelectedSessionId("");
    setComparisonSessionId("");
  }, [season, track, cat]);
  const session = sessions.find((row) => row.id === selectedSessionId) ?? preferredSession;
  const comparisonSession =
    sessions.find((row) => row.id === comparisonSessionId && row.id !== session?.id) ?? null;

  const sessionDetailsQuery = useQuery({
    ...telemetryDetailQuery(session?.id ?? "", owner ?? "", career, season, track),
    enabled: authReady && Boolean(owner && session?.id),
  });
  const archiveQuery = useQuery({
    ...sessionArchiveQuery(owner, session?.id),
    enabled: authReady && Boolean(owner && session?.id),
  });
  const comparisonArchiveQuery = useQuery({
    ...sessionArchiveQuery(owner, comparisonSession?.id),
    enabled: authReady && Boolean(owner && comparisonSession?.id),
  });

  if (!authReady || sessionsQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading detailed telemetry…</p>;
  }
  if (!owner) {
    return <p className="text-sm text-muted-foreground">Sign in to view detailed telemetry.</p>;
  }
  if (
    sessionsQuery.error ||
    sessionDetailsQuery.error ||
    archiveQuery.error ||
    comparisonArchiveQuery.error
  ) {
    const error =
      sessionsQuery.error ??
      sessionDetailsQuery.error ??
      archiveQuery.error ??
      comparisonArchiveQuery.error;
    return (
      <p
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
      >
        Unable to load detailed telemetry: {telemetryQueryErrorMessage(error)}
      </p>
    );
  }
  if (!session) {
    return (
      <p className="text-sm text-muted-foreground">No sessions are available for this weekend.</p>
    );
  }

  return (
    <div className="native-telemetry space-y-4">
      <div className="nt-toolbar" aria-label="Detailed telemetry session selection">
        <label className="nt-field">
          Lap source session
          <select
            aria-label="Lap source session"
            value={session.id}
            onChange={(event) => {
              const nextSessionId = event.currentTarget.value;
              setSelectedSessionId(nextSessionId);
              setComparisonSessionId((current) => (current === nextSessionId ? "" : current));
            }}
          >
            {sessions.map((availableSession) => (
              <option key={availableSession.id} value={availableSession.id}>
                {sessionLabel(availableSession)}
              </option>
            ))}
          </select>
        </label>
        <label className="nt-field">
          Compare session
          <select
            aria-label="Compare session"
            value={comparisonSession?.id ?? ""}
            onChange={(event) => setComparisonSessionId(event.currentTarget.value)}
          >
            <option value="">Same session · choose a comparison lap below</option>
            {sessions
              .filter((availableSession) => availableSession.id !== session.id)
              .map((availableSession) => (
                <option key={availableSession.id} value={availableSession.id}>
                  {sessionLabel(availableSession)}
                </option>
              ))}
          </select>
        </label>
      </div>
      <DetailedTelemetryTraces
        archive={archiveQuery.data ?? null}
        loading={archiveQuery.isLoading}
        error={null}
        season={season}
        track={track}
        cat={cat}
        sessionId={session.id}
        sessionLabel={sessionLabel(session)}
        sessionCategory={session.category}
        raceStory={sessionDetailsQuery.data?.race_story ?? null}
        comparisonArchive={comparisonArchiveQuery.data ?? null}
        comparisonSessionId={comparisonSession?.id ?? null}
        comparisonSessionLabel={comparisonSession ? sessionLabel(comparisonSession) : null}
        comparisonLoading={Boolean(comparisonSession && comparisonArchiveQuery.isLoading)}
      />
    </div>
  );
}
