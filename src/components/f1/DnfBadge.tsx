export function DnfBadge({ status }: { status?: unknown }) {
  const label = String(status || "Did not finish");
  return (
    <span
      className="inline-flex items-center rounded-full border border-destructive/50 bg-destructive/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-destructive"
      title={label}
      aria-label={`DNF: ${label}`}
    >
      DNF
    </span>
  );
}
