import crypto from 'crypto';
import { config } from '../utils/config.js';
import { readTable, writeTable, runSerialized } from '../storage/csvStore.js';
import { verifyQrToken } from './qrService.js';
import { logger } from '../utils/logger.js';

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

export async function getEnrichedSessions(dataDir = config.dataDir) {
  const [sessions, teachers, classes, subjects, roster, attendance] = await Promise.all([
    readTable('sessions', dataDir),
    readTable('teachers', dataDir),
    readTable('classes', dataDir),
    readTable('subjects', dataDir),
    readTable('session_roster', dataDir),
    readTable('attendance', dataDir),
  ]);

  const teacherMap = new Map(teachers.map((t) => [t.teacher_id, t]));
  const classMap = new Map(classes.map((c) => [c.class_id, c]));
  const subjectMap = new Map(subjects.map((s) => [s.subject_id, s]));

  return sessions
    .map((s) => {
      const sRoster = roster.filter((r) => r.session_id === s.session_id);
      const sAtt = attendance.filter((a) => a.session_id === s.session_id);
      const presentCount = sAtt.filter((a) => a.status === 'present').length;
      const absentCount = sAtt.filter((a) => a.status === 'absent').length;
      const totalExpected = sRoster.length > 0 ? sRoster.length : sAtt.length;
      const remainingCount = Math.max(0, totalExpected - presentCount);

      return {
        ...s,
        teacher_name: teacherMap.get(s.teacher_id)?.full_name || s.teacher_id,
        class_name: classMap.get(s.class_id)?.name || s.class_id,
        subject_name: subjectMap.get(s.subject_id)?.name || s.subject_id,
        subject_code: subjectMap.get(s.subject_id)?.code || '',
        total_enrolled: totalExpected,
        present_count: presentCount,
        absent_count: absentCount,
        remaining_count: remainingCount,
      };
    })
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
}

export async function getSessionDetails(sessionId, dataDir = config.dataDir) {
  const enrichedList = await getEnrichedSessions(dataDir);
  const session = enrichedList.find((s) => s.session_id === sessionId);
  if (!session) return null;

  const [roster, attendance, students] = await Promise.all([
    readTable('session_roster', dataDir),
    readTable('attendance', dataDir),
    readTable('students', dataDir),
  ]);

  const studentMap = new Map(students.map((st) => [st.student_id, st]));
  const sRoster = roster.filter((r) => r.session_id === sessionId);
  const sAtt = attendance.filter((a) => a.session_id === sessionId);
  const attByStudent = new Map(sAtt.map((a) => [a.student_id, a]));

  const entries = sRoster.map((r) => {
    const att = attByStudent.get(r.student_id);
    const st = studentMap.get(r.student_id);
    return {
      roster_id: r.roster_id,
      session_id: sessionId,
      student_id: r.student_id,
      roll_number: r.roll_number || st?.roll_number || '',
      student_name: r.student_name || st?.full_name || r.student_id,
      status: att ? att.status : session.status === 'active' ? 'pending' : 'absent',
      marked_at: att ? att.marked_at : '',
      method: att ? att.method : '',
      attendance_id: att ? att.attendance_id : '',
    };
  });

  entries.sort((a, b) => String(a.roll_number).localeCompare(String(b.roll_number), undefined, { numeric: true }));

  return {
    session,
    records: entries,
  };
}

export async function startAttendanceSession({ teacherId, classId, division, subjectId }, dataDir = config.dataDir) {
  return runSerialized(async () => {
    const [assignments, teachers, classes, subjects, enrollments, students, sessions] = await Promise.all([
      readTable('teaching_assignments', dataDir),
      readTable('teachers', dataDir),
      readTable('classes', dataDir),
      readTable('subjects', dataDir),
      readTable('enrollments', dataDir),
      readTable('students', dataDir),
      readTable('sessions', dataDir),
    ]);

    const teacher = teachers.find((t) => t.teacher_id === teacherId);
    if (!teacher || teacher.status !== 'active') {
      return { ok: false, status: 403, error: 'Teacher account is inactive or not found.' };
    }

    const cls = classes.find((c) => c.class_id === classId);
    if (!cls) {
      return { ok: false, status: 404, error: 'Selected class does not exist.' };
    }

    const subj = subjects.find((s) => s.subject_id === subjectId);
    if (!subj) {
      return { ok: false, status: 404, error: 'Selected subject does not exist.' };
    }

    const hasAssignment = assignments.some(
      (a) => a.teacher_id === teacherId && a.class_id === classId && a.subject_id === subjectId
    );
    if (!hasAssignment) {
      return {
        ok: false,
        status: 403,
        error: 'You are not assigned to teach this subject for the selected class and division.',
      };
    }

    const targetDivision = (division || cls.division || '').trim();
    if (cls.division && targetDivision && cls.division.toLowerCase() !== targetDivision.toLowerCase()) {
      return {
        ok: false,
        status: 400,
        error: `Selected division (${targetDivision}) does not match class division (${cls.division}).`,
      };
    }

    const existingActive = sessions.find(
      (s) => s.teacher_id === teacherId && s.status === 'active'
    );
    if (existingActive) {
      return {
        ok: false,
        status: 409,
        error: `You already have an active session (${existingActive.session_id}). End it before starting a new one.`,
        activeSessionId: existingActive.session_id,
      };
    }

    const nowIso = new Date().toISOString();
    const sessionId = makeId('sess');

    const enrolledStudentIds = new Set(
      enrollments
        .filter((e) => e.class_id === classId && e.subject_id === subjectId)
        .map((e) => e.student_id)
    );

    const eligibleStudents = students.filter((st) => {
      if (!enrolledStudentIds.has(st.student_id)) return false;
      if (st.class_id && st.class_id !== classId) return false;
      if (targetDivision && st.division && st.division.toLowerCase() !== targetDivision.toLowerCase()) {
        return false;
      }
      return st.status === 'active';
    });

    const newSession = {
      session_id: sessionId,
      teacher_id: teacherId,
      class_id: classId,
      division: targetDivision || cls.division || '',
      subject_id: subjectId,
      status: 'active',
      started_at: nowIso,
      ended_at: '',
      is_demo: 'false',
      demo_batch: '',
    };

    const newRosterRows = eligibleStudents.map((st) => ({
      roster_id: makeId('rost'),
      session_id: sessionId,
      student_id: st.student_id,
      roll_number: st.roll_number,
      student_name: st.full_name,
      is_demo: 'false',
      demo_batch: '',
    }));

    const existingRoster = await readTable('session_roster', dataDir);
    await writeTable('sessions', [...sessions, newSession], dataDir);
    await writeTable('session_roster', [...existingRoster, ...newRosterRows], dataDir);

    const details = await getSessionDetails(sessionId, dataDir);
    logger.info('Attendance session started', { sessionId, teacherId, classId, subjectId, rosterCount: newRosterRows.length });

    return {
      ok: true,
      status: 201,
      session: details.session,
      records: details.records,
    };
  });
}

export async function recordQrScan({ token, studentId }, dataDir = config.dataDir) {
  const nowMs = Date.now();
  const verification = verifyQrToken(token, nowMs);
  if (!verification.valid) {
    return {
      ok: false,
      status: 400,
      code: verification.code,
      error: verification.error,
    };
  }

  return runSerialized(async () => {
    const [sessions, roster, enrollments, attendance] = await Promise.all([
      readTable('sessions', dataDir),
      readTable('session_roster', dataDir),
      readTable('enrollments', dataDir),
      readTable('attendance', dataDir),
    ]);

    const session = sessions.find((s) => s.session_id === verification.sessionId);
    if (!session) {
      return {
        ok: false,
        status: 404,
        code: 'SESSION_NOT_FOUND',
        error: 'This session is no longer active.',
      };
    }

    if (session.status !== 'active') {
      return {
        ok: false,
        status: 409,
        code: 'SESSION_INACTIVE',
        error: 'This session is no longer active.',
      };
    }

    const isEnrolled = enrollments.some(
      (e) =>
        e.student_id === studentId &&
        e.class_id === session.class_id &&
        e.subject_id === session.subject_id
    );
    if (!isEnrolled) {
      return {
        ok: false,
        status: 403,
        code: 'NOT_ENROLLED',
        error: 'You are not enrolled in this subject.',
      };
    }

    const inRoster = roster.some(
      (r) => r.session_id === session.session_id && r.student_id === studentId
    );
    if (!inRoster) {
      return {
        ok: false,
        status: 403,
        code: 'NOT_IN_ROSTER',
        error: 'You are not enrolled in this subject.',
      };
    }

    const existingAtt = attendance.find(
      (a) => a.session_id === session.session_id && a.student_id === studentId
    );
    if (existingAtt) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_SCAN',
        error: 'Attendance has already been recorded.',
      };
    }

    const markedAt = new Date(nowMs).toISOString();
    const record = {
      attendance_id: makeId('att'),
      session_id: session.session_id,
      student_id: studentId,
      subject_id: session.subject_id,
      class_id: session.class_id,
      status: 'present',
      marked_at: markedAt,
      method: 'qr_scan',
      corrected_by: '',
      updated_at: markedAt,
      is_demo: 'false',
      demo_batch: '',
    };

    await writeTable('attendance', [...attendance, record], dataDir);
    const details = await getSessionDetails(session.session_id, dataDir);

    logger.info('Attendance marked via QR', {
      sessionId: session.session_id,
      studentId,
      attendanceId: record.attendance_id,
    });

    return {
      ok: true,
      status: 201,
      message: 'Attendance marked successfully.',
      record,
      session: details.session,
      records: details.records,
    };
  });
}

export async function endAttendanceSession({ sessionId, actorRole, actorTeacherId }, dataDir = config.dataDir) {
  return runSerialized(async () => {
    const [sessions, roster, attendance] = await Promise.all([
      readTable('sessions', dataDir),
      readTable('session_roster', dataDir),
      readTable('attendance', dataDir),
    ]);

    const idx = sessions.findIndex((s) => s.session_id === sessionId);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Attendance session not found.' };
    }

    const session = sessions[idx];
    if (actorRole === 'teacher' && session.teacher_id !== actorTeacherId) {
      return { ok: false, status: 403, error: 'You cannot end a session belonging to another teacher.' };
    }

    if (session.status !== 'active') {
      return { ok: false, status: 409, error: 'This session is already ended.' };
    }

    const endedAt = new Date().toISOString();
    sessions[idx] = {
      ...session,
      status: 'completed',
      ended_at: endedAt,
    };

    const sRoster = roster.filter((r) => r.session_id === sessionId);
    const recordedStudentIds = new Set(
      attendance.filter((a) => a.session_id === sessionId).map((a) => a.student_id)
    );

    const absentRecords = [];
    for (const r of sRoster) {
      if (!recordedStudentIds.has(r.student_id)) {
        absentRecords.push({
          attendance_id: makeId('att'),
          session_id: sessionId,
          student_id: r.student_id,
          subject_id: session.subject_id,
          class_id: session.class_id,
          status: 'absent',
          marked_at: endedAt,
          method: 'auto_absent',
          corrected_by: '',
          updated_at: endedAt,
          is_demo: session.is_demo || 'false',
          demo_batch: session.demo_batch || '',
        });
      }
    }

    await writeTable('sessions', sessions, dataDir);
    await writeTable('attendance', [...attendance, ...absentRecords], dataDir);

    const details = await getSessionDetails(sessionId, dataDir);
    logger.info('Attendance session ended; remaining students marked absent', {
      sessionId,
      autoAbsentCount: absentRecords.length,
    });

    return {
      ok: true,
      status: 200,
      autoAbsentCount: absentRecords.length,
      session: details.session,
      records: details.records,
    };
  });
}

export async function correctAttendanceRecord(
  { attendanceId, newStatus, reason, actorUserId, actorName },
  dataDir = config.dataDir
) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    return { ok: false, status: 400, error: 'A correction reason is required for audit logging.' };
  }
  if (!['present', 'absent'].includes(newStatus)) {
    return { ok: false, status: 400, error: 'Status must be either present or absent.' };
  }

  return runSerialized(async () => {
    const [attendance, auditLogs] = await Promise.all([
      readTable('attendance', dataDir),
      readTable('audit_logs', dataDir),
    ]);

    const idx = attendance.findIndex((a) => a.attendance_id === attendanceId);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Attendance record not found.' };
    }

    const current = attendance[idx];
    const previousValue = current.status;
    if (previousValue === newStatus) {
      return { ok: false, status: 400, error: `Attendance is already marked as ${newStatus}.` };
    }

    const nowIso = new Date().toISOString();
    attendance[idx] = {
      ...current,
      status: newStatus,
      method: current.method === 'qr_scan' ? 'qr_scan_corrected' : 'manual_correction',
      corrected_by: actorName || actorUserId,
      updated_at: nowIso,
    };

    const auditEntry = {
      audit_id: makeId('aud'),
      entity_type: 'attendance',
      record_id: attendanceId,
      field_name: 'status',
      previous_value: previousValue,
      new_value: newStatus,
      reason: cleanReason,
      actor_user_id: actorUserId,
      actor_name: actorName || actorUserId,
      timestamp: nowIso,
      is_demo: 'false',
      demo_batch: '',
    };

    await writeTable('attendance', attendance, dataDir);
    await writeTable('audit_logs', [...auditLogs, auditEntry], dataDir);

    const details = await getSessionDetails(current.session_id, dataDir);
    return {
      ok: true,
      status: 200,
      record: attendance[idx],
      auditLog: auditEntry,
      session: details?.session || null,
      records: details?.records || [],
    };
  });
}

export async function computeStudentAttendanceSummary(studentId, dataDir = config.dataDir) {
  const [students, classes, subjects, sessions, roster, attendance] = await Promise.all([
    readTable('students', dataDir),
    readTable('classes', dataDir),
    readTable('subjects', dataDir),
    readTable('sessions', dataDir),
    readTable('session_roster', dataDir),
    readTable('attendance', dataDir),
  ]);

  const student = students.find((s) => s.student_id === studentId);
  if (!student) return null;

  const classMap = new Map(classes.map((c) => [c.class_id, c]));
  const subjectMap = new Map(subjects.map((s) => [s.subject_id, s]));
  const sessionMap = new Map(sessions.map((s) => [s.session_id, s]));

  const attMap = new Map();
  for (const a of attendance) {
    if (a.student_id === studentId) {
      attMap.set(a.session_id, a);
    }
  }

  const relevantSessionIds = new Set();
  for (const r of roster) {
    if (r.student_id === studentId) relevantSessionIds.add(r.session_id);
  }
  for (const a of attendance) {
    if (a.student_id === studentId) relevantSessionIds.add(a.session_id);
  }

  const history = [];
  const perSubject = new Map();

  for (const sid of relevantSessionIds) {
    const sess = sessionMap.get(sid);
    if (!sess) continue;
    const att = attMap.get(sid);
    const subj = subjectMap.get(sess.subject_id);
    const subjName = subj ? subj.name : sess.subject_id;
    const subjCode = subj ? subj.code : '';

    let status = 'pending';
    if (att) {
      status = att.status;
    } else if (sess.status !== 'active') {
      status = 'absent';
    }

    history.push({
      attendance_id: att ? att.attendance_id : `pending_${sid}`,
      session_id: sid,
      date: sess.started_at,
      session_status: sess.status,
      subject_id: sess.subject_id,
      subject_name: subjName,
      subject_code: subjCode,
      class_id: sess.class_id,
      division: sess.division,
      status,
      marked_at: att ? att.marked_at : '',
    });

    if (!perSubject.has(sess.subject_id)) {
      perSubject.set(sess.subject_id, {
        subject_id: sess.subject_id,
        subject_name: subjName,
        subject_code: subjCode,
        total_classes: 0,
        attended: 0,
        missed: 0,
        percentage: 0,
      });
    }
    const bucket = perSubject.get(sess.subject_id);
    if (status === 'present' || status === 'absent') {
      bucket.total_classes += 1;
      if (status === 'present') bucket.attended += 1;
      if (status === 'absent') bucket.missed += 1;
    }
  }

  history.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const subjectBreakdown = Array.from(perSubject.values()).map((b) => ({
    ...b,
    percentage: b.total_classes > 0 ? Math.round((b.attended / b.total_classes) * 1000) / 10 : 0,
  }));

  const completedEntries = history.filter((h) => h.status === 'present' || h.status === 'absent');
  const totalConducted = completedEntries.length;
  const classesAttended = completedEntries.filter((h) => h.status === 'present').length;
  const classesMissed = completedEntries.filter((h) => h.status === 'absent').length;
  const overallPercentage =
    totalConducted > 0 ? Math.round((classesAttended / totalConducted) * 1000) / 10 : 0;

  const cls = classMap.get(student.class_id);

  return {
    profile: {
      ...student,
      class_name: cls ? cls.name : student.class_id,
      department: cls ? cls.department : '',
      semester: cls ? cls.semester : '',
    },
    summary: {
      overall_percentage: overallPercentage,
      total_classes_conducted: totalConducted,
      classes_attended: classesAttended,
      classes_missed: classesMissed,
    },
    subject_breakdown: subjectBreakdown,
    history,
  };
}

export async function computeManagementAnalytics(dataDir = config.dataDir) {
  const [students, teachers, classes, subjects, sessions, attendance, auditLogs] = await Promise.all([
    readTable('students', dataDir),
    readTable('teachers', dataDir),
    readTable('classes', dataDir),
    readTable('subjects', dataDir),
    readTable('sessions', dataDir),
    readTable('attendance', dataDir),
    readTable('audit_logs', dataDir),
  ]);

  const totalPresent = attendance.filter((a) => a.status === 'present').length;
  const totalAbsent = attendance.filter((a) => a.status === 'absent').length;
  const totalMarked = totalPresent + totalAbsent;
  const overallAttendancePercentage =
    totalMarked > 0 ? Math.round((totalPresent / totalMarked) * 1000) / 10 : 0;

  const subjectStatsMap = new Map();
  for (const subj of subjects) {
    subjectStatsMap.set(subj.subject_id, {
      subject_id: subj.subject_id,
      subject_name: subj.name,
      subject_code: subj.code,
      present: 0,
      absent: 0,
      total: 0,
      percentage: 0,
    });
  }

  const classStatsMap = new Map();
  for (const cls of classes) {
    const key = `${cls.class_id}__${cls.division}`;
    classStatsMap.set(key, {
      class_id: cls.class_id,
      class_name: cls.name,
      division: cls.division,
      present: 0,
      absent: 0,
      total: 0,
      percentage: 0,
    });
  }

  for (const a of attendance) {
    if (a.status !== 'present' && a.status !== 'absent') continue;
    if (subjectStatsMap.has(a.subject_id)) {
      const s = subjectStatsMap.get(a.subject_id);
      s.total += 1;
      if (a.status === 'present') s.present += 1;
      else s.absent += 1;
    }
    const cls = classes.find((c) => c.class_id === a.class_id);
    const cKey = `${a.class_id}__${cls ? cls.division : ''}`;
    if (classStatsMap.has(cKey)) {
      const c = classStatsMap.get(cKey);
      c.total += 1;
      if (a.status === 'present') c.present += 1;
      else c.absent += 1;
    }
  }

  const subjectAnalytics = Array.from(subjectStatsMap.values()).map((s) => ({
    ...s,
    percentage: s.total > 0 ? Math.round((s.present / s.total) * 1000) / 10 : 0,
  }));

  const classAnalytics = Array.from(classStatsMap.values()).map((c) => ({
    ...c,
    percentage: c.total > 0 ? Math.round((c.present / c.total) * 1000) / 10 : 0,
  }));

  const sessionMap = new Map(sessions.map((s) => [s.session_id, s]));
  const dateBucketMap = new Map();
  for (const a of attendance) {
    if (a.status !== 'present' && a.status !== 'absent') continue;
    const sess = sessionMap.get(a.session_id);
    const dateKey = (sess?.started_at || a.marked_at || '').slice(0, 10) || 'Unknown';
    if (!dateBucketMap.has(dateKey)) {
      dateBucketMap.set(dateKey, { date: dateKey, present: 0, absent: 0, total: 0, percentage: 0 });
    }
    const b = dateBucketMap.get(dateKey);
    b.total += 1;
    if (a.status === 'present') b.present += 1;
    else b.absent += 1;
  }

  const trends = Array.from(dateBucketMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((b) => ({
      ...b,
      percentage: b.total > 0 ? Math.round((b.present / b.total) * 1000) / 10 : 0,
    }));

  const enrichedSessions = await getEnrichedSessions(dataDir);
  const recentActivity = [
    ...enrichedSessions.slice(0, 6).map((s) => ({
      id: s.session_id,
      type: 'session',
      title: `${s.subject_name} (${s.class_name} - ${s.division})`,
      detail: `By ${s.teacher_name} • ${s.present_count} present, ${s.absent_count} absent • ${s.status}`,
      timestamp: s.ended_at || s.started_at,
    })),
    ...auditLogs.slice(-5).reverse().map((al) => ({
      id: al.audit_id,
      type: 'audit',
      title: `Attendance Correction (${al.previous_value} → ${al.new_value})`,
      detail: `By ${al.actor_name}: ${al.reason}`,
      timestamp: al.timestamp,
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 8);

  return {
    counts: {
      total_students: students.length,
      active_students: students.filter((s) => s.status === 'active').length,
      total_teachers: teachers.length,
      active_teachers: teachers.filter((t) => t.status === 'active').length,
      total_classes_divisions: classes.length,
      total_subjects: subjects.length,
      total_sessions: sessions.length,
      overall_attendance_percentage: overallAttendancePercentage,
    },
    subject_analytics: subjectAnalytics,
    class_analytics: classAnalytics,
    trends,
    recent_activity: recentActivity,
  };
}
