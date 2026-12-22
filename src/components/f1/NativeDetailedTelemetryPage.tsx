import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getActiveCareer } from "@/lib/career";
import { telemetryQueryErrorMessage, weekendSessionsQuery } from "@/lib/telemetry-queries";
import { supabase } from "@/lib/supabase";
import { readPngtArchive } from "@/lib/pngt-telemetry";
import { DetailedTelemetryTraces } from "@/components/f1/TelemetryGraphs";
import "@/components/f1/native-telemetry.css";

type SessionIndex = {
  id: string;
  category: string;
  session_type: string | null;
};

function matchesCategory(session: SessionIndex, category: string) {
  const label = `${session.category} ${session.session_type ?? ""}`;
  if (/^sprint$/i.test(category)) return /sprint/i.test(label);
  if (/^race$/i.test(category)) return /race/i.test(label) && !/sprint/i.test(label);
  if (category) return label.toLowerCase().includes(category.toLowerCase());
  return /race/i.test(label) || /sprint/i.test(label);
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
  const session = useMemo(() => {
    const rows = (sessionsQuery.data ?? []).flatMap((row): SessionIndex[] => {
      if (typeof row.id !== "string" || typeof row.category !== "string") return [];
      return [
        {
          id: row.id,
          category: row.category,
          session_type: typeof row.session_type === "string" ? row.session_type : null,
        },
      ];
    });
    const matches = rows.filter((row) => matchesCategory(row, cat));
    if (!cat) {
      return (
        matches.find(
          (row) =>
            /race/i.test(`${row.category} ${row.session_type ?? ""}`) &&
            !/sprint/i.test(`${row.category} ${row.session_type ?? ""}`),
        ) ??
        matches[0] ??
        null
      );
    }
    return matches[0] ?? null;
  }, [sessionsQuery.data, cat]);

  const archiveQuery = useQuery({
    queryKey: ["native-detailed-telemetry-archive", owner, session?.id],
    enabled: authReady && Boolean(owner && session?.id),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: archiveRow, error: archiveError } = await supabase
        .from("telemetry_channel_archives")
        .select("session_uid,object_path,player_object_path")
        .eq("session_id", session!.id)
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
  });

  if (!authReady || sessionsQuery.isLoading || (session && archiveQuery.isLoading)) {
    return <p className="text-sm text-muted-foreground">Loading detailed telemetry…</p>;
  }
  if (!owner) {
    return <p className="text-sm text-muted-foreground">Sign in to view detailed telemetry.</p>;
  }
  if (sessionsQuery.error || archiveQuery.error) {
    const error = sessionsQuery.error ?? archiveQuery.error;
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
      <p className="text-sm text-muted-foreground">
        No matching session is available for this weekend.
      </p>
    );
  }

  return (
    <DetailedTelemetryTraces
      archive={archiveQuery.data ?? null}
      loading={archiveQuery.isLoading}
      error={null}
      season={season}
      track={track}
      cat={cat}
      sessionId={session.id}
    />
  );
}
