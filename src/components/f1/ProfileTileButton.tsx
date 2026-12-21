export function ProfileTileButton({
  name,
  backgroundColor,
  ariaLabel,
  selected,
  disabled,
  onClick,
}: {
  name: string;
  backgroundColor: string;
  ariaLabel: string;
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      aria-label={ariaLabel}
      className={`flex aspect-square w-full min-w-0 items-center justify-center overflow-hidden rounded-lg border border-white/20 px-2 text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60 ${selected ? "ring-2 ring-primary" : ""}`}
      style={{ backgroundColor }}
    >
      <span className="line-clamp-3 break-words text-center font-mono text-xs font-black uppercase tracking-wide sm:text-sm">
        {name}
      </span>
    </button>
  );
}
