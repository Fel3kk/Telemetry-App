import { canonicalTeam, driverMatches, normalizeDriver } from "./driver-identity";

type Entry = { name?: string; driver_name?: string; team?: string };
export type TeamSession = {
  driver_name?: string;
  results?: Entry[];
  race_story?: { player_name?: string; player_team?: string; classification?: Entry[]; starting_grid?: Entry[] };
};

export function matchingIdentity(name: string, candidates: string[]) {
  const normalized = normalizeDriver(name);
  const names = [...new Set(candidates.map(normalizeDriver).filter(Boolean))];
  if (names.includes(normalized)) return normalized;
  const matches = names.filter((candidate) => driverMatches(normalized, candidate));
  return matches.length === 1 ? matches[0] : normalized;
}

export function seasonTeamGroups(sessions: TeamSession[], fallback: { driver_name: string; team: string }[]) {
  const entries = sessions.flatMap((s) => [
    ...(s.results ?? []), ...(s.race_story?.classification ?? []), ...(s.race_story?.starting_grid ?? []),
    { name: s.race_story?.player_name || s.driver_name, team: s.race_story?.player_team },
  ]);
  const names = [...sessions.map((s) => s.driver_name ?? ""), ...entries.map((r) => r.name || r.driver_name || "")];
  const fullNames = names.filter((n) => normalizeDriver(n).includes(" "));
  const identity = (n: string) => matchingIdentity(n, fullNames);
  const assignments = new Map<string, string>();
  const appearances = new Map<string, number>();
  const add = (name: string, rawTeam: string | undefined, replace: boolean) => {
    const driver = identity(name), team = canonicalTeam(rawTeam);
    if (!driver || !team || /^(unassigned|unknown)$/i.test(team)) return;
    if (replace || !assignments.has(driver)) assignments.set(driver, team);
  };
  fallback.forEach((r) => add(r.driver_name, r.team, false));
  // Saved manual choices are only a fallback; the uploaded constructor wins.
  entries.forEach((r) => add(r.name || r.driver_name || "", r.team, true));
  sessions.forEach((s) => (s.results ?? []).forEach((r) => {
    const name = identity(r.name || r.driver_name || "");
    appearances.set(name, (appearances.get(name) ?? 0) + 1);
  }));
  const groups = new Map<string, string[]>();
  assignments.forEach((team, name) => groups.set(team, [...(groups.get(team) ?? []), name]));
  return [...groups].filter(([, drivers]) => drivers.length >= 2).map(([team, drivers]) => ({
    team,
    drivers: drivers.sort((a, b) => (appearances.get(b) ?? 0) - (appearances.get(a) ?? 0)).slice(0, 2) as [string, string],
  })).sort((a, b) => a.team.localeCompare(b.team));
}

export function filterSeasonTeamGroupsForCareer(
  groups: { team: string; drivers: [string, string] }[],
  careerSlot: string | null,
) {
  if (!careerSlot?.startsWith("driver-")) return groups;
  return groups.filter(
    ({ team }) => canonicalTeam(team).toLowerCase().replace(/[\s_-]/g, "") !== "myteam",
  );
}