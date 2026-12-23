// Saving text to a file from the browser: a hand as JSON, a sentence
// as SVG, whatever else the page has made. No server round-trip — a
// Blob, an object URL, and a temporary anchor doing the clicking.

export interface DownloadTextOptions {
  /** MIME type. Guessed from the filename extension when omitted. */
  mimeType?: string;
  /** Alias for mimeType. */
  type?: string;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  json: 'application/json',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  xml: 'application/xml',
};

/** Strip anything that would make the filename a path, or a problem. */
function safeFilename(filename: string): string {
  const cleaned = filename
    .replace(/[/\\?%*:|"<>]/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/^\.+/, '')
    .trim();
  return cleaned === '' ? 'untype.txt' : cleaned;
}

function mimeFor(filename: string, requested?: string): string {
  const type = requested?.trim();
  if (type) {
    return type.includes('charset') || !/^(text\/|application\/json|image\/svg)/.test(type)
      ? type
      : `${type};charset=utf-8`;
  }
  const extension = /\.([a-zA-Z0-9]+)$/.exec(filename)?.[1]?.toLowerCase();
  const guessed = (extension && MIME_BY_EXTENSION[extension]) || 'text/plain';
  return `${guessed};charset=utf-8`;
}

/**
 * Download a Blob under the given filename. Browser-only: throws a
 * plain Error where there is no document (server rendering, tests),
 * rather than failing obscurely on a missing global.
 */
export function downloadBlob(filename: string, blob: Blob): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error('downloadBlob: downloads need a browser document');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeFilename(filename);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Revoking in the same tick can cancel the download in some
    // browsers; a second later is plenty and the Blob is small.
    if (typeof setTimeout === 'function') {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Download a string as a file.
 *
 *   downloadText('my-hand.json', exportHandJSON(hand));
 *   downloadText('sentence.svg', exportSVG(layout));
 *
 * The MIME type is guessed from the extension (.json, .svg, .txt,
 * .md, .csv, .html, .xml) and text types get a UTF-8 charset, so a
 * hand named with characters outside ASCII survives the trip. Pass a
 * third argument — a MIME string or { mimeType } — to override.
 */
export function downloadText(
  filename: string,
  text: string,
  mimeTypeOrOptions?: string | DownloadTextOptions,
): void {
  const requested =
    typeof mimeTypeOrOptions === 'string'
      ? mimeTypeOrOptions
      : (mimeTypeOrOptions?.mimeType ?? mimeTypeOrOptions?.type);
  const name = safeFilename(filename);
  const blob = new Blob([text], { type: mimeFor(name, requested) });
  downloadBlob(name, blob);
}
