// Characters that render as nothing but a model still reads: Unicode tags, bidi overrides and isolates, zero-width marks.
const HIDDEN = /[\u{E0000}-\u{E007F}‪-‮⁦-⁩​-‍⁠﻿]/gu;

/** Untrusted text without invisible characters; also drops ZWJ and ZWNJ, which joins some emoji and Persian or Indic words. */
export const stripHidden = (text: string): string => text.replace(HIDDEN, "");
