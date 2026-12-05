import { fullAccessWarning } from "../orchestrator/launch";

export function FullAccessNote({ driver }: { driver: string | undefined }) {
  const warning = driver === undefined ? null : fullAccessWarning(driver);
  return warning === null ? null : <p className="text-[11px] text-amber-300">{warning}</p>;
}
