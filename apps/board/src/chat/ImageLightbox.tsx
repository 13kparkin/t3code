import { X } from "lucide-react";
import { useCallback } from "react";
import { createPortal } from "react-dom";

/** Full-viewport overlay showing one chat image at natural aspect ratio until dismissed. */
export function ImageLightbox({
  src,
  alt,
  onClose,
}: {
  src: string;
  alt: string | undefined;
  onClose: () => void;
}) {
  const label = alt && alt.length > 0 ? alt : "Image preview";
  const bindEscape = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") onClose();
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    },
    [onClose],
  );

  return createPortal(
    <div
      ref={bindEscape}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-image-lightbox
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClose}
    >
      <button
        type="button"
        autoFocus
        aria-label="Close image"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        className="absolute top-4 right-4 inline-flex size-9 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-focus"
      >
        <X aria-hidden className="size-4" />
      </button>
      <img
        src={src}
        alt={alt ?? ""}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] max-w-[92vw] rounded object-contain shadow-panel"
      />
    </div>,
    document.body,
  );
}
