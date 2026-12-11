// Account policy numbers shared by the API (which enforces them) and the web app (which states
// them to the user and pre-checks input), so the two can never disagree (D-074).

/** A login code is this many Western digits. */
export const LOGIN_CODE_LENGTH = 8;

/** Password length, in code points after NFKC normalisation. */
export const PASSWORD_LIMITS = { minCodePoints: 8, maxCodePoints: 128 } as const;

/** A run of this many identical or sequential digits in a password is refused. */
export const DIGIT_RUN_LENGTH = 6;
