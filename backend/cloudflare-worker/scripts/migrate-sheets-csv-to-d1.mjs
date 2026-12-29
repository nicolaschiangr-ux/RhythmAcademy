#!/usr/bin/env node
/**
 * RhythmAcademy — Google Sheets CSV -> Cloudflare D1 (SQLite) Migration Script
 *
 * Pure Node.js ESM script (zero external dependencies).
 * Reads exported CSV tabs (`Courses.csv`, `Units.csv`, `Assignments.csv`,
 * `Students.csv`, `Submissions.csv`, `AuditLog.csv`) from an input directory
 * and emits a single idempotent SQL file (`INSERT OR IGNORE`) ordered to satisfy
 * foreign keys.
 *
 * Usage:
 *   node backend/cloudflare-worker/scripts/migrate-sheets-csv-to-d1.mjs \
 *     --input ./sheets-export \
 *     --output ./migration.sql
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Table import specs in strict FK dependency order. */
export const MIGRATION_TABLES = [
  {
    csvFile: 'Courses.csv',
    table: 'courses',
    columns: [
      'course_id',
      'name',
      'academic_year',
      'join_code',
      'teacher_email',
      'default_calibration_preset_json',
      'active',
      'created_at_iso',
    ],
    booleans: new Set(['active']),
    numbers: new Set(),
    nullable: new Set(),
  },
  {
    csvFile: 'Units.csv',
    table: 'units',
    columns: [
      'unit_id',
      'course_id',
      'order_index',
      'title',
      'description',
      'visible',
    ],
    booleans: new Set(['visible']),
    numbers: new Set(['order_index']),
    nullable: new Set(),
  },
  {
    csvFile: 'Assignments.csv',
    table: 'assignments',
    columns: [
      'assignment_id',
      'course_id',
      'unit_id',
      'title',
      'instructions',
      'pack_json',
      'role_mode',
      'locked_profile',
      'locked_tempo_pct',
      'max_attempts',
      'scoring_rule',
      'allow_listen_example',
      'allow_wait_mode',
      'allow_calibration_edit',
      'due_at_iso',
      'status',
    ],
    booleans: new Set([
      'allow_listen_example',
      'allow_wait_mode',
      'allow_calibration_edit',
    ]),
    numbers: new Set(['locked_tempo_pct', 'max_attempts']),
    nullable: new Set(['due_at_iso']),
  },
  {
    csvFile: 'Students.csv',
    table: 'students',
    columns: [
      'student_id',
      'course_id',
      'email',
      'full_name',
      'registered_at_iso',
    ],
    booleans: new Set(),
    numbers: new Set(),
    nullable: new Set(),
  },
  {
    csvFile: 'Submissions.csv',
    table: 'submissions',
    columns: [
      'submission_id',
      'client_submission_uuid',
      'receipt_code',
      'hmac_signature',
      'assignment_id',
      'course_id',
      'unit_id',
      'student_email',
      'student_name',
      'attempt_number',
      'total_score',
      'centered_score',
      'mean_offset_ms',
      'std_dev_ms',
      'tendency',
      'structural_error_count',
      'pitch_accuracy_pct',
      'weakest_measures_json',
      'summary_json',
      'client_app_version',
      'server_timestamp_iso',
      'email_status',
    ],
    booleans: new Set(),
    numbers: new Set([
      'attempt_number',
      'total_score',
      'centered_score',
      'mean_offset_ms',
      'std_dev_ms',
      'structural_error_count',
      'pitch_accuracy_pct',
    ]),
    nullable: new Set(['pitch_accuracy_pct']),
  },
  {
    csvFile: 'AuditLog.csv',
    table: 'audit_log',
    columns: [
      'log_id',
      'actor_role',
      'actor_id',
      'action',
      'target_id',
      'timestamp_iso',
      'detail',
    ],
    booleans: new Set(),
    numbers: new Set(),
    nullable: new Set(),
  },
];

/**
 * RFC 4180 CSV parser supporting UTF-8 BOM, quoted fields, escaped quotes (""),
 * and embedded newlines.
 *
 * @param {string} csvText
 * @returns {Array<Record<string, string>>}
 */
export function parseCsv(csvText) {
  const input = csvText.replace(/^\uFEFF/, '');
  const rows = [];
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((r) => r.some((cell) => cell.length > 0));
  if (nonEmptyRows.length === 0) return [];

  const headers = nonEmptyRows[0].map((h) => h.trim());
  const records = [];
  for (let i = 1; i < nonEmptyRows.length; i += 1) {
    const row = nonEmptyRows[i];
    const obj = {};
    for (let j = 0; j < headers.length; j += 1) {
      obj[headers[j]] = row[j] ?? '';
    }
    records.push(obj);
  }
  return records;
}

/**
 * Formats a JS value as a safe SQLite literal.
 * @param {string} raw
 * @param {string} col
 * @param {{ booleans: Set<string>, numbers: Set<string>, nullable: Set<string> }} spec
 * @returns {string}
 */
function toSqlLiteral(raw, col, spec) {
  const trimmed = String(raw ?? '').trim();

  if (spec.nullable.has(col) && trimmed === '') {
    return 'NULL';
  }
  if (spec.booleans.has(col)) {
    const norm = trimmed.toLowerCase();
    return norm === 'true' || norm === '1' || norm === 'yes' ? '1' : '0';
  }
  if (spec.numbers.has(col)) {
    if (trimmed === '') return spec.nullable.has(col) ? 'NULL' : '0';
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return spec.nullable.has(col) ? 'NULL' : '0';
    return String(num);
  }

  let value = String(raw ?? '');
  if (col === 'email' || col === 'student_email' || col === 'teacher_email') {
    value = value.trim().toLowerCase();
  } else if (col === 'join_code' || col === 'receipt_code') {
    value = value.trim().toUpperCase();
  }

  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Converts a map of CSV contents (keyed by CSV filename such as "Courses.csv")
 * into a D1-ready SQL migration script.
 *
 * @param {Record<string, string>} csvByFile
 * @returns {{ sql: string, counts: Record<string, number> }}
 */
export function generateMigrationSql(csvByFile) {
  const lines = [
    '-- RhythmAcademy Google Sheets CSV -> Cloudflare D1 Migration',
    `-- Generated: ${new Date().toISOString()}`,
    '-- Apply with: npx wrangler d1 execute rhythm-academy-classroom-db --remote --file=./migration.sql',
    '',
    'PRAGMA foreign_keys = ON;',
    '',
  ];

  const counts = {};

  for (const spec of MIGRATION_TABLES) {
    const rawCsv = csvByFile[spec.csvFile];
    if (!rawCsv) {
      counts[spec.table] = 0;
      lines.push(`-- Skipped ${spec.table} (${spec.csvFile} not provided)`);
      lines.push('');
      continue;
    }

    const rows = parseCsv(rawCsv);
    counts[spec.table] = rows.length;
    lines.push(`-- ${spec.table} (${rows.length} row(s) from ${spec.csvFile})`);

    const colList = spec.columns.join(', ');
    for (const row of rows) {
      const vals = spec.columns.map((col) =>
        toSqlLiteral(row[col] ?? '', col, spec)
      );
      lines.push(
        `INSERT OR IGNORE INTO ${spec.table} (${colList}) VALUES (${vals.join(', ')});`
      );
    }
    lines.push('');
  }

  return { sql: lines.join('\n'), counts };
}

function parseCliArgs(argv) {
  let inputDir = '';
  let outputFile = '';
  for (let i = 0; i < argv.length; i += 1) {
    if ((argv[i] === '--input' || argv[i] === '-i') && argv[i + 1]) {
      inputDir = argv[i + 1];
      i += 1;
    } else if ((argv[i] === '--output' || argv[i] === '-o') && argv[i + 1]) {
      outputFile = argv[i + 1];
      i += 1;
    }
  }
  return { inputDir, outputFile };
}

function main() {
  const { inputDir, outputFile } = parseCliArgs(process.argv.slice(2));
  if (!inputDir || !outputFile) {
    console.error(
      'Uso: node backend/cloudflare-worker/scripts/migrate-sheets-csv-to-d1.mjs --input <carpeta-csv> --output <archivo.sql>'
    );
    process.exit(1);
  }

  const resolvedInput = path.resolve(inputDir);
  if (!fs.existsSync(resolvedInput)) {
    console.error(`Error: no existe el directorio de entrada: ${resolvedInput}`);
    process.exit(1);
  }

  const csvByFile = {};
  for (const spec of MIGRATION_TABLES) {
    const candidate = path.join(resolvedInput, spec.csvFile);
    if (fs.existsSync(candidate)) {
      csvByFile[spec.csvFile] = fs.readFileSync(candidate, 'utf8');
    }
  }

  const { sql, counts } = generateMigrationSql(csvByFile);
  const resolvedOutput = path.resolve(outputFile);
  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  fs.writeFileSync(resolvedOutput, sql, 'utf8');

  console.log(`SQL de migración generado en: ${resolvedOutput}`);
  for (const [table, count] of Object.entries(counts)) {
    console.log(`  - ${table}: ${count} fila(s)`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
