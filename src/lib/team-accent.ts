export function teamAccent(team: unknown): string {
  const name = String(team || "").toLowerCase();
  if (name.includes("red bull")) return "var(--team-red-bull)";
  if (name.includes("ferrari")) return "var(--team-ferrari)";
  if (name.includes("mclaren")) return "var(--team-mclaren)";
  if (name.includes("mercedes")) return "var(--team-mercedes)";
  if (name.includes("aston")) return "var(--team-aston-martin)";
  if (name.includes("alpine")) return "var(--team-alpine)";
  if (name.includes("haas")) return "var(--team-haas)";
  if (name.includes("racing bulls") || name.includes("visa")) return "var(--team-racing-bulls)";
  if (name.includes("sauber") || name.includes("audi")) return "var(--team-audi)";
  if (name.includes("williams")) return "var(--team-williams)";
  if (name.includes("cadillac")) return "var(--team-cadillac)";
  return "var(--muted-foreground)";
}
