import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useContext, useState } from "react";

import type { PhoneKeyState } from "../connection/engineState";
import { phoneLastSendAtom, registeredPhonesAtom, sendTestPush } from "../state/phonePush";
import { buttonClass } from "./controls/buttonClass";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";

const bridge = window.board?.phonePush;

/** Read again each time the page opens, so a key file fixed on disk shows as fixed. */
const phoneKeyAtom = Atom.writable(
  (get): PhoneKeyState | null => {
    void bridge?.key().then((key) => get.setSelf(key));
    return null;
  },
  (context, next: PhoneKeyState | null) => context.setSelf(next),
).pipe(Atom.withLabel("phone-key"));

/** The FCM key, the phones that turned notifications on, and a test send. */
export function PhoneNotifications() {
  const registry = useContext(RegistryContext);
  const key = useAtomValue(phoneKeyAtom);
  const phones = useAtomValue(registeredPhonesAtom);
  const last = useAtomValue(phoneLastSendAtom);
  const [sending, setSending] = useState(false);

  if (bridge === undefined) return null;
  const pick = async () => registry.set(phoneKeyAtom, await bridge.pickKey());
  const test = async () => {
    setSending(true);
    await sendTestPush(registry);
    setSending(false);
  };

  return (
    <SettingsSection
      title="Notifications"
      note="The board notifies phones of merge cards, questions, other For you items, and agents that finish or fail, while this app runs."
    >
      <SettingsRow
        title="Service-account key"
        description={
          key === null
            ? "Reading the key setting."
            : key.path === null
              ? "Choose the Firebase service-account JSON. It stays on this PC, in this app's main process."
              : key.path
        }
        control={
          <button type="button" onClick={() => void pick()} className={buttonClass}>
            Choose file
          </button>
        }
      >
        {key?.problem != null && (
          <p role="alert" className="text-xs break-words text-red-400">
            {key.problem}
          </p>
        )}
      </SettingsRow>
      {phones === null ? (
        <p className="px-3 py-2.5 text-faint">Reading the registered phones.</p>
      ) : phones instanceof Error ? (
        <p role="alert" className="px-3 py-2.5 break-words text-red-400">
          The registered phones could not be read: {phones.message}
        </p>
      ) : phones.length === 0 ? (
        <p className="px-3 py-2.5 text-faint">
          No phone has turned notifications on. Turn them on in the phone's Settings tab.
        </p>
      ) : (
        phones.map((phone) => (
          <SettingsRow
            key={phone.deviceId}
            title={phone.name}
            description={`Registered ${new Date(phone.updatedAt).toLocaleString()}`}
          />
        ))
      )}
      <SettingsRow
        title="Send test"
        description={
          last === null
            ? "Sends one test notification to every registered phone."
            : `${new Date(last.at).toLocaleTimeString()} ${last.text}`
        }
        control={
          <button
            type="button"
            disabled={sending}
            onClick={() => void test()}
            className={buttonClass}
          >
            {sending ? "Sending…" : "Send test"}
          </button>
        }
      />
    </SettingsSection>
  );
}
