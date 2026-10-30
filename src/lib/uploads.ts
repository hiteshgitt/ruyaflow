/** Bug attachments: screenshots and PDFs only. SVG/HTML are refused — they can carry script. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_UPLOAD = 5;

export const ATTACHMENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

export const ATTACHMENT_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.pdf";

const startsWith = (b: Uint8Array, sig: readonly number[], offset = 0) =>
  b.length >= offset + sig.length && sig.every((v, i) => b[offset + i] === v);

/**
 * Identify a file by its leading bytes, ignoring the name and the browser-claimed type.
 * Returns null for anything that isn't an allowed type.
 */
export function sniffAttachmentType(b: Uint8Array): AttachmentType | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8))
    return "image/webp";
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

/** A display-safe file name: no path parts or control characters, bounded length. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"]/g, "")
    .trim()
    .slice(0, 120);
  return cleaned || "attachment";
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Project documents (plans, briefs, sitemaps): PDFs, images and Office files. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.gif,.docx,.xlsx,.pptx";

const OFFICE_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;
export type DocumentType = AttachmentType | (typeof OFFICE_TYPES)[keyof typeof OFFICE_TYPES];

/**
 * Like sniffAttachmentType, plus Office Open XML files. Those are zip archives, so the bytes
 * must be a zip *and* the extension must name the format; macro-enabled variants are refused.
 */
export function sniffDocumentType(b: Uint8Array, fileName: string): DocumentType | null {
  const known = sniffAttachmentType(b);
  if (known) return known;
  if (!startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return null;
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  return ext in OFFICE_TYPES ? OFFICE_TYPES[ext as keyof typeof OFFICE_TYPES] : null;
}

/** Office files download instead of rendering; only images and PDFs open inline. */
export const opensInline = (contentType: string) =>
  (ATTACHMENT_TYPES as readonly string[]).includes(contentType);
