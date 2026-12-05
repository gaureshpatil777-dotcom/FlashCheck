import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

export const SCHEMAS = {
  auth_users: ['user_id', 'username', 'password_hash', 'role', 'linked_id', 'is_active', 'is_demo', 'demo_batch', 'created_at', 'updated_at'],
  students: ['student_id', 'roll_number', 'full_name', 'email', 'class_id', 'division', 'status', 'is_demo', 'demo_batch', 'created_at', 'updated_at'],
  teachers: ['teacher_id', 'employee_code', 'full_name', 'email', 'department', 'status', 'is_demo', 'demo_batch', 'created_at', 'updated_at'],
  classes: ['class_id', 'name', 'department', 'semester', 'division', 'is_demo', 'demo_batch', 'created_at'],
  subjects: ['subject_id', 'code', 'name', 'class_id', 'credits', 'is_demo', 'demo_batch', 'created_at'],
  teaching_assignments: ['assignment_id', 'teacher_id', 'class_id', 'subject_id', 'is_demo', 'demo_batch', 'created_at'],
  enrollments: ['enrollment_id', 'student_id', 'class_id', 'subject_id', 'enrolled_at', 'is_demo', 'demo_batch'],
  sessions: ['session_id', 'teacher_id', 'class_id', 'division', 'subject_id', 'status', 'started_at', 'ended_at', 'is_demo', 'demo_batch'],
  session_roster: ['roster_id', 'session_id', 'student_id', 'roll_number', 'student_name', 'is_demo', 'demo_batch'],
  attendance: ['attendance_id', 'session_id', 'student_id', 'subject_id', 'class_id', 'status', 'marked_at', 'method', 'corrected_by', 'updated_at', 'is_demo', 'demo_batch'],
  audit_logs: ['audit_id', 'entity_type', 'record_id', 'field_name', 'previous_value', 'new_value', 'reason', 'actor_user_id', 'actor_name', 'timestamp', 'is_demo', 'demo_batch'],
};

class WriteQueue {
  constructor() {
    this.tail = Promise.resolve();
  }

  enqueue(fn) {
    const run = this.tail.then(() => fn(), () => fn());
    this.tail = run.catch(() => {});
    return run;
  }
}

const globalQueue = new WriteQueue();

export function getFilePath(tableName, dataDir = config.dataDir) {
  if (!SCHEMAS[tableName]) {
    throw new Error(`Unknown CSV table: ${tableName}`);
  }
  return path.join(dataDir, `${tableName}.csv`);
}

export async function ensureDataFiles(dataDir = config.dataDir) {
  await fsp.mkdir(dataDir, { recursive: true });
  for (const [table, headers] of Object.entries(SCHEMAS)) {
    const filePath = getFilePath(table, dataDir);
    if (!fs.existsSync(filePath)) {
      const headerLine = stringify([headers]);
      await fsp.writeFile(filePath, headerLine, 'utf8');
      logger.info(`Initialized missing CSV file: ${table}.csv`);
    }
  }
}

export async function readTable(tableName, dataDir = config.dataDir) {
  const headers = SCHEMAS[tableName];
  if (!headers) {
    throw new Error(`Unknown table: ${tableName}`);
  }
  await ensureDataFiles(dataDir);
  const filePath = getFilePath(tableName, dataDir);
  let raw;
  try {
    raw = await fsp.readFile(filePath, 'utf8');
  } catch (err) {
    logger.error(`Failed reading CSV table ${tableName}`, { error: err.message });
    throw new Error(`Storage read error for ${tableName}.csv: ${err.message}`);
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }

  try {
    const records = parse(raw, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    });
    if (!Array.isArray(records)) {
      throw new Error('Parsed CSV did not produce an array');
    }
    return records;
  } catch (err) {
    logger.error(`Malformed CSV detected in ${tableName}.csv`, { error: err.message });
    const malErr = new Error(`Malformed CSV data in ${tableName}.csv: ${err.message}`);
    malErr.code = 'MALFORMED_CSV';
    throw malErr;
  }
}

export async function writeTable(tableName, rows, dataDir = config.dataDir) {
  const headers = SCHEMAS[tableName];
  if (!headers) {
    throw new Error(`Unknown table: ${tableName}`);
  }
  if (!Array.isArray(rows)) {
    throw new Error(`Rows for ${tableName} must be an array`);
  }

  return globalQueue.enqueue(async () => {
    await ensureDataFiles(dataDir);
    const filePath = getFilePath(tableName, dataDir);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;

    const normalizedRows = rows.map((row) => {
      const out = {};
      for (const h of headers) {
        out[h] = row[h] !== undefined && row[h] !== null ? String(row[h]) : '';
      }
      return out;
    });

    const csvContent = stringify(normalizedRows, {
      header: true,
      columns: headers,
    });

    try {
      await fsp.writeFile(tmpPath, csvContent, 'utf8');
      await fsp.rename(tmpPath, filePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) await fsp.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
      logger.error(`Failed writing CSV table ${tableName}`, { error: err.message });
      const writeErr = new Error(`Failed persisting ${tableName}.csv: ${err.message}`);
      writeErr.code = 'CSV_WRITE_FAILED';
      throw writeErr;
    }
  });
}

export function runSerialized(fn) {
  return globalQueue.enqueue(fn);
}

export function exportRowsToCsv(headers, rows) {
  return stringify(rows, {
    header: true,
    columns: headers,
  });
}
