// untype — handwriting into a living typeface.
//
// Teach it your hand, variant by variant, then set sentences in it:
// every occurrence of a letter is a different sample of yours, timed
// and pressured the way you wrote it. This entry point is the whole
// public surface; everything else is an implementation detail.

import { downloadBlob, downloadText } from './exporters/download.js';
import { HAND_FORMAT, exportHandJSON, parseHand } from './exporters/json.js';
import { escapeXmlAttribute, escapeXmlText, exportGlyphSVG, exportSVG } from './exporters/svg.js';

export type {
  GlyphVariant,
  Hand,
  LayoutGlyph,
  Point,
  SentenceLayout,
  Stroke,
  StrokePoint,
} from './core/types.js';

export { addVariant, coverage, createHand, starterHand, STARTER_CHARS } from './core/hand.js';

export {
  boundsOfStrokes,
  cumulativeLengths,
  distance,
  lerpPoint,
  normalizeGlyph,
  pointsOf,
  resampleStroke,
  smoothStroke,
  strokeLength,
  velocityProfile,
} from './core/stroke.js';
export type { Bounds, NormalizeOptions, SmoothOptions, VelocitySample } from './core/stroke.js';

export { createVariantSelector, hashSeed, rngFromSeed, VariantSelector } from './core/select.js';
export type { SelectorOptions } from './core/select.js';

export { layoutSentence, transformStrokes } from './core/layout.js';
export type {
  ConnectionStroke,
  LayoutLine,
  LayoutOptions,
  PlacedGlyph,
  SentenceLayoutResult,
} from './core/layout.js';

export { partialStroke, writeOnTimeline } from './core/animate.js';
export type {
  PartialStroke,
  TimelineFrame,
  TimelineOptions,
  TimelineSegment,
  WriteOnTimeline,
} from './core/animate.js';

export { downloadBlob, downloadText, HAND_FORMAT, exportHandJSON, parseHand };
export { escapeXmlAttribute, escapeXmlText, exportGlyphSVG, exportSVG };
export type { DownloadTextOptions } from './exporters/download.js';
export type { HandFormat } from './exporters/json.js';
export type {
  GlyphPointLike,
  GlyphStrokeLike,
  GlyphVariantLike,
  SvgExportOptions,
} from './exporters/svg.js';

/**
 * The file-writing half of the library, as one namespace: a hand as
 * JSON and back, a sentence or a single glyph as SVG, and the
 * browser download helpers to save them with. The same functions are
 * also exported individually above.
 */
export const exporters = {
  exportHandJSON,
  parseHand,
  exportSVG,
  exportGlyphSVG,
  downloadText,
  downloadBlob,
  HAND_FORMAT,
  escapeXmlText,
  escapeXmlAttribute,
} as const;
