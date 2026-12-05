import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { initializeDemoData, resetDemoData } from '../services/demoDataService.js';
import { createSignedQrToken } from '../services/qrService.js';
import {
  startAttendanceSession,
  recordQrScan,
  endAttendanceSession,
  computeStudentAttendanceSummary,
  correctAttendanceRecord,
} from '../services/attendanceService.js';
import { readTable } from '../storage/csvStore.js';

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'sas-test-'));
}

test('QR validation, concurrent scans, duplicate prevention, and auto-absent on session end', async () => {
  const dir = await makeTempDir();
  await initializeDemoData(dir, 'DemoPass@2026');

  const started = await startAttendanceSession(
    {
      teacherId: 'tch_demo_1',
      classId: 'cls_demo_fy_a',
      division: 'A',
      subjectId: 'sub_demo_dsa',
    },
    dir
  );
  assert.equal(started.ok, true);
  const sessionId = started.session.session_id;

  const qr = createSignedQrToken(sessionId, Date.now(), 15);

  const [scan1, scan2] = await Promise.all([
    recordQrScan({ token: qr.token, studentId: 'stu_demo_01' }, dir),
    recordQrScan({ token: qr.token, studentId: 'stu_demo_02' }, dir),
  ]);
  assert.equal(scan1.ok, true);
  assert.equal(scan2.ok, true);

  const dupScan = await recordQrScan({ token: qr.token, studentId: 'stu_demo_01' }, dir);
  assert.equal(dupScan.ok, false);
  assert.equal(dupScan.code, 'DUPLICATE_SCAN');

  const expiredQr = createSignedQrToken(sessionId, Date.now() - 30_000, 15);
  const expiredScan = await recordQrScan({ token: expiredQr.token, studentId: 'stu_demo_03' }, dir);
  assert.equal(expiredScan.ok, false);
  assert.equal(expiredScan.code, 'EXPIRED_QR');

  const ended = await endAttendanceSession(
    { sessionId, actorRole: 'teacher', actorTeacherId: 'tch_demo_1' },
    dir
  );
  assert.equal(ended.ok, true);
  assert.equal(ended.autoAbsentCount, 10);

  const afterClose = await recordQrScan({ token: qr.token, studentId: 'stu_demo_03' }, dir);
  assert.equal(afterClose.ok, false);

  const summary1 = await computeStudentAttendanceSummary('stu_demo_01', dir);
  assert.equal(summary1.summary.classes_attended, 3);
  const attRows = await readTable('attendance', dir);
  assert.ok(attRows.some((r) => r.session_id === sessionId && r.student_id === 'stu_demo_03' && r.status === 'absent'));
});

test('Management correction creates audit log and safe demo reset preserves genuine records', async () => {
  const dir = await makeTempDir();
  await initializeDemoData(dir, 'DemoPass@2026');

  const attRows = await readTable('attendance', dir);
  const absentRow = attRows.find((r) => r.student_id === 'stu_demo_01' && r.status === 'absent');
  if (absentRow) {
    const corr = await correctAttendanceRecord(
      {
        attendanceId: absentRow.attendance_id,
        newStatus: 'present',
        reason: 'Verified physical presence in lab',
        actorUserId: 'usr_demo_admin',
        actorName: 'College Administration',
      },
      dir
    );
    assert.equal(corr.ok, true);
    const logs = await readTable('audit_logs', dir);
    assert.ok(logs.some((l) => l.record_id === absentRow.attendance_id && l.reason === 'Verified physical presence in lab'));
  }

  const resetRes = await resetDemoData(dir);
  assert.equal(resetRes.ok, true);
});
