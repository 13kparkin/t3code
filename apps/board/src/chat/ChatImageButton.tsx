import { type ComponentProps, useRef, useState } from "react";

import { ImageLightbox } from "./ImageLightbox";

/** Chat image trigger that enlarges its source in `ImageLightbox` when clicked. */
export function ChatImageButton({
  src,
  alt,
  className,
  ...props
}: ComponentProps<"img"> & { src: string }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const label = alt && alt.length > 0 ? `Enlarge ${alt}` : "Enlarge image";
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        onClick={() => setOpen(true)}
        className="inline-block max-w-full cursor-zoom-in rounded-sm border-0 bg-transparent p-0 align-middle focus-visible:outline-2 focus-visible:outline-focus"
      >
        <img {...props} alt={alt} src={src} className={className} />
      </button>
      {open && <ImageLightbox src={src} alt={alt} onClose={close} />}
    </>
  );
}
