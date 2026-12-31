/**
 * Keys and passwords: what they look like, and where they are in a text. The secret scan (what's about to leave for GitHub, the editor's
 * warnings) lets through what's only a placeholder or a test value. What goes to an AI is looked at more strictly, and a room's own `.env`
 * files say what else to look for: their values are hidden wherever they turn up (apps/api/src/ai/secret-shield.ts).
 */
import type { SecretFinding } from "./github.js";

/** Files that hold secrets by their name (.env, keys, saved sign-ins). */
export const isPrivateFile = (path: string): boolean => SETTINGS_FILE.test(path) || KEY_FILE.test(path);
const SETTINGS_FILE = /(^|\/)(\.env($|\.(?!example$|sample$|template$)[^/]*$)|\.envrc$|\.dev\.vars$|\.netrc$|\.pgpass$|\.git-credentials$|\.streamlit\/secrets\.toml$|\.aws\/credentials$)/i;
/** The whole of it is the secret. */
export const isKeyFile = (path: string): boolean => KEY_FILE.test(path);
const KEY_FILE = /\.(pem|key|p12|pfx|jks|keystore)$|(^|\/)id_(rsa|dsa|ed25519|ecdsa)$/i;

type Rule = {
  kind: string;
  pattern: RegExp;
  /** The capture group holding the secret (the whole match by default). */
  group?: number;
  /** Shown as it is in a finding (a private key's header). */
  plain?: boolean;
  /** Only in files whose name this matches. */
  files?: RegExp;
  /** Only values that look made up, not placeholders or words. */
  random?: boolean;
  /** Not in the secret scan: right to keep from an AI, too eager to stop a commit for. */
  strict?: boolean;
  /** Skip the match in the secret scan (a local database's URL). */
  skip?: (match: RegExpExecArray) => boolean;
};

/**
 * Every run of letters below has a longest length, or is gone through once: a file can be one word of a million letters, and this mustn't take a minute
 * over it. (`(?=run*?word)run+` is a run with that word in it. `run*word run*` tries every place it could be split.)
 */
const NAME = "(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|access[_-]?token|client[_-]?secret|private[_-]?key)";
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9_-]+)(?::\d+)?$/i;

/** Tokens that say whose they are by how they begin. */
const TOKENS: Array<[kind: string, pattern: string, strict?: true]> = [
  ["AWS access key ID", "\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b"],
  ["GitHub token", "\\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{60,255})\\b"],
  ["GitHub token", "\\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{30,}\\b", true],
  ["GitLab token", "\\bglpat-[A-Za-z0-9_-]{20,}\\b"],
  ["Slack token", "\\bxox[abeprs]-[A-Za-z0-9-]{10,}\\b"],
  ["Slack token", "\\bxapp-\\d-[A-Za-z0-9-]{20,}\\b"],
  ["Slack webhook", "https://hooks\\.slack\\.com/services/T[A-Z0-9]+/B[A-Z0-9]+/[A-Za-z0-9]{16,}"],
  ["Discord webhook", "https://(?:[a-z]+\\.)?discord(?:app)?\\.com/api/webhooks/\\d{15,}/[A-Za-z0-9_-]{40,}"],
  ["Telegram bot token", "\\b\\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])"],
  ["Stripe live key", "\\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\\b"],
  ["Stripe key", "\\b(?:(?:sk|rk)_test_[A-Za-z0-9]{20,}|whsec_[A-Za-z0-9]{24,})\\b", true],
  ["Google API key", "\\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])"],
  ["Google client secret", "\\bGOCSPX-[A-Za-z0-9_-]{28}(?![A-Za-z0-9_-])"],
  ["Anthropic API key", "\\bsk-ant-[a-z]+\\d{2}-[A-Za-z0-9_-]{80,}"],
  ["OpenAI API key", "\\bsk-(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|[A-Za-z0-9]{48}(?![A-Za-z0-9]))"],
  ["API key", "\\bsk-[A-Za-z0-9_-]{20,}", true],
  ["Hugging Face token", "\\bhf_[A-Za-z0-9]{34,}\\b"],
  ["Groq API key", "\\bgsk_[A-Za-z0-9]{48,}\\b"],
  ["Replicate token", "\\br8_[A-Za-z0-9]{37}\\b"],
  ["npm token", "\\bnpm_[A-Za-z0-9]{36}\\b"],
  ["PyPI token", "\\bpypi-AgE[A-Za-z0-9_-]{50,}"],
  ["SendGrid API key", "\\bSG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])"],
  ["DigitalOcean token", "\\bdo[opr]_v1_[a-f0-9]{64}\\b"],
  ["Shopify token", "\\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\\b"],
  ["Supabase key", "\\bsb(?:p_[a-f0-9]{40}|_secret_[A-Za-z0-9_-]{20,})\\b"],
  ["Databricks token", "\\bdapi[a-f0-9]{32}\\b"],
  ["Azure storage key", "\\bAccountKey=[A-Za-z0-9+/]{86}=="],
  ["CodeChatter token", "\\bcc(?:agent|scim)_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])"],
  ["Sign-in token", "\\beyJ[A-Za-z0-9_-]{10,1000}\\.eyJ[A-Za-z0-9_-]{10,8000}\\.[A-Za-z0-9_-]{10,1000}", true],
];

const RULES: Rule[] = [
  { kind: "Private key", pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g, plain: true },
  { kind: "Private key", pattern: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY[A-Z ]{0,10}-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY[A-Z ]{0,10}-----|$)/g, strict: true },
  { kind: "AWS secret access key", pattern: /aws_?secret_?access_?key["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/gi, group: 1 },
  ...TOKENS.map(([kind, pattern, strict]): Rule => ({ kind, pattern: new RegExp(pattern, "g"), ...(strict && { strict }) })),
  {
    kind: "Password in a database URL",
    pattern: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/[^\s:/@"'`]+:([^\s@"'`/]+)@([^\s/"'`?]+)/gi,
    group: 1,
    random: true,
    skip: (match) => LOCAL_HOST.test(match[2] ?? ""),
  },
  { kind: "Password in a URL", pattern: /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/"'`]{0,200}:([^\s@"'`/]{3,500})@/gi, group: 1, strict: true },
  { kind: "Sign-in header", pattern: /\b(?:bearer|basic)[ \t]+([A-Za-z0-9._~+/=-]{16,})/gi, group: 1, random: true, strict: true },
  {
    kind: "Secret in an .env file",
    pattern: /^[ \t]*(?:export[ \t]+)?(?=[A-Z0-9_]*?(?:SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|PRIVATE_KEY|ACCESS_KEY))[A-Z0-9_]+[ \t]*=[ \t]*["']?([^\s"']{8,})/gm,
    group: 1,
    files: /(?:^|\/)\.env(?:\.[^/]*)?$/,
    random: true,
  },
  {
    kind: "Hard-coded secret",
    pattern: new RegExp(`(?<![A-Za-z0-9_])[A-Za-z0-9_]{0,60}${NAME}[A-Za-z0-9_]{0,60}["']?\\s*(?::=|=>|[:=])\\s*["'\`]([^"'\`\\s]{12,})["'\`]`, "gi"),
    group: 1,
    random: true,
  },
  // Here the name ends in it: `password: "dragonfly"`, not `passwordLabel: "Password"`.
  { kind: "Password or key", pattern: new RegExp(`(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{0,60}${NAME}\\d{0,3}["']?\\s*(?::=|=>|[:=])\\s*["'\`]([^"'\`\\s]{6,})["'\`]`, "gi"), group: 1, strict: true },
  // As `env` prints them, or in a script or a Dockerfile.
  { kind: "Password or key", pattern: /\b[A-Z0-9_]*(?:SECRET(?:_KEY)?(?:_BASE)?|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_KEY|ACCESS_KEY)(?:_?\d{1,3})?=([^\s"'`;&|)]{6,})/g, group: 1, strict: true },
  { kind: "Password or key", pattern: /\b(?=[A-Z0-9_]*?(?:KEY|SECRET|TOKEN|PASS|PWD|CREDENTIAL|AUTH|DSN))[A-Z0-9_]+=([^\s"'`;&|)]{12,})/g, group: 1, random: true, strict: true },
  { kind: "Password or key", pattern: /(?<![A-Za-z0-9-])--?(?:password|passwd|token|secret|api-?key|access-?key)[= ]([^\s"'`;&|)]{6,})/gi, group: 1, strict: true },
  {
    kind: "Password or key",
    pattern: new RegExp(`^[ \\t]*(?:- )?[A-Za-z0-9_.-]{0,100}${NAME}[ \\t]*[:=][ \\t]*([^\\s"'#]{6,})[ \\t]*$`, "gim"),
    group: 1,
    files: /\.(ya?ml|toml|ini|cfg|conf|properties|tfvars)$/i,
    strict: true,
  },
];

const ALLOW_LINE = /gitleaks:allow|pragma: allowlist secret/;
const PLACEHOLDER = /^(?:x+|\*+|\.+|-+|_+)$|change[_-]?me|placeholder|your[_-]|<[^<>]*>|^\$|\$\{|\{\{|%[a-z(]|process\.env|os\.environ|getenv|env\(|dummy|sample|redacted|replace|insert|todo|secret_here|key_here|password_here/i;
/** What isn't a secret however strictly it's looked at. */
const NOT_ONE = /^(?:\$|<|\{\{|%[a-z(]|changeme|change-me|your[_-]|example|xxx|placeholder|dummy|fake|process\.env|os\.environ|\[removed)|^(?:\.{0,2}\/|https?:\/\/)[^@]*$/i;
/** A documentation or test value in a real token's shape: the docs' EXAMPLE, or a run like "abcdefg" or "1234567". */
const FAKE = /example|fake|x{8}|0123456|1234567|abcdefg/i;
/** Names, words and word-like values: "OPENAI_API_KEY", "development-only-not-secret", "codechatter123". */
const WORDS = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[a-z]+(?:[-_.][a-z]+)+$|^[A-Za-z][a-z]+[0-9]{0,4}[!?.]?$/;
/** Everyone's defaults and everyday words. Hiding them wherever they turn up would only spoil the text. */
const COMMON = new Set(
  ("admin administrator anonymous apikey application basic bearer boolean client cookie credentials database default development docker email example github gitlab google guest localhost " +
    "mariadb master minioadmin mongodb mysql null number object openai password password123 postgres postgresql private production public rabbitmq redis secret server session sqlite " +
    "staging string supabase system testing token undefined unknown username").split(" "),
);

/** Bits per character: a made-up key is high (over 3), a word or "aaaaaaaa" is low. */
function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** Looks made up: not a placeholder, mixed characters, and enough entropy for its length. */
function looksRandom(value: string): boolean {
  if (PLACEHOLDER.test(value) || WORDS.test(value)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((c) => c.test(value)).length;
  if (classes < 2) return false;
  return entropy(value) >= (value.length >= 20 ? 3.5 : 3);
}

/** The secret's ends, enough to recognise it and not enough to use it. */
export function maskSecret(secret: string): string {
  if (secret.length <= 8) return `${secret.slice(0, 1)}…`;
  if (secret.length <= 16) return `${secret.slice(0, 3)}…${secret.slice(-2)}`;
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

/** At most this many findings: enough to see what's wrong. */
export const MAX_FINDINGS = 50;

/** Every match of a rule that isn't let through, as a place in the text. */
function* matches(rule: Rule, text: string): Generator<{ start: number; end: number; secret: string; match: RegExpExecArray }> {
  // `d` says where each group is: a password can be the same as the word after it.
  const pattern = new RegExp(rule.pattern.source, `${rule.pattern.flags}d`);
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const secret = match[rule.group ?? 0];
    if (!secret || (rule.random && !looksRandom(secret))) continue;
    const [start, end] = match.indices![rule.group ?? 0]!;
    yield { start, end, secret, match };
  }
}

/** A finding, and where in its file it is. */
export type PlacedFinding = SecretFinding & { start: number; end: number };

/** The secrets in these files, in file order, at most MAX_FINDINGS. A secret repeated in a file counts once. */
export function placeSecrets(files: ReadonlyArray<{ path: string; content: string | null }>): PlacedFinding[] {
  const findings: PlacedFinding[] = [];
  for (const { path, content } of files) {
    if (!content || content.includes("\0")) continue;
    const lineStarts = [0];
    for (let at = content.indexOf("\n"); at !== -1; at = content.indexOf("\n", at + 1)) lineStarts.push(at + 1);
    const lineOf = (offset: number) => {
      let low = 0;
      let high = lineStarts.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (lineStarts[middle]! <= offset) low = middle;
        else high = middle - 1;
      }
      return low;
    };
    const seen = new Set<string>();
    const found: PlacedFinding[] = [];
    const covered: Array<[number, number]> = [];
    for (const rule of RULES) {
      if (rule.strict || (rule.files && !rule.files.test(path))) continue;
      for (const { start, end, secret, match } of matches(rule, content)) {
        // A token a more specific rule found already (a GitHub token in GITHUB_TOKEN=...).
        if (covered.some(([from, to]) => start < to && end > from)) continue;
        if ((!rule.plain && FAKE.test(secret)) || HIDDEN_MARK.test(secret) || rule.skip?.(match)) continue;
        const line = lineOf(start);
        const text = content.slice(lineStarts[line], (lineStarts[line + 1] ?? content.length + 1) - 1);
        if (ALLOW_LINE.test(text)) continue;
        covered.push([start, end]);
        if (seen.has(secret)) continue;
        seen.add(secret);
        found.push({ path, line: line + 1, kind: rule.kind, preview: rule.plain ? secret : maskSecret(secret), start, end });
      }
    }
    findings.push(...found.sort((a, b) => a.line - b.line));
    if (findings.length >= MAX_FINDINGS) return findings.slice(0, MAX_FINDINGS);
  }
  return findings;
}

export const scanSecrets = (files: ReadonlyArray<{ path: string; content: string | null }>): SecretFinding[] =>
  placeSecrets(files).map(({ path, line, kind, preview }) => ({ path, line, kind, preview }));

/** What stands in for a secret in what an AI is sent. The same secret always gets the same one in a room, so it can be put back. */
export const HIDDEN_PREFIX = "HIDDEN_SECRET_";
export const HIDDEN_MARK = /HIDDEN_SECRET_[0-9A-F]{8}/;

type Setting = { name: string | null; value: string; start: number; end: number };

/** A comment goes to the line's end, but not past a lone carriage return: what's after one may be a value. */
function withoutComment(said: string): string {
  const from = Math.max(0, ...["\r", "\u2028", "\u2029"].map((end) => said.lastIndexOf(end)));
  const at = said.slice(from).search(from ? /\s#/ : /(?:^|\s)#/);
  return (at === -1 ? said : said.slice(0, from + at)).trimEnd();
}

/** A settings file's values (`NAME=value`, quoted or not, over several lines or commented out), and any line that isn't one, which has no name. */
export function readSettings(text: string): Setting[] {
  const settings: Setting[] = [];
  const line = /[^\n]*(?:\n|$)/y;
  for (let at = 0; at < text.length; ) {
    line.lastIndex = at;
    const whole = line.exec(text)![0];
    const next = at + whole.length;
    const said = whole.trimEnd();
    const assigned = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*(?:=|:(?=[ \t]))[ \t]*/.exec(said) ?? /^[ \t]*#[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)=/.exec(said);
    if (!assigned) {
      // A heading ([default]) or a comment says nothing secret, or has a secret's shape.
      const body = said.trim();
      if (body && !body.startsWith("#") && !/^\[[^\]]*\]$/.test(body)) settings.push({ name: null, value: body, start: at + said.indexOf(body), end: at + said.length });
      at = next;
      continue;
    }
    const from = at + assigned[0].length;
    const quote = /^["'`]/.exec(text.slice(from, from + 1))?.[0];
    if (quote) {
      let close = from + 1;
      while (close < text.length && text[close] !== quote) close += text[close] === "\\" && quote === '"' ? 2 : 1;
      // A quote nobody closed is an apostrophe: the value is its line.
      const end = close < text.length ? close : at + said.length;
      settings.push({ name: assigned[1]!, value: text.slice(from + 1, end), start: from + 1, end });
      const rest = text.indexOf("\n", end);
      at = rest === -1 ? text.length : rest + 1;
      continue;
    }
    const value = withoutComment(said.slice(assigned[0].length));
    if (value) settings.push({ name: assigned[1]!, value, start: from, end: from + value.length });
    at = next;
  }
  return settings;
}

/** A name that says its value is a secret. */
export const isSecretName = (name: string): boolean => SECRET_NAME.test(name);
const SECRET_NAME = /(?:^|[_.-])(?:pass|passwd|password|passphrase|pwd|secrets?|tokens?|keys?|apikey|cred|creds|credentials?|salt|webhook|dsn|jwt|pin|pat)(?:$|[_.\d-])|(?:Password|Secret|Token|Key)$/i;
const PLAIN_WORD = /^(?:true|false|yes|no|on|off|null|nil|none|undefined|dev|development|prod|production|staging|test|testing|local|localhost|debug|info|warn|warning|error|trace|verbose|silent)$/i;

/** The parts of an address that are secret: its password, and anything in it that looks made up. Null if it isn't an address. */
function secretsInUrl(value: string): string[] | null {
  const parts = /^[a-z][a-z0-9+.-]*:\/\/(?:([^\s@/]*)@)?([^\s]*)$/i.exec(value);
  if (!parts) return null;
  const password = parts[1]?.includes(":") ? parts[1].slice(parts[1].indexOf(":") + 1) : "";
  const made = parts[2]!.split(/[/?&=#;,]/).slice(1).filter((part) => part.length >= 16 && /\d/.test(part) && looksRandom(part));
  return [password, ...made].filter(Boolean);
}

/** A setting that can't be a secret: on or off, a port, "production", an address without a password, another setting's name. */
function isPlainSetting({ name, value }: { name: string | null; value: string }): boolean {
  if (!value || PLAIN_WORD.test(value) || /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(value) || HIDDEN_MARK.test(value)) return true;
  if (/^\d{1,5}(\.\d{1,3})?$/.test(value) || /^(127|0)\.0\.0\.[01]$/.test(value)) return !(name && SECRET_NAME.test(name));
  return secretsInUrl(value)?.length === 0;
}

/** What a room's own settings files hold: what to hide wherever it turns up, and what to hide only next to its name. */
export type KnownSecrets = {
  /** The value, or a form of it, and its name. */
  values: ReadonlyMap<string, string>;
  named: ReadonlyMap<string, ReadonlySet<string>>;
};

const MOST_KNOWN = 4000;

const inUrl = (value: string): string => {
  try {
    return encodeURIComponent(value);
  } catch {
    return value;
  }
};

function base64(value: string): string {
  let bytes = "";
  for (const byte of new TextEncoder().encode(value)) bytes += String.fromCharCode(byte);
  return btoa(bytes).replace(/=+$/, "");
}

/** The secrets in a room's settings and key files, and any others it keeps, by name. */
export function knownSecrets(files: ReadonlyArray<{ path: string; text: string }>, others: ReadonlyArray<{ name: string; value: string }> = []): KnownSecrets {
  const known = { values: new Map<string, string>(), named: new Map<string, Set<string>>() };
  const add = (value: string, name: string) => {
    if (value.length < 6 || known.values.size >= MOST_KNOWN || COMMON.has(value.toLowerCase()) || PLAIN_WORD.test(value) || known.values.has(value)) return;
    known.values.set(value, name);
    for (const form of [inUrl(value), JSON.stringify(value).slice(1, -1), ...(value.length >= 8 ? [base64(value)] : [])]) {
      if (form !== value && !known.values.has(form)) known.values.set(form, name);
    }
  };
  for (const { name, value } of others) if (!isPlainSetting({ name, value })) add(value, name);
  for (const { path, text } of files) {
    const file = path.slice(path.lastIndexOf("/") + 1);
    if (isKeyFile(path)) {
      for (const line of text.split("\n")) if (line.trim().length >= 8 && !line.startsWith("-----")) add(line.trim(), file);
      continue;
    }
    for (const setting of readSettings(text)) {
      const { name, value } = setting;
      if (isPlainSetting(setting)) continue;
      if (!name) {
        add(value, file);
        continue;
      }
      if (!known.named.has(name)) known.named.set(name, new Set());
      known.named.get(name)!.add(value);
      const inside = secretsInUrl(value);
      if (inside) {
        add(value, name);
        for (const part of inside) add(part, name);
      } else if (SECRET_NAME.test(name) ? !/^\d{1,7}$/.test(value) : value.length >= 12 && /\d/.test(value) && !/\s|^\/|^[^@\s]+@[^@\s]+$/.test(value) && looksRandom(value)) add(value, name);
      // Somebody's key over several lines: any one of them, on its own.
      if (value.includes("\n")) for (const line of value.split("\n")) if (line.trim().length >= 24 && !line.startsWith("-----")) add(line.trim(), name);
    }
  }
  return known;
}

/** Whether a secret found by its shape or its name is one to look for on its own: "dragonfly" could be about dragonflies, but not a made-up one. */
export const isTellingSecret = (secret: string): boolean => secret.length >= 12 && !/\s/.test(secret) && looksRandom(secret);

/** Where a secret is, and what it's called: its name in `.env`, or what kind of thing it is. */
export type SecretPlace = { start: number; end: number; what: string };

const isWordy = (char: string | undefined) => char !== undefined && /[A-Za-z0-9_]/.test(char);
/** A piece of a value this long, cut off at the edge of a text, is still most of a secret. */
const CUT_OFF = 8;
const isTelling = (piece: string) => piece.length >= 12 || /\d/.test(piece);

/** Looking was stopped at its time: the text isn't known to be clean. */
export class TooMuchToLookThrough extends Error {}

function knownPlaces(text: string, known: KnownSecrets, tick: () => void): SecretPlace[] {
  const places: SecretPlace[] = [];
  // Every value has at least six letters.
  if (text.length < 6) return places;
  const [first, last] = [text.slice(0, CUT_OFF), text.slice(-CUT_OFF)];
  for (const [value, what] of known.values) {
    tick();
    for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + value.length)) {
      tick();
      const end = at + value.length;
      // A short one could be part of a longer word that has nothing to do with it.
      if (value.length < 16 && ((isWordy(value[0]) && isWordy(text[at - 1])) || (isWordy(value.at(-1)) && isWordy(text[end])))) continue;
      places.push({ start: at, end, what });
    }
    if (text.length < CUT_OFF) continue;
    // The text may begin with the value's end, wherever its first letters are in the value, or end with the value's beginning.
    for (let from = value.indexOf(first, 1); from !== -1; from = value.indexOf(first, from + 1)) {
      tick();
      const end = value.slice(from);
      if (text.startsWith(end) && !isWordy(text[end.length]) && isTelling(end)) places.push({ start: 0, end: end.length, what });
    }
    for (let at = value.indexOf(last); at !== -1 && at + CUT_OFF < value.length; at = value.indexOf(last, at + 1)) {
      tick();
      const start = value.slice(0, at + CUT_OFF), left = start.length;
      if (text.endsWith(start) && !isWordy(text[text.length - left - 1]) && isTelling(start)) places.push({ start: text.length - left, end: text.length, what });
    }
  }
  if (known.named.size > 0) {
    for (const match of text.matchAll(/(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_.-]{0,100})["']?[ \t]{0,20}[:=][ \t]{0,20}["'`]?/g)) {
      const at = match.index + match[0].length;
      for (const value of known.named.get(match[1]!) ?? []) {
        tick();
        if (text.startsWith(value, at)) places.push({ start: at, end: at + value.length, what: match[1]! });
      }
    }
  }
  return places;
}

/**
 * Everything in a text that an AI shouldn't see, in order and never overlapping. How long it takes depends on the room's own values as well as the text, so a
 * server gives it a time to stop at (`until`, by performance.now()): then it throws TooMuchToLookThrough, and the text isn't sent.
 */
export function secretPlaces(text: string, { path, known, until }: { path?: string | undefined; known?: KnownSecrets; until?: number | undefined } = {}): SecretPlace[] {
  if (!text) return [];
  let ticks = 0;
  const tick = () => {
    if (until !== undefined && (ticks++ & 63) === 0 && performance.now() > until) throw new TooMuchToLookThrough("There's too much here to look through for keys and passwords.");
  };
  const places: SecretPlace[] = [];
  if (path && isKeyFile(path)) places.push({ start: 0, end: text.length, what: path.slice(path.lastIndexOf("/") + 1) });
  else if (path && isPrivateFile(path)) {
    for (const setting of readSettings(text)) if (!isPlainSetting(setting)) places.push({ start: setting.start, end: setting.end, what: setting.name ?? path.slice(path.lastIndexOf("/") + 1) });
  }
  if (known) for (const place of knownPlaces(text, known, tick)) places.push(place);
  for (const rule of RULES) {
    if (rule.plain || (rule.files && !(path && rule.files.test(path)))) continue;
    for (const { start, end, secret } of matches(rule, text)) {
      tick();
      if (rule.group && (NOT_ONE.test(secret) || COMMON.has(secret.toLowerCase()) || PLAIN_WORD.test(secret) || WORDS_ONLY.test(secret) || /^\d{1,7}$/.test(secret))) continue;
      places.push({ start, end, what: rule.kind });
    }
  }
  places.sort((a, b) => a.start - b.start || b.end - a.end);
  const joined: SecretPlace[] = [];
  for (const place of places) {
    if (HIDDEN_MARK.test(text.slice(place.start, place.end))) continue;
    const last = joined.at(-1);
    if (last && place.start < last.end) last.end = Math.max(last.end, place.end);
    else joined.push({ ...place });
  }
  return joined;
}
/** A name or a type rather than a value: `password: "db.password"`, `apiKey="API_KEY"`. */
const WORDS_ONLY = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[a-z]+(?:[-_.][a-z]+)+$/;

/** The text with every secret swapped for what `mark` makes of it. */
export function swapSecrets(text: string, places: readonly SecretPlace[], mark: (secret: string, what: string) => string): string {
  let out = "";
  let at = 0;
  for (const { start, end, what } of places) {
    out += text.slice(at, start) + mark(text.slice(start, end), what);
    at = end;
  }
  return out + text.slice(at);
}

/** A piece of an address that's likely a key by itself: a webhook's, a bot's, a link's. Long, not a UUID, and not words as people name things. */
export const isKeyInPath = (piece: string): boolean => piece.length >= 20 && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(piece) && !/^[a-z-]+$/.test(piece);

export const REMOVED_SECRET = "[removed: looks like a secret]";
/** The same text with anything that looks like a secret taken out, where nothing has to be put back. */
export const redactSecrets = (text: string): string => swapSecrets(text, secretPlaces(text), () => REMOVED_SECRET);

/** A secret written in code, for a warning about it. `from` is the setting it's the value of, when the room's own .env has it. */
export type CodeSecret = { start: number; end: number; kind: string; preview: string; from: string | null };

/** Whether a value the room keeps is one to warn about in code: not a password that's an ordinary word, unless it's the whole of a string. */
function isWrittenOut(text: string, value: string, at: number): boolean {
  if (value.length < 8 || NOT_ONE.test(value) || COMMON.has(value.toLowerCase())) return false;
  const quoted = /["'`]/.test(text[at - 1] ?? "") && text[at + value.length] === text[at - 1];
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return quoted && (secretsInUrl(value) ?? []).some((part) => !COMMON.has(part.toLowerCase()));
  return isTellingSecret(value) || (quoted && !WORDS_ONLY.test(value));
}

/** The keys in a file that isn't one for keeping them: what the scan before a push finds, and what the room's .env has, written out again. */
export function secretsInCode(path: string, text: string, known?: KnownSecrets): CodeSecret[] {
  if (isPrivateFile(path)) return [];
  const found: CodeSecret[] = placeSecrets([{ path, content: text }]).map(({ start, end, kind, preview }) => ({ start, end, kind, preview, from: null }));
  for (const [value, name] of known?.values ?? []) {
    const at = text.indexOf(value);
    if (at === -1 || !isWrittenOut(text, value, at)) continue;
    const [from, to] = [text.lastIndexOf("\n", at) + 1, text.indexOf("\n", at)];
    if (ALLOW_LINE.test(text.slice(from, to === -1 ? undefined : to))) continue;
    const same = found.find((one) => one.start < at + value.length && one.end > at);
    if (same) same.from ??= name;
    else found.push({ start: at, end: at + value.length, kind: "Hard-coded secret", preview: maskSecret(value), from: name });
  }
  return found.sort((a, b) => a.start - b.start).slice(0, MAX_FINDINGS);
}

/** What to ask somebody about before they send it to other people: a real key's shape, or a value the room's .env has. A word after "password:" isn't enough. */
export const secretsToPeople = (text: string, known: KnownSecrets): SecretPlace[] =>
  secretPlaces(text, { known }).filter(({ start, end, what }) => {
    const secret = text.slice(start, end);
    return !/^(?:Password or key|Hard-coded secret|Password in a URL|Sign-in header)$/.test(what) || isTellingSecret(secret);
  });
