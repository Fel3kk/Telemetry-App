import { teamAccent } from "@/lib/team-accent";

export function TeamBadge({ name, team }: { name: string; team?: string }) {
  const accent = teamAccent(team);
  return (
    <span
      className="inline-flex max-w-full items-center truncate rounded-full border bg-card/70 px-2 py-0.5 text-[10px] font-bold"
      style={{ borderColor: accent, color: accent }}
      title={team ? `${name} · ${team}` : name}
    >
      {name || "Unknown driver"}
    </span>
  );
}
