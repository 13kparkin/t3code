interface ComposerReceiver {
  readonly addFiles: (files: File[]) => void;
  readonly insertText: (text: string) => void;
}

const receivers: ComposerReceiver[] = [];

export function registerComposerReceiver(receiver: ComposerReceiver): () => void {
  receivers.push(receiver);
  return () => {
    const index = receivers.lastIndexOf(receiver);
    if (index >= 0) receivers.splice(index, 1);
  };
}

export function forwardFilesToComposer(files: File[]): boolean {
  const target = receivers.at(-1);
  if (target === undefined || files.length === 0) return false;
  target.addFiles(files);
  return true;
}

export function forwardTextToComposer(text: string): boolean {
  const target = receivers.at(-1);
  if (target === undefined || text.trim() === "") return false;
  target.insertText(text);
  return true;
}
