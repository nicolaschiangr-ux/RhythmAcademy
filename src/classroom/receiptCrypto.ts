import type {
  SubmissionPayload,
  SubmissionRecord,
} from '../contracts/classroomTypes';

/**
 * Ambiguity-free Base32-like alphabet (32 symbols; excludes I, O, 0, 1).
 * Must match backend/apps-script/CryptoReceipt.gs verbatim.
 */
export const RECEIPT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface ReceiptCanonicalFields {
  submission_id: string;
  assignment_id: string;
  course_id: string;
  student_email: string;
  attempt_number: number;
  total_score: number;
  centered_score: number;
  server_timestamp_iso: string;
}

const utf8Encoder = new TextEncoder();

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto API is not available in this runtime.');
  }
  return subtle;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function canonicalizeForJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForJson);
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeForJson(val);
    }
  }
  return sorted;
}

/**
 * Builds the canonical pipe-delimited string signed by HMAC-SHA256.
 * Matches docs/CLASSROOM_CLOUD_SPEC.md section 2 byte-for-byte.
 */
export function buildCanonicalReceiptPayload(fields: ReceiptCanonicalFields): string {
  return [
    'v3',
    fields.submission_id,
    fields.assignment_id,
    fields.course_id,
    fields.student_email.trim().toLowerCase(),
    String(fields.attempt_number),
    Number(fields.total_score).toFixed(2),
    Number(fields.centered_score).toFixed(2),
    fields.server_timestamp_iso,
  ].join('|');
}

/**
 * Computes lowercase 64-char hex HMAC-SHA256 signature via Web Crypto API.
 */
export async function computeHmacSha256Hex(
  payload: string,
  secret: string
): Promise<string> {
  const subtle = getSubtleCrypto();
  const key = await subtle.importKey(
    'raw',
    utf8Encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign('HMAC', key, utf8Encoder.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Computes lowercase 64-char hex SHA-256 digest via Web Crypto API.
 */
export async function computeSha256Hex(input: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const digest = await subtle.digest('SHA-256', utf8Encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Derives human-verifiable code RA-YYYY-XXXX-XXXX from the first 8 bytes of HMAC-SHA256.
 */
export function deriveReceiptCode(
  hmacHex: string,
  serverTimestampIso: string
): string {
  const normalizedHex = hmacHex.trim().toLowerCase();
  if (normalizedHex.length < 16 || !/^[0-9a-f]+$/.test(normalizedHex.slice(0, 16))) {
    throw new Error('Invalid HMAC hex provided to deriveReceiptCode.');
  }

  let year = '';
  const match = /^(\d{4})/.exec(serverTimestampIso.trim());
  if (match) {
    year = match[1];
  } else {
    const parsed = new Date(serverTimestampIso);
    year = Number.isNaN(parsed.getTime())
      ? String(new Date().getUTCFullYear())
      : String(parsed.getUTCFullYear());
  }

  let chars = '';
  for (let i = 0; i < 8; i++) {
    const byte = parseInt(normalizedHex.slice(i * 2, i * 2 + 2), 16);
    chars += RECEIPT_ALPHABET[byte % RECEIPT_ALPHABET.length];
  }

  return `RA-${year}-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

/**
 * Constant-time string comparison to avoid timing leaks on API keys and signatures.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = utf8Encoder.encode(a);
  const bytesB = utf8Encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bytesA.length ? bytesA[i] : 0;
    const byteB = i < bytesB.length ? bytesB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

/**
 * Verifies both HMAC signature and derived receipt code for a stored submission row.
 */
export async function verifyReceiptSignature(
  record: Pick<
    SubmissionRecord,
    | 'submission_id'
    | 'assignment_id'
    | 'course_id'
    | 'student_email'
    | 'attempt_number'
    | 'total_score'
    | 'centered_score'
    | 'server_timestamp_iso'
    | 'hmac_signature'
    | 'receipt_code'
  >,
  secret: string
): Promise<boolean> {
  if (!record.hmac_signature || !record.receipt_code || !secret) {
    return false;
  }
  const canonical = buildCanonicalReceiptPayload(record);
  const expectedHmac = await computeHmacSha256Hex(canonical, secret);
  const expectedCode = deriveReceiptCode(expectedHmac, record.server_timestamp_iso);
  return (
    constantTimeEqual(expectedHmac, record.hmac_signature.trim().toLowerCase()) &&
    constantTimeEqual(expectedCode, record.receipt_code.trim().toUpperCase())
  );
}

/**
 * Computes a deterministic SHA-256 hash over the canonical JSON of a SubmissionPayload.
 */
export async function computeIntegrityHash(
  payload: SubmissionPayload
): Promise<string> {
  const canonicalJson = JSON.stringify(canonicalizeForJson(payload));
  return computeSha256Hex(canonicalJson);
}

/**
 * Generates an idempotency UUIDv4 using Web Crypto randomUUID with a safe fallback.
 */
export function generateClientSubmissionUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Masks a student's full name to uppercase initials (e.g., "María González" -> "M. G.").
 */
export function maskStudentInitials(fullName: string): string {
  const tokens = fullName
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return 'E.';
  }
  return tokens
    .map((token) => {
      const firstChar = Array.from(token)[0] ?? '';
      return `${firstChar.toUpperCase()}.`;
    })
    .join(' ');
}
