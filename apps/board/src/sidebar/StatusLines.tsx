export function StatusLines({
  dot,
  text,
  detail,
}: {
  dot: string;
  text: string;
  detail?: string | undefined;
}) {
  return (
    <>
      <span className="flex items-center gap-2">
        <span className={`size-[7px] shrink-0 rounded-full ${dot}`} />
        {text}
      </span>
      {detail && <span className="pl-[15px] break-words text-faint">{detail}</span>}
    </>
  );
}
