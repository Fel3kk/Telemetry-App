import { canonicalTeam, normalizeDriver } from "@/lib/driver-identity";
import type { DriverTeamHistorySeason } from "@/lib/f1-stats";

export const DRIVER_PROFILE_PLACEHOLDER = "/images/driver-placeholder.svg";
export const TEAM_LOGO_PLACEHOLDER = "/images/team-placeholder.svg";

const SEASON_2_DRIVER_PROFILE_IMAGES: Readonly<Record<string, string>> = {
  ALBON: "/images/drivers/albon.png",
  ALONSO: "/images/drivers/alonso.png",
  ANTONELLI: "/images/drivers/antonelli.png",
  BEARMAN: "/images/drivers/bearman.png",
  BORTOLETO: "/images/drivers/bortoleto.png",
  BOTTAS: "/images/drivers/bottas.png",
  COLAPINTO: "/images/drivers/colapinto.png",
  FELEDZIAK: "/images/drivers/feledziak.png",
  "PIOTR FELEDZIAK": "/images/drivers/feledziak.png",
  GASLY: "/images/drivers/gasly.png",
  HADJAR: "/images/drivers/hadjar.png",
  HAMILTON: "/images/drivers/hamilton.png",
  HULKENBERG: "/images/drivers/hulkenberg.png",
  LAWSON: "/images/drivers/lawson.png",
  LECLERC: "/images/drivers/leclerc.png",
  LINDBLAD: "/images/drivers/lindblad.png",
  NORRIS: "/images/drivers/norris.png",
  OCON: "/images/drivers/ocon.png",
  PEREZ: "/images/drivers/perez.png",
  PÉREZ: "/images/drivers/perez.png",
  PIASTRI: "/images/drivers/piastri.png",
  RUSSELL: "/images/drivers/russell.png",
  SAINZ: "/images/drivers/sainz.png",
  STROLL: "/images/drivers/stroll.png",
};
export const TEAM_LOGOS: Readonly<Record<string, string>> = {};

export function driverProfileImage(
  name: string,
  season: number,
  teamHistory: readonly DriverTeamHistorySeason[] = [],
): string {
  const image = SEASON_2_DRIVER_PROFILE_IMAGES[normalizeDriver(name)];
  if (!image) return DRIVER_PROFILE_PLACEHOLDER;
  if (season === 2) return image;

  const sourceSeason = 2;
  if (!Number.isInteger(season) || season < 1) return DRIVER_PROFILE_PLACEHOLDER;

  const teamBySeason = new Map(
    teamHistory.map((entry) => [entry.season, canonicalTeam(entry.team)]).filter(([, team]) => team),
  );
  const sourceTeam = teamBySeason.get(sourceSeason);
  if (!sourceTeam) return DRIVER_PROFILE_PLACEHOLDER;

  const step = season < sourceSeason ? -1 : 1;
  let previousSeason = sourceSeason;
  let previousTeam = sourceTeam;
  while (previousSeason !== season) {
    const nextSeason = previousSeason + step;
    const nextTeam = teamBySeason.get(nextSeason);
    if (!nextTeam || nextTeam !== previousTeam) return DRIVER_PROFILE_PLACEHOLDER;
    previousSeason = nextSeason;
    previousTeam = nextTeam;
  }

  return image;
}

export function teamLogo(team: string): string {
  return TEAM_LOGOS[canonicalTeam(team)] ?? TEAM_LOGO_PLACEHOLDER;
}
