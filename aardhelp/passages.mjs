// Use identical character boundaries at build and query time.
export function passages(body) {
  const text = body
    .replace(/<(?:r|\d+,\d+,\d+)>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chunks = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 880, text.length);
    if (end < text.length) {
      const sentence = text.lastIndexOf(". ", end);
      end = sentence > start + 570 ? sentence + 1 : text.lastIndexOf(" ", end);
      if (end <= start) end = start + 880;
    }
    chunks.push(text.slice(start, end));
    if (end >= text.length) break;
    start = Math.max(start + 1, text.lastIndexOf(" ", end - 96) + 1, end - 128);
  }
  return chunks;
}
