import type { ExportFile } from '@tabular-studio/engine-client';

/** Turns a file made by the engine into bytes. */
export function fileBytes(file: ExportFile): Uint8Array {
  if (file.encoding === 'text') return new TextEncoder().encode(file.content);
  const binary = atob(file.content);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Saves a file on this computer through the browser's own download. Nothing is sent anywhere. */
export function saveFile(file: ExportFile): void {
  const blob = new Blob([fileBytes(file) as BlobPart], { type: file.mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function saveText(name: string, content: string, mime = 'text/plain'): void {
  saveFile({ name, mime, encoding: 'text', content });
}

/** A name that is safe as a file name, from the project name. */
export function fileStem(name: string): string {
  const stem = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return stem || 'model';
}
