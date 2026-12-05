import { config } from '../utils/config.js';
import { readTable, writeTable, runSerialized, ensureDataFiles } from '../storage/csvStore.js';
import { hashPassword } from './authService.js';
import { logger } from '../utils/logger.js';

export const DEMO_BATCH_ID = 'demo_batch_2026_v1';

export async function getDemoStatus(dataDir = config.dataDir) {
  await ensureDataFiles(dataDir);
  const [students, teachers, classes, subjects, sessions, attendance, users] = await Promise.all([
    readTable('students', dataDir),
    readTable('teachers', dataDir),
    readTable('classes', dataDir),
    readTable('subjects', dataDir),
    readTable('sessions', dataDir),
    readTable('attendance', dataDir),
    readTable('auth_users', dataDir),
  ]);

  const demoStudents = students.filter((r) => r.is_demo === 'true').length;
  const genuineStudents = students.filter((r) => r.is_demo !== 'true').length;
  const demoSessions = sessions.filter((r) => r.is_demo === 'true').length;
  const genuineSessions = sessions.filter((r) => r.is_demo !== 'true').length;
  const demoAttendance = attendance.filter((r) => r.is_demo === 'true').length;
  const genuineAttendance = attendance.filter((r) => r.is_demo !== 'true').length;

  return {
    initialized: demoStudents > 0 || demoSessions > 0 || users.some((u) => u.is_demo === 'true'),
    demo_batch: DEMO_BATCH_ID,
    demo_counts: {
      students: demoStudents,
      teachers: teachers.filter((r) => r.is_demo === 'true').length,
      classes: classes.filter((r) => r.is_demo === 'true').length,
      subjects: subjects.filter((r) => r.is_demo === 'true').length,
      sessions: demoSessions,
      attendance: demoAttendance,
    },
    genuine_counts: {
      students: genuineStudents,
      teachers: teachers.filter((r) => r.is_demo !== 'true').length,
      classes: classes.filter((r) => r.is_demo !== 'true').length,
      subjects: subjects.filter((r) => r.is_demo !== 'true').length,
      sessions: genuineSessions,
      attendance: genuineAttendance,
    },
  };
}

export async function initializeDemoData(dataDir = config.dataDir, defaultPassword = config.demoDefaultPassword) {
  return runSerialized(async () => {
    await ensureDataFiles(dataDir);
    const [
      users,
      students,
      teachers,
      classes,
      subjects,
      assignments,
      enrollments,
      sessions,
      roster,
      attendance,
      auditLogs,
    ] = await Promise.all([
      readTable('auth_users', dataDir),
      readTable('students', dataDir),
      readTable('teachers', dataDir),
      readTable('classes', dataDir),
      readTable('subjects', dataDir),
      readTable('teaching_assignments', dataDir),
      readTable('enrollments', dataDir),
      readTable('sessions', dataDir),
      readTable('session_roster', dataDir),
      readTable('attendance', dataDir),
      readTable('audit_logs', dataDir),
    ]);

    const now = '2026-10-15T09:00:00.000Z';
    const passwordHash = await hashPassword(defaultPassword);

    const demoClasses = [
      { class_id: 'cls_demo_fy_a', name: 'FY B.Tech CSE', department: 'Computer Science & Engineering', semester: '1', division: 'A', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
      { class_id: 'cls_demo_fy_b', name: 'FY B.Tech CSE', department: 'Computer Science & Engineering', semester: '1', division: 'B', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
    ];

    const demoSubjects = [
      { subject_id: 'sub_demo_dsa', code: 'CS101', name: 'Data Structures & Algorithms', class_id: 'cls_demo_fy_a', credits: '4', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
      { subject_id: 'sub_demo_web', code: 'CS102', name: 'Full-Stack Web Engineering', class_id: 'cls_demo_fy_a', credits: '3', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
      { subject_id: 'sub_demo_net', code: 'CS103', name: 'Computer Networks & Security', class_id: 'cls_demo_fy_b', credits: '4', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
    ];

    const demoTeachers = [
      { teacher_id: 'tch_demo_1', employee_code: 'FAC101', full_name: 'Prof. Vikram Kulkarni', email: 'vikram.kulkarni@college.edu', department: 'Computer Science & Engineering', status: 'active', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now, updated_at: now },
      { teacher_id: 'tch_demo_2', employee_code: 'FAC102', full_name: 'Prof. Ananya Deshmukh', email: 'ananya.deshmukh@college.edu', department: 'Computer Science & Engineering', status: 'active', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now, updated_at: now },
    ];

    // 20 fictional students: first 12 in Div A (including first 3 with login accounts), next 8 in Div B
    const studentNames = [
      ['Aarav Sharma', 'aarav.sharma@college.edu', 'cls_demo_fy_a', 'A'],
      ['Riya Patil', 'riya.patil@college.edu', 'cls_demo_fy_a', 'A'],
      ['Kabir Joshi', 'kabir.joshi@college.edu', 'cls_demo_fy_a', 'A'],
      ['Sneha Nair', 'sneha.nair@college.edu', 'cls_demo_fy_a', 'A'],
      ['Aditya Verma', 'aditya.verma@college.edu', 'cls_demo_fy_a', 'A'],
      ['Meera Iyer', 'meera.iyer@college.edu', 'cls_demo_fy_a', 'A'],
      ['Rohan Kulkarni', 'rohan.kulkarni@college.edu', 'cls_demo_fy_a', 'A'],
      ['Anushka Menon', 'anushka.menon@college.edu', 'cls_demo_fy_a', 'A'],
      ['Devansh Gupta', 'devansh.gupta@college.edu', 'cls_demo_fy_a', 'A'],
      ['Tanvi Gokhale', 'tanvi.gokhale@college.edu', 'cls_demo_fy_a', 'A'],
      ['Siddharth Rao', 'siddharth.rao@college.edu', 'cls_demo_fy_a', 'A'],
      ['Ishita Chatterjee', 'ishita.chatterjee@college.edu', 'cls_demo_fy_a', 'A'],
      ['Pranav Bhosale', 'pranav.bhosale@college.edu', 'cls_demo_fy_b', 'B'],
      ['Nandini Kale', 'nandini.kale@college.edu', 'cls_demo_fy_b', 'B'],
      ['Yashwant Pawar', 'yashwant.pawar@college.edu', 'cls_demo_fy_b', 'B'],
      ['Diya Pillai', 'diya.pillai@college.edu', 'cls_demo_fy_b', 'B'],
      ['Harshvardhan More', 'harsh.more@college.edu', 'cls_demo_fy_b', 'B'],
      ['Kavya Hegde', 'kavya.hegde@college.edu', 'cls_demo_fy_b', 'B'],
      ['Omkar Shinde', 'omkar.shinde@college.edu', 'cls_demo_fy_b', 'B'],
      ['Pooja Chavan', 'pooja.chavan@college.edu', 'cls_demo_fy_b', 'B'],
    ];

    const demoStudents = studentNames.map(([fullName, email, classId, div], idx) => {
      const num = idx + 1;
      const roll = `${div === 'A' ? 'CSE-A' : 'CSE-B'}-${String(num).padStart(2, '0')}`;
      return {
        student_id: `stu_demo_${String(num).padStart(2, '0')}`,
        roll_number: roll,
        full_name: fullName,
        email,
        class_id: classId,
        division: div,
        status: 'active',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      };
    });

    const demoUsers = [
      {
        user_id: 'usr_demo_admin',
        username: 'admin',
        password_hash: passwordHash,
        role: 'management',
        linked_id: 'mgmt_01',
        is_active: 'true',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: 'usr_demo_teacher1',
        username: 'teacher1',
        password_hash: passwordHash,
        role: 'teacher',
        linked_id: 'tch_demo_1',
        is_active: 'true',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: 'usr_demo_teacher2',
        username: 'teacher2',
        password_hash: passwordHash,
        role: 'teacher',
        linked_id: 'tch_demo_2',
        is_active: 'true',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: 'usr_demo_student1',
        username: 'student1',
        password_hash: passwordHash,
        role: 'student',
        linked_id: 'stu_demo_01',
        is_active: 'true',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: 'usr_demo_student2',
        username: 'student2',
        password_hash: passwordHash,
        role: 'student',
        linked_id: 'stu_demo_02',
        is_active: 'true',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: 'usr_demo_student3',
        username: 'student3',
        password_hash: passwordHash,
        role: 'student',
        linked_id: 'stu_demo_03',
        is_active: 'true',
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
        created_at: now,
        updated_at: now,
      },
    ];

    const demoAssignments = [
      { assignment_id: 'asg_demo_1', teacher_id: 'tch_demo_1', class_id: 'cls_demo_fy_a', subject_id: 'sub_demo_dsa', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
      { assignment_id: 'asg_demo_2', teacher_id: 'tch_demo_1', class_id: 'cls_demo_fy_a', subject_id: 'sub_demo_web', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
      { assignment_id: 'asg_demo_3', teacher_id: 'tch_demo_2', class_id: 'cls_demo_fy_b', subject_id: 'sub_demo_net', is_demo: 'true', demo_batch: DEMO_BATCH_ID, created_at: now },
    ];

    const demoEnrollments = [];
    for (const st of demoStudents) {
      if (st.class_id === 'cls_demo_fy_a') {
        demoEnrollments.push({
          enrollment_id: `enr_${st.student_id}_dsa`,
          student_id: st.student_id,
          class_id: 'cls_demo_fy_a',
          subject_id: 'sub_demo_dsa',
          enrolled_at: now,
          is_demo: 'true',
          demo_batch: DEMO_BATCH_ID,
        });
        demoEnrollments.push({
          enrollment_id: `enr_${st.student_id}_web`,
          student_id: st.student_id,
          class_id: 'cls_demo_fy_a',
          subject_id: 'sub_demo_web',
          enrolled_at: now,
          is_demo: 'true',
          demo_batch: DEMO_BATCH_ID,
        });
      } else {
        demoEnrollments.push({
          enrollment_id: `enr_${st.student_id}_net`,
          student_id: st.student_id,
          class_id: 'cls_demo_fy_b',
          subject_id: 'sub_demo_net',
          enrolled_at: now,
          is_demo: 'true',
          demo_batch: DEMO_BATCH_ID,
        });
      }
    }

    const historicalSessionDefs = [
      {
        session_id: 'sess_demo_01',
        teacher_id: 'tch_demo_1',
        class_id: 'cls_demo_fy_a',
        division: 'A',
        subject_id: 'sub_demo_dsa',
        started_at: '2026-11-18T09:00:00.000Z',
        ended_at: '2026-11-18T09:55:00.000Z',
        rosterStudents: demoStudents.filter((s) => s.class_id === 'cls_demo_fy_a'),
        absentIndices: [3, 8],
      },
      {
        session_id: 'sess_demo_02',
        teacher_id: 'tch_demo_1',
        class_id: 'cls_demo_fy_a',
        division: 'A',
        subject_id: 'sub_demo_web',
        started_at: '2026-11-19T11:00:00.000Z',
        ended_at: '2026-11-19T11:50:00.000Z',
        rosterStudents: demoStudents.filter((s) => s.class_id === 'cls_demo_fy_a'),
        absentIndices: [2, 6],
      },
      {
        session_id: 'sess_demo_03',
        teacher_id: 'tch_demo_1',
        class_id: 'cls_demo_fy_a',
        division: 'A',
        subject_id: 'sub_demo_dsa',
        started_at: '2026-11-21T09:00:00.000Z',
        ended_at: '2026-11-21T09:50:00.000Z',
        rosterStudents: demoStudents.filter((s) => s.class_id === 'cls_demo_fy_a'),
        absentIndices: [5],
      },
      {
        session_id: 'sess_demo_04',
        teacher_id: 'tch_demo_2',
        class_id: 'cls_demo_fy_b',
        division: 'B',
        subject_id: 'sub_demo_net',
        started_at: '2026-11-20T10:00:00.000Z',
        ended_at: '2026-11-20T10:55:00.000Z',
        rosterStudents: demoStudents.filter((s) => s.class_id === 'cls_demo_fy_b'),
        absentIndices: [13, 17],
      },
      {
        session_id: 'sess_demo_05',
        teacher_id: 'tch_demo_2',
        class_id: 'cls_demo_fy_b',
        division: 'B',
        subject_id: 'sub_demo_net',
        started_at: '2026-11-22T10:00:00.000Z',
        ended_at: '2026-11-22T10:50:00.000Z',
        rosterStudents: demoStudents.filter((s) => s.class_id === 'cls_demo_fy_b'),
        absentIndices: [15],
      },
    ];

    const demoSessions = [];
    const demoRoster = [];
    const demoAttendance = [];

    for (const hs of historicalSessionDefs) {
      demoSessions.push({
        session_id: hs.session_id,
        teacher_id: hs.teacher_id,
        class_id: hs.class_id,
        division: hs.division,
        subject_id: hs.subject_id,
        status: 'completed',
        started_at: hs.started_at,
        ended_at: hs.ended_at,
        is_demo: 'true',
        demo_batch: DEMO_BATCH_ID,
      });

      const absentStudentIds = new Set(hs.absentIndices.map((i) => demoStudents[i]?.student_id).filter(Boolean));
      for (const st of hs.rosterStudents) {
        demoRoster.push({
          roster_id: `rost_${hs.session_id}_${st.student_id}`,
          session_id: hs.session_id,
          student_id: st.student_id,
          roll_number: st.roll_number,
          student_name: st.full_name,
          is_demo: 'true',
          demo_batch: DEMO_BATCH_ID,
        });

        const isAbsent = absentStudentIds.has(st.student_id);
        demoAttendance.push({
          attendance_id: `att_${hs.session_id}_${st.student_id}`,
          session_id: hs.session_id,
          student_id: st.student_id,
          subject_id: hs.subject_id,
          class_id: hs.class_id,
          status: isAbsent ? 'absent' : 'present',
          marked_at: isAbsent ? hs.ended_at : hs.started_at,
          method: isAbsent ? 'auto_absent' : 'qr_scan',
          corrected_by: '',
          updated_at: isAbsent ? hs.ended_at : hs.started_at,
          is_demo: 'true',
          demo_batch: DEMO_BATCH_ID,
        });
      }
    }

    function mergeById(existingRows, incomingRows, idKey) {
      const existingIds = new Set(existingRows.map((r) => r[idKey]));
      const toAdd = incomingRows.filter((r) => !existingIds.has(r[idKey]));
      return { merged: [...existingRows, ...toAdd], addedCount: toAdd.length };
    }

    const uRes = mergeById(users, demoUsers, 'user_id');
    const stRes = mergeById(students, demoStudents, 'student_id');
    const tcRes = mergeById(teachers, demoTeachers, 'teacher_id');
    const clRes = mergeById(classes, demoClasses, 'class_id');
    const sbRes = mergeById(subjects, demoSubjects, 'subject_id');
    const asRes = mergeById(assignments, demoAssignments, 'assignment_id');
    const enRes = mergeById(enrollments, demoEnrollments, 'enrollment_id');
    const seRes = mergeById(sessions, demoSessions, 'session_id');
    const roRes = mergeById(roster, demoRoster, 'roster_id');
    const atRes = mergeById(attendance, demoAttendance, 'attendance_id');

    await Promise.all([
      writeTable('auth_users', uRes.merged, dataDir),
      writeTable('students', stRes.merged, dataDir),
      writeTable('teachers', tcRes.merged, dataDir),
      writeTable('classes', clRes.merged, dataDir),
      writeTable('subjects', sbRes.merged, dataDir),
      writeTable('teaching_assignments', asRes.merged, dataDir),
      writeTable('enrollments', enRes.merged, dataDir),
      writeTable('sessions', seRes.merged, dataDir),
      writeTable('session_roster', roRes.merged, dataDir),
      writeTable('attendance', atRes.merged, dataDir),
      writeTable('audit_logs', auditLogs, dataDir),
    ]);

    const addedTotal =
      uRes.addedCount +
      stRes.addedCount +
      tcRes.addedCount +
      clRes.addedCount +
      sbRes.addedCount +
      asRes.addedCount +
      enRes.addedCount +
      seRes.addedCount +
      roRes.addedCount +
      atRes.addedCount;

    logger.info('Demo data initialization completed', { addedTotal, batch: DEMO_BATCH_ID });

    return {
      ok: true,
      idempotent: addedTotal === 0,
      added_counts: {
        users: uRes.addedCount,
        students: stRes.addedCount,
        teachers: tcRes.addedCount,
        classes: clRes.addedCount,
        subjects: sbRes.addedCount,
        assignments: asRes.addedCount,
        enrollments: enRes.addedCount,
        sessions: seRes.addedCount,
        roster: roRes.addedCount,
        attendance: atRes.addedCount,
      },
      status: await getDemoStatus(dataDir),
    };
  });
}

export async function previewDemoReset(dataDir = config.dataDir) {
  const [users, students, teachers, classes, subjects, assignments, enrollments, sessions, roster, attendance, auditLogs] =
    await Promise.all([
      readTable('auth_users', dataDir),
      readTable('students', dataDir),
      readTable('teachers', dataDir),
      readTable('classes', dataDir),
      readTable('subjects', dataDir),
      readTable('teaching_assignments', dataDir),
      readTable('enrollments', dataDir),
      readTable('sessions', dataDir),
      readTable('session_roster', dataDir),
      readTable('attendance', dataDir),
      readTable('audit_logs', dataDir),
    ]);

  const genuineStudentIds = new Set(students.filter((s) => s.is_demo !== 'true').map((s) => s.student_id));
  const genuineTeacherIds = new Set(teachers.filter((t) => t.is_demo !== 'true').map((t) => t.teacher_id));
  const genuineClassIds = new Set(classes.filter((c) => c.is_demo !== 'true').map((c) => c.class_id));
  const genuineSubjectIds = new Set(subjects.filter((s) => s.is_demo !== 'true').map((s) => s.subject_id));

  // Preserve demo entities referenced by genuine records so referential integrity is preserved
  const neededClassIds = new Set(genuineClassIds);
  for (const s of students) if (s.is_demo !== 'true' && s.class_id) neededClassIds.add(s.class_id);
  for (const sub of subjects) if (sub.is_demo !== 'true' && sub.class_id) neededClassIds.add(sub.class_id);
  for (const sess of sessions) if (sess.is_demo !== 'true' && sess.class_id) neededClassIds.add(sess.class_id);

  const neededSubjectIds = new Set(genuineSubjectIds);
  for (const e of enrollments) if (e.is_demo !== 'true' && e.subject_id) neededSubjectIds.add(e.subject_id);
  for (const a of assignments) if (a.is_demo !== 'true' && a.subject_id) neededSubjectIds.add(a.subject_id);
  for (const sess of sessions) if (sess.is_demo !== 'true' && sess.subject_id) neededSubjectIds.add(sess.subject_id);

  const neededTeacherIds = new Set(genuineTeacherIds);
  for (const a of assignments) if (a.is_demo !== 'true' && a.teacher_id) neededTeacherIds.add(a.teacher_id);
  for (const sess of sessions) if (sess.is_demo !== 'true' && sess.teacher_id) neededTeacherIds.add(sess.teacher_id);

  const neededStudentIds = new Set(genuineStudentIds);
  for (const e of enrollments) if (e.is_demo !== 'true' && e.student_id) neededStudentIds.add(e.student_id);
  for (const att of attendance) if (att.is_demo !== 'true' && att.student_id) neededStudentIds.add(att.student_id);

  const willRemove = {
    students: students.filter((r) => r.is_demo === 'true' && !neededStudentIds.has(r.student_id)).length,
    teachers: teachers.filter((r) => r.is_demo === 'true' && !neededTeacherIds.has(r.teacher_id)).length,
    classes: classes.filter((r) => r.is_demo === 'true' && !neededClassIds.has(r.class_id)).length,
    subjects: subjects.filter((r) => r.is_demo === 'true' && !neededSubjectIds.has(r.subject_id)).length,
    sessions: sessions.filter((r) => r.is_demo === 'true').length,
    attendance: attendance.filter((r) => r.is_demo === 'true').length,
    users: users.filter((r) => r.is_demo === 'true').length,
    audit_logs: auditLogs.filter((r) => r.is_demo === 'true').length,
  };

  const willRetain = {
    students: students.length - willRemove.students,
    teachers: teachers.length - willRemove.teachers,
    classes: classes.length - willRemove.classes,
    subjects: subjects.length - willRemove.subjects,
    sessions: sessions.length - willRemove.sessions,
    attendance: attendance.length - willRemove.attendance,
    users: users.length - willRemove.users,
  };

  return {
    will_remove: willRemove,
    will_retain: willRetain,
    preserved_demo_dependencies: {
      students: Math.max(0, students.filter((r) => r.is_demo === 'true').length - willRemove.students),
      teachers: Math.max(0, teachers.filter((r) => r.is_demo === 'true').length - willRemove.teachers),
      classes: Math.max(0, classes.filter((r) => r.is_demo === 'true').length - willRemove.classes),
      subjects: Math.max(0, subjects.filter((r) => r.is_demo === 'true').length - willRemove.subjects),
    },
    counts: {
      assignments: assignments.length,
      enrollments: enrollments.length,
      roster: roster.length,
    },
  };
}

export async function resetDemoData(dataDir = config.dataDir) {
  return runSerialized(async () => {
    const preview = await previewDemoReset(dataDir);
    const [users, students, teachers, classes, subjects, assignments, enrollments, sessions, roster, attendance, auditLogs] =
      await Promise.all([
        readTable('auth_users', dataDir),
        readTable('students', dataDir),
        readTable('teachers', dataDir),
        readTable('classes', dataDir),
        readTable('subjects', dataDir),
        readTable('teaching_assignments', dataDir),
        readTable('enrollments', dataDir),
        readTable('sessions', dataDir),
        readTable('session_roster', dataDir),
        readTable('attendance', dataDir),
        readTable('audit_logs', dataDir),
      ]);

    const genuineStudentIds = new Set(students.filter((s) => s.is_demo !== 'true').map((s) => s.student_id));
    const genuineTeacherIds = new Set(teachers.filter((t) => t.is_demo !== 'true').map((t) => t.teacher_id));
    const genuineClassIds = new Set(classes.filter((c) => c.is_demo !== 'true').map((c) => c.class_id));
    const genuineSubjectIds = new Set(subjects.filter((s) => s.is_demo !== 'true').map((s) => s.subject_id));
    const genuineSessionIds = new Set(sessions.filter((s) => s.is_demo !== 'true').map((s) => s.session_id));

    const keptStudents = students.filter((s) => {
      if (s.is_demo !== 'true') return true;
      return (
        enrollments.some((e) => e.is_demo !== 'true' && e.student_id === s.student_id) ||
        attendance.some((a) => a.is_demo !== 'true' && a.student_id === s.student_id)
      );
    });
    const keptStudentIds = new Set(keptStudents.map((s) => s.student_id));

    const keptTeachers = teachers.filter((t) => {
      if (t.is_demo !== 'true') return true;
      return (
        assignments.some((a) => a.is_demo !== 'true' && a.teacher_id === t.teacher_id) ||
        sessions.some((s) => s.is_demo !== 'true' && s.teacher_id === t.teacher_id)
      );
    });
    const keptTeacherIds = new Set(keptTeachers.map((t) => t.teacher_id));

    const keptClasses = classes.filter((c) => {
      if (c.is_demo !== 'true') return true;
      return (
        keptStudents.some((s) => s.class_id === c.class_id) ||
        subjects.some((sub) => sub.is_demo !== 'true' && sub.class_id === c.class_id) ||
        sessions.some((s) => s.is_demo !== 'true' && s.class_id === c.class_id)
      );
    });
    const keptClassIds = new Set(keptClasses.map((c) => c.class_id));

    const keptSubjects = subjects.filter((sub) => {
      if (sub.is_demo !== 'true') return true;
      return (
        enrollments.some((e) => e.is_demo !== 'true' && e.subject_id === sub.subject_id) ||
        assignments.some((a) => a.is_demo !== 'true' && a.subject_id === sub.subject_id) ||
        sessions.some((s) => s.is_demo !== 'true' && s.subject_id === sub.subject_id)
      );
    });
    const keptSubjectIds = new Set(keptSubjects.map((sub) => sub.subject_id));

    const keptUsers = users.filter((u) => {
      if (u.is_demo !== 'true') return true;
      if (u.role === 'student') return keptStudentIds.has(u.linked_id);
      if (u.role === 'teacher') return keptTeacherIds.has(u.linked_id);
      return false;
    });

    const keptAssignments = assignments.filter(
      (a) =>
        a.is_demo !== 'true' ||
        (keptTeacherIds.has(a.teacher_id) && keptClassIds.has(a.class_id) && keptSubjectIds.has(a.subject_id))
    );

    const keptEnrollments = enrollments.filter(
      (e) =>
        e.is_demo !== 'true' ||
        (keptStudentIds.has(e.student_id) && keptClassIds.has(e.class_id) && keptSubjectIds.has(e.subject_id))
    );

    const keptSessions = sessions.filter((s) => s.is_demo !== 'true');
    const keptRoster = roster.filter((r) => r.is_demo !== 'true' && genuineSessionIds.has(r.session_id));
    const keptAttendance = attendance.filter((a) => a.is_demo !== 'true');
    const keptAuditLogs = auditLogs.filter((al) => al.is_demo !== 'true');

    await Promise.all([
      writeTable('auth_users', keptUsers, dataDir),
      writeTable('students', keptStudents, dataDir),
      writeTable('teachers', keptTeachers, dataDir),
      writeTable('classes', keptClasses, dataDir),
      writeTable('subjects', keptSubjects, dataDir),
      writeTable('teaching_assignments', keptAssignments, dataDir),
      writeTable('enrollments', keptEnrollments, dataDir),
      writeTable('sessions', keptSessions, dataDir),
      writeTable('session_roster', keptRoster, dataDir),
      writeTable('attendance', keptAttendance, dataDir),
      writeTable('audit_logs', keptAuditLogs, dataDir),
    ]);

    logger.info('Safe demo reset completed', { removed: preview.will_remove, retained: preview.will_retain });

    return {
      ok: true,
      removed: preview.will_remove,
      retained: preview.will_retain,
      status: await getDemoStatus(dataDir),
    };
  });
}
