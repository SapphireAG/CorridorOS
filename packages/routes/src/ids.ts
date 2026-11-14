import { canonicalJson, sha256Hex } from '@corridor/core';

/** Deterministic ids: same inputs, same id. No randomness. */
export const deterministicId = (prefix: string, parts: unknown): string =>
  `${prefix}_${sha256Hex(canonicalJson(parts)).slice(0, 16)}`;
