import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getActiveCareer } from "@/lib/career";
import { TelemetryGraphs } from "@/components/f1/TelemetryGraphs";
import "./native-telemetry.css";
import {
  telemetryDetailQuery,
  telemetryQueryErrorMessage,
  weekendSessionsQuery,
} from "@/lib/telemetry-queries";
import { supabase } from "@/lib/supabase";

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

export function NativeGraphsPage({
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
        if (error)
          console.error("Unable to resolve the signed-in user for telemetry graphs.", error);
        setOwner(data.session?.user.id ?? null);
        setAuthReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Unable to resolve the signed-in user for telemetry graphs.", error);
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
  const detailQuery = useQuery({
    ...telemetryDetailQuery(session?.id ?? "", owner ?? "", career, season, track),
    enabled: authReady && Boolean(owner && session?.id),
  });
  if (!authReady || sessionsQuery.isLoading || (session && detailQuery.isLoading)) {
    return <p className="text-sm text-muted-foreground">Loading telemetry graphs…</p>;
  }
  if (!owner) {
    return <p className="text-sm text-muted-foreground">Sign in to view your telemetry graphs.</p>;
  }
  if (sessionsQuery.error || detailQuery.error) {
    const error = sessionsQuery.error ?? detailQuery.error;
    return (
      <p
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
      >
        Unable to load this weekend’s telemetry: {telemetryQueryErrorMessage(error)}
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
  if (!detailQuery.data) {
    return (
      <p className="text-sm text-muted-foreground">
        The selected session has no telemetry details.
      </p>
    );
  }

  return (
    <TelemetryGraphs session={detailQuery.data} />
  );
}
