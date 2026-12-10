import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { DRIVER_PROFILE_PLACEHOLDER, TEAM_LOGO_PLACEHOLDER } from "@/lib/profile-images";

export function ProfileTileButton({
  name,
  profileType,
  imageSrc,
  fallbackImageSrc,
  backgroundColor,
  ariaLabel,
  selected,
  disabled,
  photoEditable,
  hasCustomPhoto,
  photoBusy,
  onPhotoUpload,
  onPhotoRemove,
  onClick,
}: {
  name: string;
  profileType: "driver" | "team";
  imageSrc: string;
  fallbackImageSrc?: string;
  backgroundColor: string;
  ariaLabel: string;
  selected?: boolean;
  disabled?: boolean;
  photoEditable?: boolean;
  hasCustomPhoto?: boolean;
  photoBusy?: boolean;
  onPhotoUpload?: (file: File) => void;
  onPhotoRemove?: () => void;
  onClick: () => void;
}) {
  const fallbackImage =
    fallbackImageSrc ??
    (profileType === "driver" ? DRIVER_PROFILE_PLACEHOLDER : TEAM_LOGO_PLACEHOLDER);
  const [visibleImage, setVisibleImage] = useState(imageSrc);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => setVisibleImage(imageSrc), [imageSrc]);

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-pressed={selected}
        aria-label={ariaLabel}
        className={`relative aspect-square w-full min-w-0 overflow-hidden rounded-lg border border-white/20 text-left text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60 ${selected ? "ring-2 ring-primary" : ""}`}
        style={{ backgroundColor }}
      >
        <span
          className={`absolute inset-0 flex items-center justify-center ${profileType === "team" ? "pb-4" : ""}`}
        >
          <img
            src={visibleImage}
            alt=""
            draggable={false}
            onError={() => setVisibleImage(fallbackImage)}
            className={
              profileType === "driver"
                ? "h-full w-full object-contain"
                : "h-[62%] w-[62%] rounded-full bg-black/20 object-contain p-2"
            }
          />
        </span>
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/35 to-transparent"
        />
        <span className="absolute inset-x-[6%] bottom-[6%] truncate text-left font-mono text-[9px] font-black uppercase italic tracking-[0.08em] drop-shadow-[0_1px_3px_rgba(0,0,0,1)] sm:text-[10px]">
          {name.toUpperCase()}
        </span>
      </button>
      {photoEditable && (
        <>
          <button
            type="button"
            title={`Add or change ${name} photo`}
            aria-label={`Add or change ${name} photo`}
            disabled={photoBusy}
            onClick={() => fileInput.current?.click()}
            className="absolute right-1 top-1 z-10 grid size-8 place-items-center rounded-full border border-white/25 bg-black/75 text-white shadow hover:bg-black disabled:opacity-50"
          >
            <Camera className="size-4" aria-hidden="true" />
          </button>
          {hasCustomPhoto && onPhotoRemove && (
            <button
              type="button"
              title={`Remove custom ${name} photo`}
              aria-label={`Remove custom ${name} photo`}
              disabled={photoBusy}
              onClick={onPhotoRemove}
              className="absolute right-1 top-10 z-10 grid size-8 place-items-center rounded-full border border-white/25 bg-black/75 text-white shadow hover:bg-red-700 disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label={`Choose a photo for ${name}`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) onPhotoUpload?.(file);
              event.currentTarget.value = "";
            }}
          />
        </>
      )}
    </div>
  );
}
