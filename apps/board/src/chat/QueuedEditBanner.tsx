export function QueuedEditBanner({
  canSave,
  saving = false,
  onSave,
  onCancel,
}: {
  canSave: boolean;
  saving?: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      data-testid="editing-queued-banner"
      className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1 text-[11px] text-muted"
    >
      <span className="min-w-0 flex-1">Editing queued message</span>
      <button
        type="button"
        onClick={onSave}
        disabled={!canSave || saving}
        className="rounded px-1.5 py-0.5 text-fg hover:bg-hover disabled:opacity-50"
      >
        {saving ? "Saving" : "Save"}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={saving}
        className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg disabled:opacity-50"
      >
        Cancel
      </button>
    </div>
  );
}
