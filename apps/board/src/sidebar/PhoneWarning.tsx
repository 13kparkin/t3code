import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";

import { settingsPageAtom } from "../settings/settingsPage";
import { phonesGetNothingAtom } from "../state/phonePush";
import { StatusLines } from "./StatusLines";

const TITLE = "Phones get no notifications";
const FIX = "Choose the service-account key in Settings, Phone.";
export const PHONE_WARNING = `${TITLE}. ${FIX}`;

export function PhoneWarning() {
  const registry = useContext(RegistryContext);
  if (!useAtomValue(phonesGetNothingAtom)) return null;
  return (
    <button
      type="button"
      data-testid="phone-warning"
      onClick={() => registry.set(settingsPageAtom, "phone")}
      className="flex min-w-0 flex-col rounded-sm text-left hover:text-fg"
    >
      <StatusLines dot="bg-amber-400" text={TITLE} detail={FIX} />
    </button>
  );
}
