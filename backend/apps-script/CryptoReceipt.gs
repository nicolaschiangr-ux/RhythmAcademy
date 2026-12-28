/**
 * RhythmAcademy Classroom Cloud v3.0 — Cryptographic Receipt Protocol
 *
 * Byte-for-byte compatible with src/classroom/receiptCrypto.ts and
 * docs/CLASSROOM_CLOUD_SPEC.md section 2.
 */

const RECEIPT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Builds the canonical pipe-delimited string signed by HMAC-SHA256.
 *
 * Format:
 * v3|{submission_id}|{assignment_id}|{course_id}|{student_email.trim().toLowerCase()}|{attempt_number}|{Number(total_score).toFixed(2)}|{Number(centered_score).toFixed(2)}|{server_timestamp_iso}
 *
 * @param {Object} fields
 * @returns {string}
 */
function buildCanonicalReceiptPayload_(fields) {
  const email = String(fields.student_email || '').trim().toLowerCase();
  const totalScore = Number(fields.total_score).toFixed(2);
  const centeredScore = Number(fields.centered_score).toFixed(2);

  return [
    'v3',
    String(fields.submission_id || ''),
    String(fields.assignment_id || ''),
    String(fields.course_id || ''),
    email,
    String(fields.attempt_number),
    totalScore,
    centeredScore,
    String(fields.server_timestamp_iso || ''),
  ].join('|');
}

/**
 * Computes HMAC-SHA256 and returns a lowercase 64-character hex string.
 * Converts signed Apps Script bytes (-128..127) to unsigned (0..255).
 *
 * @param {string} payload
 * @param {string} secret
 * @returns {string}
 */
function computeHmacHex_(payload, secret) {
  const rawBytes = Utilities.computeHmacSha256Signature(
    String(payload),
    String(secret),
    Utilities.Charset.UTF_8
  );

  let hex = '';
  for (let i = 0; i < rawBytes.length; i += 1) {
    const unsigned = (rawBytes[i] + 256) % 256;
    hex += unsigned.toString(16).padStart(2, '0');
  }
  return hex.toLowerCase();
}

/**
 * Derives a human-readable verification code `RA-YYYY-XXXX-XXXX` from the
 * first 8 bytes of `hmacHex` mapped modulo 32 onto `RECEIPT_ALPHABET`.
 *
 * @param {string} hmacHex
 * @param {string} serverTimestampIso
 * @returns {string}
 */
function generateReceiptCode_(hmacHex, serverTimestampIso) {
  const normalizedHex = String(hmacHex || '').trim().toLowerCase();
  if (normalizedHex.length < 16 || !/^[0-9a-f]+$/.test(normalizedHex.slice(0, 16))) {
    throw new Error('hmacHex inválido para generar el código de recibo.');
  }

  const isoStr = String(serverTimestampIso || '').trim();
  const yearMatch = /^(\d{4})/.exec(isoStr);
  const year = yearMatch ? yearMatch[1] : String(new Date().getUTCFullYear());

  let chars = '';
  for (let i = 0; i < 8; i += 1) {
    const byteVal = parseInt(normalizedHex.slice(i * 2, i * 2 + 2), 16);
    chars += RECEIPT_ALPHABET.charAt(byteVal % 32);
  }

  return 'RA-' + year + '-' + chars.slice(0, 4) + '-' + chars.slice(4, 8);
}

/**
 * Constant-time string comparison to reduce timing side-channel leaks.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function constantTimeEqual_(a, b) {
  const strA = String(a === null || a === undefined ? '' : a);
  const strB = String(b === null || b === undefined ? '' : b);
  const maxLen = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;

  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < strA.length ? strA.charCodeAt(i) : 0;
    const codeB = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }

  return diff === 0;
}

/**
 * Recomputes and verifies a submission row's HMAC-SHA256 signature.
 *
 * @param {Object} rowObj
 * @param {string} secret
 * @returns {boolean}
 */
function verifySubmissionSignature_(rowObj, secret) {
  if (!rowObj || !secret) return false;
  const storedSig = String(rowObj.hmac_signature || '').trim().toLowerCase();
  if (!storedSig) return false;

  const payload = buildCanonicalReceiptPayload_(rowObj);
  const expectedSig = computeHmacHex_(payload, secret);
  return constantTimeEqual_(expectedSig, storedSig);
}

/**
 * Masks a student's full name to initials only (e.g., "María González" -> "M. G.")
 * for privacy-safe public receipt verification.
 *
 * @param {string} fullName
 * @returns {string}
 */
function maskStudentInitials_(fullName) {
  const cleaned = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'N. N.';

  const parts = cleaned.split(' ').filter(function (part) {
    return part.length > 0;
  });

  if (parts.length === 0) return 'N. N.';

  const initials = parts.map(function (part) {
    return part.charAt(0).toUpperCase() + '.';
  });

  return initials.join(' ');
}
