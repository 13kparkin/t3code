import { useState } from "react";

import { CONSENT_LINE, SCREEN_CONSENT_LINE } from "./recorder";

export function CopyConsentLine({ screen, className }: { screen: boolean; className: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard
          .writeText(screen ? SCREEN_CONSENT_LINE : CONSENT_LINE)
          .then(() => setCopied(true))
      }
      className={className}
    >
      {copied ? "Copied" : "Copy consent line"}
    </button>
  );
}
