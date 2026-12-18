/**
 * Pins on review screenshots are numbered 1, 2, 3… per screenshot, in the order the comments were
 * posted, so the same number shows on the image and next to the comment.
 */
export function pinNumbers(
  comments: { id: string; pin: { screenshotId: string } | null }[],
): Map<string, number> {
  const next = new Map<string, number>();
  const out = new Map<string, number>();
  for (const c of comments) {
    if (!c.pin) continue;
    const n = (next.get(c.pin.screenshotId) ?? 0) + 1;
    next.set(c.pin.screenshotId, n);
    out.set(c.id, n);
  }
  return out;
}

/** A click position inside an element, as fractions of its size, clamped to 0–1. */
export function fractionWithin(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
) {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x: rect.width > 0 ? clamp((clientX - rect.left) / rect.width) : 0.5,
    y: rect.height > 0 ? clamp((clientY - rect.top) / rect.height) : 0.5,
  };
}

/** Where on the image, in words, for screen readers and the pin list ("top left"). */
export function describeSpot(x: number, y: number) {
  const v = y < 1 / 3 ? "top" : y < 2 / 3 ? "middle" : "bottom";
  const h = x < 1 / 3 ? "left" : x < 2 / 3 ? "centre" : "right";
  return v === "middle" && h === "centre" ? "centre" : `${v} ${h}`;
}
