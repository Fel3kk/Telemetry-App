import { useEffect, useMemo, useState } from "react";
import { fetchSessions, loadCachedSessions, type Session } from "@/lib/f1-shell";
import {
  computeConstructorStandings,
  driverTeamHistories,
  seasonDriverProfiles,
} from "@/lib/f1-stats";
import { canonicalTeam } from "@/lib/driver-identity";
import { DriverProfileDialog, type DriverProfile } from "@/components/f1/DriverProfileDialog";
import { DriverProfileTiles } from "@/components/f1/DriverProfileTiles";
import { profilePhotoLookupKey, useProfilePhotos } from "@/lib/profile-photos";
import { TEAM_COLORS } from "@/lib/team-colors";
import { teamLogo } from "@/lib/profile-images";

export function SeasonStats({ season }: { season: number }) {
  const cached = typeof window !== "undefined" ? loadCachedSessions() : null;
  const [sessions, setSessions] = useState<Session[]>(cached ?? []);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const [selectedDriver, setSelectedDriver] = useState<DriverProfile | null>(null);
  const profilePhotos = useProfilePhotos();

  useEffect(() => {
    let cancelled = false;
    fetchSessions()
      .then((rows) => {
        if (!cancelled) setSessions(rows);
      })
      .catch((cause) => {
        if (!cancelled) setError(String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const seasonSessions = useMemo(
    () => sessions.filter((session) => Number(session.season) === season),
    [sessions, season],
  );
  const drivers = useMemo(() => seasonDriverProfiles(sessions, season), [sessions, season]);
  const constructorStandings = useMemo(
    () => computeConstructorStandings(seasonSessions),
    [seasonSessions],
  );
  const teamHistories = useMemo(() => driverTeamHistories(sessions), [sessions]);

  return (
    <>
      <p className="mb-3 text-sm text-white/50">
        Season {season} · Select a driver for their profile or compare any two drivers.
      </p>
      {loading && <p className="py-6 text-sm text-white/50">Loading season stats…</p>}
      {error && <p className="py-6 text-sm text-red-400">Failed to load season stats: {error}</p>}
      {!loading && !error && drivers.length === 0 && (
        <p className="py-6 text-sm text-white/50">No driver stats for this season yet.</p>
      )}
      {drivers.length > 0 && (
        <DriverProfileTiles
          drivers={drivers}
          teamHistories={teamHistories}
          onSelect={setSelectedDriver}
        />
      )}
      {constructorStandings.length > 0 && (
        <section className="mt-8 border-t border-white/10 pt-5">
          <div className="mb-3">
            <h2 className="text-lg font-black">Team Season Stats</h2>
            <p className="text-sm text-white/50">
              Points, wins, podiums, and poles from this season’s uploaded race results.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {constructorStandings.map((team, index) => {
              const teamColor = TEAM_COLORS[canonicalTeam(team.team)] ?? "#9aa0a6";
              const fallbackImage = teamLogo(team.team);
              const image =
                profilePhotos.photos[profilePhotoLookupKey("team", team.team)] ?? fallbackImage;
              return (
                <article
                  key={team.team}
                  className="min-w-0 rounded-lg border border-border bg-card/40 p-3"
                  style={{ borderLeftColor: teamColor, borderLeftWidth: 3 }}
                >
                  <div className="mb-3 flex min-w-0 items-center gap-2">
                    <span className="font-mono text-xs font-bold text-muted-foreground">
                      P{index + 1}
                    </span>
                    <img
                      src={image}
                      alt=""
                      onError={(event) => {
                        event.currentTarget.src = fallbackImage;
                      }}
                      className="h-8 w-8 shrink-0 rounded-full bg-black/20 object-contain p-1"
                    />
                    <h3 className="truncate text-sm font-bold">{team.team}</h3>
                  </div>
                  <dl className="grid grid-cols-4 gap-1">
                    <TeamMetric label="Points" value={team.points} />
                    <TeamMetric label="Wins" value={team.wins} />
                    <TeamMetric label="Podiums" value={team.podiums} />
                    <TeamMetric label="Poles" value={team.poles} />
                  </dl>
                </article>
              );
            })}
          </div>
          {profilePhotos.error && drivers.length === 0 && (
            <p role="alert" className="mt-3 text-xs text-red-400">
              Could not load team photos: {profilePhotos.error.message}
            </p>
          )}
        </section>
      )}
      <DriverProfileDialog
        driver={selectedDriver}
        context={`Season ${season}`}
        onClose={() => setSelectedDriver(null)}
      />
    </>
  );
}

function TeamMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 rounded-md bg-background/60 px-2 py-1.5">
      <dt className="truncate text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums">{value}</dd>
    </div>
  );
}
