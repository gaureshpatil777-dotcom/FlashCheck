import crypto from 'crypto';
import { Router } from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { readTable, writeTable, runSerialized, exportRowsToCsv } from '../storage/csvStore.js';
import {
  computeManagementAnalytics,
  getEnrichedSessions,
  getSessionDetails,
  correctAttendanceRecord,
  computeStudentAttendanceSummary,
} from '../services/attendanceService.js';
import { hashPassword } from '../services/authService.js';
import {
  getDemoStatus,
  initializeDemoData,
  previewDemoReset,
  resetDemoData,
} from '../services/demoDataService.js';
import { config } from '../utils/config.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

router.use(requireAuth, requireRole('management'));

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

// Overview & Analytics
router.get('/dashboard', async (req, res) => {
  try {
    const analytics = await computeManagementAnalytics();
    return res.json({ ok: true, ...analytics });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load management dashboard.' });
  }
});

// Catalog bootstrap for forms & filters
router.get('/catalog', async (req, res) => {
  try {
    const [students, teachers, classes, subjects, assignments, enrollments, users] = await Promise.all([
      readTable('students'),
      readTable('teachers'),
      readTable('classes'),
      readTable('subjects'),
      readTable('teaching_assignments'),
      readTable('enrollments'),
      readTable('auth_users'),
    ]);

    const safeUsers = users.map(({ password_hash, ...rest }) => rest);
    return res.json({
      ok: true,
      students,
      teachers,
      classes,
      subjects,
      assignments,
      enrollments,
      users: safeUsers,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load catalog.' });
  }
});

// Students CRUD + Account + Enrollments
router.get('/students', async (req, res) => {
  try {
    const { search = '', classId = '', division = '' } = req.query;
    const [students, classes, users, enrollments] = await Promise.all([
      readTable('students'),
      readTable('classes'),
      readTable('auth_users'),
      readTable('enrollments'),
    ]);
    const classMap = new Map(classes.map((c) => [c.class_id, c]));
    const userByLinked = new Map(users.filter((u) => u.role === 'student').map((u) => [u.linked_id, u]));

    const q = String(search).trim().toLowerCase();
    let list = students.map((st) => {
      const cls = classMap.get(st.class_id);
      const acct = userByLinked.get(st.student_id);
      const stEnrollments = enrollments.filter((e) => e.student_id === st.student_id);
      return {
        ...st,
        class_name: cls?.name || st.class_id,
        has_account: Boolean(acct),
        account_username: acct?.username || '',
        account_active: acct ? acct.is_active === 'true' : false,
        enrolled_subject_ids: stEnrollments.map((e) => e.subject_id),
      };
    });

    if (classId && classId !== 'all') {
      list = list.filter((s) => s.class_id === classId);
    }
    if (division && division !== 'all') {
      list = list.filter((s) => s.division.toLowerCase() === String(division).toLowerCase());
    }
    if (q) {
      list = list.filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          s.student_id.toLowerCase().includes(q) ||
          s.roll_number.toLowerCase().includes(q) ||
          s.email.toLowerCase().includes(q)
      );
    }

    return res.json({ ok: true, students: list });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to list students.' });
  }
});

router.post('/students', async (req, res) => {
  try {
    const {
      full_name,
      roll_number,
      email = '',
      class_id,
      division = '',
      status = 'active',
      subject_ids = [],
      create_account = false,
      username = '',
      password = '',
    } = req.body || {};

    if (!full_name || !roll_number || !class_id) {
      return res.status(400).json({ ok: false, error: 'Full name, roll number, and class are required.' });
    }

    const result = await runSerialized(async () => {
      const [students, classes, subjects, enrollments, users] = await Promise.all([
        readTable('students'),
        readTable('classes'),
        readTable('subjects'),
        readTable('enrollments'),
        readTable('auth_users'),
      ]);

      const cls = classes.find((c) => c.class_id === class_id);
      if (!cls) {
        return { ok: false, status: 400, error: 'Selected class does not exist.' };
      }

      const targetDiv = String(division || cls.division || '').trim();
      const dupRoll = students.find(
        (s) => s.roll_number.trim().toLowerCase() === String(roll_number).trim().toLowerCase()
      );
      if (dupRoll) {
        return { ok: false, status: 409, error: `Roll number ${roll_number} already exists.` };
      }

      const now = new Date().toISOString();
      const studentId = makeId('stu');
      const newStudent = {
        student_id: studentId,
        roll_number: String(roll_number).trim(),
        full_name: String(full_name).trim(),
        email: String(email).trim(),
        class_id: cls.class_id,
        division: targetDiv,
        status: status === 'inactive' ? 'inactive' : 'active',
        is_demo: 'false',
        demo_batch: '',
        created_at: now,
        updated_at: now,
      };

      const validSubjectIds = Array.isArray(subject_ids)
        ? subject_ids.filter((sid) => subjects.some((sub) => sub.subject_id === sid))
        : [];

      const newEnrollments = validSubjectIds.map((sid) => ({
        enrollment_id: makeId('enr'),
        student_id: studentId,
        class_id: cls.class_id,
        subject_id: sid,
        enrolled_at: now,
        is_demo: 'false',
        demo_batch: '',
      }));

      const nextUsers = [...users];
      if (create_account) {
        const cleanUser = String(username || roll_number).trim().toLowerCase();
        if (nextUsers.some((u) => u.username.toLowerCase() === cleanUser)) {
          return { ok: false, status: 409, error: `Login username "${cleanUser}" is already taken.` };
        }
        const rawPass = String(password || config.demoDefaultPassword);
        nextUsers.push({
          user_id: makeId('usr'),
          username: cleanUser,
          password_hash: await hashPassword(rawPass),
          role: 'student',
          linked_id: studentId,
          is_active: 'true',
          is_demo: 'false',
          demo_batch: '',
          created_at: now,
          updated_at: now,
        });
      }

      await writeTable('students', [...students, newStudent], config.dataDir);
      await writeTable('enrollments', [...enrollments, ...newEnrollments], config.dataDir);
      await writeTable('auth_users', nextUsers, config.dataDir);

      return { ok: true, status: 201, student: newStudent };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('students');
    return res.status(201).json({ ok: true, student: result.student });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to create student.' });
  }
});

router.put('/students/:studentId', async (req, res) => {
  try {
    const { studentId } = req.params;
    const {
      full_name,
      roll_number,
      email,
      class_id,
      division,
      status,
      subject_ids,
      create_account,
      username,
      password,
      account_active,
    } = req.body || {};

    const result = await runSerialized(async () => {
      const [students, classes, enrollments, users] = await Promise.all([
        readTable('students'),
        readTable('classes'),
        readTable('enrollments'),
        readTable('auth_users'),
      ]);

      const idx = students.findIndex((s) => s.student_id === studentId);
      if (idx === -1) {
        return { ok: false, status: 404, error: 'Student not found.' };
      }

      const nextClassId = class_id || students[idx].class_id;
      const cls = classes.find((c) => c.class_id === nextClassId);
      if (!cls) {
        return { ok: false, status: 400, error: 'Invalid class selection.' };
      }

      if (roll_number) {
        const conflict = students.find(
          (s) =>
            s.student_id !== studentId &&
            s.roll_number.trim().toLowerCase() === String(roll_number).trim().toLowerCase()
        );
        if (conflict) {
          return { ok: false, status: 409, error: `Roll number ${roll_number} is already in use.` };
        }
      }

      const now = new Date().toISOString();
      students[idx] = {
        ...students[idx],
        full_name: full_name !== undefined ? String(full_name).trim() : students[idx].full_name,
        roll_number: roll_number !== undefined ? String(roll_number).trim() : students[idx].roll_number,
        email: email !== undefined ? String(email).trim() : students[idx].email,
        class_id: nextClassId,
        division: division !== undefined ? String(division).trim() : cls.division || students[idx].division,
        status: status !== undefined ? (status === 'inactive' ? 'inactive' : 'active') : students[idx].status,
        updated_at: now,
      };

      let nextEnrollments = enrollments;
      if (Array.isArray(subject_ids)) {
        const filteredOther = enrollments.filter((e) => e.student_id !== studentId);
        const added = subject_ids.map((sid) => ({
          enrollment_id: makeId('enr'),
          student_id: studentId,
          class_id: nextClassId,
          subject_id: sid,
          enrolled_at: now,
          is_demo: 'false',
          demo_batch: '',
        }));
        nextEnrollments = [...filteredOther, ...added];
      }

      const nextUsers = [...users];
      const acctIdx = nextUsers.findIndex((u) => u.role === 'student' && u.linked_id === studentId);
      if (acctIdx !== -1) {
        if (account_active !== undefined) {
          nextUsers[acctIdx] = {
            ...nextUsers[acctIdx],
            is_active: account_active ? 'true' : 'false',
            updated_at: now,
          };
        }
        if (password) {
          nextUsers[acctIdx] = {
            ...nextUsers[acctIdx],
            password_hash: await hashPassword(String(password)),
            updated_at: now,
          };
        }
      } else if (create_account) {
        const cleanUser = String(username || students[idx].roll_number).trim().toLowerCase();
        if (nextUsers.some((u) => u.username.toLowerCase() === cleanUser)) {
          return { ok: false, status: 409, error: `Username "${cleanUser}" already exists.` };
        }
        nextUsers.push({
          user_id: makeId('usr'),
          username: cleanUser,
          password_hash: await hashPassword(String(password || config.demoDefaultPassword)),
          role: 'student',
          linked_id: studentId,
          is_active: 'true',
          is_demo: 'false',
          demo_batch: '',
          created_at: now,
          updated_at: now,
        });
      }

      await writeTable('students', students, config.dataDir);
      await writeTable('enrollments', nextEnrollments, config.dataDir);
      await writeTable('auth_users', nextUsers, config.dataDir);

      return { ok: true, status: 200, student: students[idx] };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('students');
    return res.json({ ok: true, student: result.student });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to update student.' });
  }
});

router.delete('/students/:studentId', async (req, res) => {
  try {
    const { studentId } = req.params;
    const result = await runSerialized(async () => {
      const [students, attendance, roster, enrollments, users] = await Promise.all([
        readTable('students'),
        readTable('attendance'),
        readTable('session_roster'),
        readTable('enrollments'),
        readTable('auth_users'),
      ]);

      const idx = students.findIndex((s) => s.student_id === studentId);
      if (idx === -1) {
        return { ok: false, status: 404, error: 'Student not found.' };
      }

      const hasHistory =
        attendance.some((a) => a.student_id === studentId) ||
        roster.some((r) => r.student_id === studentId);
      if (hasHistory) {
        return {
          ok: false,
          status: 409,
          error: 'Cannot delete student with historical attendance or session records. Deactivate the student instead.',
        };
      }

      const nextStudents = students.filter((s) => s.student_id !== studentId);
      const nextEnrollments = enrollments.filter((e) => e.student_id !== studentId);
      const nextUsers = users.filter((u) => !(u.role === 'student' && u.linked_id === studentId));

      await writeTable('students', nextStudents, config.dataDir);
      await writeTable('enrollments', nextEnrollments, config.dataDir);
      await writeTable('auth_users', nextUsers, config.dataDir);
      return { ok: true, status: 200 };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('students');
    return res.json({ ok: true, message: 'Student deleted.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to delete student.' });
  }
});

// Sample CSV template & Student CSV Import
router.get('/students/import/template', (req, res) => {
  const sample = exportRowsToCsv(
    ['student_id', 'roll_number', 'full_name', 'email', 'class_id', 'division', 'status', 'subject_codes'],
    [
      {
        student_id: '',
        roll_number: 'CSE-A-91',
        full_name: 'Rohan Deshpande',
        email: 'rohan.d@college.edu',
        class_id: 'cls_demo_fy_a',
        division: 'A',
        status: 'active',
        subject_codes: 'CS101;CS102',
      },
    ]
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="students_import_template.csv"');
  return res.send(sample);
});

router.post('/students/import', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ ok: false, error: 'Please select a CSV file to upload.' });
    }

    let rows;
    try {
      rows = parse(req.file.buffer.toString('utf8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      });
    } catch (err) {
      return res.status(400).json({ ok: false, error: `CSV parse error: ${err.message}` });
    }

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ ok: false, error: 'Uploaded CSV contains no student rows.' });
    }

    const requiredCols = ['roll_number', 'full_name', 'class_id'];
    const firstRowKeys = Object.keys(rows[0] || {});
    const missingCols = requiredCols.filter((c) => !firstRowKeys.includes(c));
    if (missingCols.length > 0) {
      return res.status(400).json({
        ok: false,
        error: `Missing required columns: ${missingCols.join(', ')}`,
      });
    }

    const result = await runSerialized(async () => {
      const [students, classes, subjects, enrollments] = await Promise.all([
        readTable('students'),
        readTable('classes'),
        readTable('subjects'),
        readTable('enrollments'),
      ]);

      const classById = new Map(classes.map((c) => [c.class_id, c]));
      const subjectByCode = new Map(subjects.map((s) => [s.code.toLowerCase(), s]));
      const existingIds = new Set(students.map((s) => s.student_id.toLowerCase()));
      const existingRolls = new Set(students.map((s) => s.roll_number.toLowerCase()));

      const errors = [];
      const toInsertStudents = [];
      const toInsertEnrollments = [];
      const now = new Date().toISOString();

      rows.forEach((row, index) => {
        const lineNum = index + 2;
        const roll = String(row.roll_number || '').trim();
        const name = String(row.full_name || '').trim();
        const classId = String(row.class_id || '').trim();
        const div = String(row.division || '').trim();
        const email = String(row.email || '').trim();
        const status = row.status === 'inactive' ? 'inactive' : 'active';
        const customId = String(row.student_id || '').trim();

        if (!roll || !name || !classId) {
          errors.push({ row: lineNum, error: 'roll_number, full_name, and class_id are required.' });
          return;
        }

        const cls = classById.get(classId);
        if (!cls) {
          errors.push({ row: lineNum, error: `Unknown class_id "${classId}".` });
          return;
        }

        const effectiveDiv = div || cls.division;
        if (cls.division && effectiveDiv && cls.division.toLowerCase() !== effectiveDiv.toLowerCase()) {
          errors.push({
            row: lineNum,
            error: `Division "${effectiveDiv}" does not match class "${classId}" division "${cls.division}".`,
          });
          return;
        }

        if (existingRolls.has(roll.toLowerCase())) {
          errors.push({ row: lineNum, error: `Duplicate roll_number "${roll}".` });
          return;
        }

        const studentId = customId || makeId('stu');
        if (existingIds.has(studentId.toLowerCase())) {
          errors.push({ row: lineNum, error: `Duplicate student_id "${studentId}".` });
          return;
        }

        existingIds.add(studentId.toLowerCase());
        existingRolls.add(roll.toLowerCase());

        toInsertStudents.push({
          student_id: studentId,
          roll_number: roll,
          full_name: name,
          email,
          class_id: cls.class_id,
          division: effectiveDiv,
          status,
          is_demo: 'false',
          demo_batch: '',
          created_at: now,
          updated_at: now,
        });

        const subjCodes = String(row.subject_codes || '')
          .split(/[;|,]/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);

        for (const code of subjCodes) {
          const matchedSub = subjectByCode.get(code);
          if (matchedSub) {
            toInsertEnrollments.push({
              enrollment_id: makeId('enr'),
              student_id: studentId,
              class_id: cls.class_id,
              subject_id: matchedSub.subject_id,
              enrolled_at: now,
              is_demo: 'false',
              demo_batch: '',
            });
          } else {
            errors.push({ row: lineNum, error: `Subject code "${code}" not found; student imported without that subject.` });
          }
        }
      });

      if (toInsertStudents.length > 0) {
        await writeTable('students', [...students, ...toInsertStudents], config.dataDir);
      }
      if (toInsertEnrollments.length > 0) {
        await writeTable('enrollments', [...enrollments, ...toInsertEnrollments], config.dataDir);
      }

      return {
        imported_count: toInsertStudents.length,
        error_count: errors.length,
        errors,
      };
    });

    if (result.imported_count > 0) {
      req.app.get('socketBus')?.emitCatalogUpdated('students');
    }

    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to process CSV import.' });
  }
});

// Teachers CRUD + Assignments + Account
router.get('/teachers', async (req, res) => {
  try {
    const { search = '' } = req.query;
    const [teachers, assignments, classes, subjects, users] = await Promise.all([
      readTable('teachers'),
      readTable('teaching_assignments'),
      readTable('classes'),
      readTable('subjects'),
      readTable('auth_users'),
    ]);

    const classMap = new Map(classes.map((c) => [c.class_id, c]));
    const subjectMap = new Map(subjects.map((s) => [s.subject_id, s]));
    const userByLinked = new Map(users.filter((u) => u.role === 'teacher').map((u) => [u.linked_id, u]));

    const q = String(search).trim().toLowerCase();
    let list = teachers.map((t) => {
      const tAsg = assignments.filter((a) => a.teacher_id === t.teacher_id);
      const acct = userByLinked.get(t.teacher_id);
      return {
        ...t,
        has_account: Boolean(acct),
        account_username: acct?.username || '',
        account_active: acct ? acct.is_active === 'true' : false,
        assignments: tAsg.map((a) => ({
          assignment_id: a.assignment_id,
          class_id: a.class_id,
          class_name: classMap.get(a.class_id)?.name || a.class_id,
          division: classMap.get(a.class_id)?.division || '',
          subject_id: a.subject_id,
          subject_name: subjectMap.get(a.subject_id)?.name || a.subject_id,
        })),
      };
    });

    if (q) {
      list = list.filter(
        (t) =>
          t.full_name.toLowerCase().includes(q) ||
          t.employee_code.toLowerCase().includes(q) ||
          t.email.toLowerCase().includes(q) ||
          t.department.toLowerCase().includes(q)
      );
    }

    return res.json({ ok: true, teachers: list });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to list teachers.' });
  }
});

router.post('/teachers', async (req, res) => {
  try {
    const {
      employee_code,
      full_name,
      email = '',
      department = 'Computer Science & Engineering',
      status = 'active',
      create_account = false,
      username = '',
      password = '',
    } = req.body || {};

    if (!employee_code || !full_name) {
      return res.status(400).json({ ok: false, error: 'Employee code and full name are required.' });
    }

    const result = await runSerialized(async () => {
      const [teachers, users] = await Promise.all([readTable('teachers'), readTable('auth_users')]);
      if (teachers.some((t) => t.employee_code.toLowerCase() === String(employee_code).trim().toLowerCase())) {
        return { ok: false, status: 409, error: `Employee code ${employee_code} already exists.` };
      }

      const now = new Date().toISOString();
      const teacherId = makeId('tch');
      const newTeacher = {
        teacher_id: teacherId,
        employee_code: String(employee_code).trim(),
        full_name: String(full_name).trim(),
        email: String(email).trim(),
        department: String(department).trim(),
        status: status === 'inactive' ? 'inactive' : 'active',
        is_demo: 'false',
        demo_batch: '',
        created_at: now,
        updated_at: now,
      };

      const nextUsers = [...users];
      if (create_account) {
        const cleanUser = String(username || employee_code).trim().toLowerCase();
        if (nextUsers.some((u) => u.username.toLowerCase() === cleanUser)) {
          return { ok: false, status: 409, error: `Username "${cleanUser}" already exists.` };
        }
        nextUsers.push({
          user_id: makeId('usr'),
          username: cleanUser,
          password_hash: await hashPassword(String(password || config.demoDefaultPassword)),
          role: 'teacher',
          linked_id: teacherId,
          is_active: 'true',
          is_demo: 'false',
          demo_batch: '',
          created_at: now,
          updated_at: now,
        });
      }

      await writeTable('teachers', [...teachers, newTeacher], config.dataDir);
      await writeTable('auth_users', nextUsers, config.dataDir);
      return { ok: true, status: 201, teacher: newTeacher };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('teachers');
    return res.status(201).json({ ok: true, teacher: result.teacher });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to create teacher.' });
  }
});

router.put('/teachers/:teacherId', async (req, res) => {
  try {
    const { teacherId } = req.params;
    const { full_name, email, department, status, create_account, username, password, account_active } = req.body || {};

    const result = await runSerialized(async () => {
      const [teachers, users] = await Promise.all([readTable('teachers'), readTable('auth_users')]);
      const idx = teachers.findIndex((t) => t.teacher_id === teacherId);
      if (idx === -1) {
        return { ok: false, status: 404, error: 'Teacher not found.' };
      }

      const now = new Date().toISOString();
      teachers[idx] = {
        ...teachers[idx],
        full_name: full_name !== undefined ? String(full_name).trim() : teachers[idx].full_name,
        email: email !== undefined ? String(email).trim() : teachers[idx].email,
        department: department !== undefined ? String(department).trim() : teachers[idx].department,
        status: status !== undefined ? (status === 'inactive' ? 'inactive' : 'active') : teachers[idx].status,
        updated_at: now,
      };

      const nextUsers = [...users];
      const acctIdx = nextUsers.findIndex((u) => u.role === 'teacher' && u.linked_id === teacherId);
      if (acctIdx !== -1) {
        if (account_active !== undefined) {
          nextUsers[acctIdx] = { ...nextUsers[acctIdx], is_active: account_active ? 'true' : 'false', updated_at: now };
        }
        if (password) {
          nextUsers[acctIdx] = { ...nextUsers[acctIdx], password_hash: await hashPassword(String(password)), updated_at: now };
        }
      } else if (create_account) {
        const cleanUser = String(username || teachers[idx].employee_code).trim().toLowerCase();
        if (nextUsers.some((u) => u.username.toLowerCase() === cleanUser)) {
          return { ok: false, status: 409, error: `Username "${cleanUser}" already exists.` };
        }
        nextUsers.push({
          user_id: makeId('usr'),
          username: cleanUser,
          password_hash: await hashPassword(String(password || config.demoDefaultPassword)),
          role: 'teacher',
          linked_id: teacherId,
          is_active: 'true',
          is_demo: 'false',
          demo_batch: '',
          created_at: now,
          updated_at: now,
        });
      }

      await writeTable('teachers', teachers, config.dataDir);
      await writeTable('auth_users', nextUsers, config.dataDir);
      return { ok: true, status: 200, teacher: teachers[idx] };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('teachers');
    return res.json({ ok: true, teacher: result.teacher });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to update teacher.' });
  }
});

// Classes & Divisions
router.post('/classes', async (req, res) => {
  try {
    const { name, department = 'Computer Science & Engineering', semester = '1', division } = req.body || {};
    if (!name || !division) {
      return res.status(400).json({ ok: false, error: 'Class name and division are required.' });
    }

    const result = await runSerialized(async () => {
      const classes = await readTable('classes');
      const dup = classes.find(
        (c) =>
          c.name.trim().toLowerCase() === String(name).trim().toLowerCase() &&
          c.division.trim().toLowerCase() === String(division).trim().toLowerCase()
      );
      if (dup) {
        return { ok: false, status: 409, error: `Class "${name}" with division "${division}" already exists.` };
      }

      const newClass = {
        class_id: makeId('cls'),
        name: String(name).trim(),
        department: String(department).trim(),
        semester: String(semester).trim(),
        division: String(division).trim(),
        is_demo: 'false',
        demo_batch: '',
        created_at: new Date().toISOString(),
      };
      await writeTable('classes', [...classes, newClass], config.dataDir);
      return { ok: true, status: 201, classItem: newClass };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('classes');
    return res.status(201).json({ ok: true, classItem: result.classItem });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to create class.' });
  }
});

router.put('/classes/:classId', async (req, res) => {
  try {
    const { classId } = req.params;
    const { name, department, semester, division } = req.body || {};

    const result = await runSerialized(async () => {
      const classes = await readTable('classes');
      const idx = classes.findIndex((c) => c.class_id === classId);
      if (idx === -1) {
        return { ok: false, status: 404, error: 'Class not found.' };
      }
      classes[idx] = {
        ...classes[idx],
        name: name !== undefined ? String(name).trim() : classes[idx].name,
        department: department !== undefined ? String(department).trim() : classes[idx].department,
        semester: semester !== undefined ? String(semester).trim() : classes[idx].semester,
        division: division !== undefined ? String(division).trim() : classes[idx].division,
      };
      await writeTable('classes', classes, config.dataDir);
      return { ok: true, classItem: classes[idx] };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('classes');
    return res.json({ ok: true, classItem: result.classItem });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to update class.' });
  }
});

// Subjects & Teaching Assignments
router.post('/subjects', async (req, res) => {
  try {
    const { code, name, class_id, credits = '3' } = req.body || {};
    if (!code || !name || !class_id) {
      return res.status(400).json({ ok: false, error: 'Subject code, name, and class are required.' });
    }

    const result = await runSerialized(async () => {
      const [subjects, classes] = await Promise.all([readTable('subjects'), readTable('classes')]);
      if (!classes.some((c) => c.class_id === class_id)) {
        return { ok: false, status: 400, error: 'Selected class does not exist.' };
      }
      if (
        subjects.some(
          (s) =>
            s.code.trim().toLowerCase() === String(code).trim().toLowerCase() && s.class_id === class_id
        )
      ) {
        return { ok: false, status: 409, error: `Subject code ${code} is already assigned to this class.` };
      }

      const newSub = {
        subject_id: makeId('sub'),
        code: String(code).trim(),
        name: String(name).trim(),
        class_id,
        credits: String(credits).trim() || '3',
        is_demo: 'false',
        demo_batch: '',
        created_at: new Date().toISOString(),
      };
      await writeTable('subjects', [...subjects, newSub], config.dataDir);
      return { ok: true, status: 201, subject: newSub };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('subjects');
    return res.status(201).json({ ok: true, subject: result.subject });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to create subject.' });
  }
});

router.put('/subjects/:subjectId', async (req, res) => {
  try {
    const { subjectId } = req.params;
    const { code, name, class_id, credits } = req.body || {};
    const result = await runSerialized(async () => {
      const subjects = await readTable('subjects');
      const idx = subjects.findIndex((s) => s.subject_id === subjectId);
      if (idx === -1) return { ok: false, status: 404, error: 'Subject not found.' };
      subjects[idx] = {
        ...subjects[idx],
        code: code !== undefined ? String(code).trim() : subjects[idx].code,
        name: name !== undefined ? String(name).trim() : subjects[idx].name,
        class_id: class_id !== undefined ? String(class_id).trim() : subjects[idx].class_id,
        credits: credits !== undefined ? String(credits).trim() : subjects[idx].credits,
      };
      await writeTable('subjects', subjects, config.dataDir);
      return { ok: true, subject: subjects[idx] };
    });
    if (!result.ok) return res.status(result.status || 400).json({ ok: false, error: result.error });
    req.app.get('socketBus')?.emitCatalogUpdated('subjects');
    return res.json({ ok: true, subject: result.subject });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to update subject.' });
  }
});

router.post('/assignments', async (req, res) => {
  try {
    const { teacher_id, class_id, subject_id } = req.body || {};
    if (!teacher_id || !class_id || !subject_id) {
      return res.status(400).json({ ok: false, error: 'Teacher, class, and subject are required.' });
    }

    const result = await runSerialized(async () => {
      const [assignments, teachers, classes, subjects] = await Promise.all([
        readTable('teaching_assignments'),
        readTable('teachers'),
        readTable('classes'),
        readTable('subjects'),
      ]);

      const teacher = teachers.find((t) => t.teacher_id === teacher_id);
      if (!teacher || teacher.status !== 'active') {
        return { ok: false, status: 400, error: 'Selected teacher does not exist or is inactive.' };
      }
      if (!classes.some((c) => c.class_id === class_id)) {
        return { ok: false, status: 400, error: 'Selected class does not exist.' };
      }
      const subj = subjects.find((s) => s.subject_id === subject_id);
      if (!subj) {
        return { ok: false, status: 400, error: 'Selected subject does not exist.' };
      }
      if (subj.class_id && subj.class_id !== class_id) {
        return {
          ok: false,
          status: 400,
          error: `Subject "${subj.name}" belongs to a different class (${subj.class_id}).`,
        };
      }

      const duplicateForOther = assignments.find(
        (a) => a.class_id === class_id && a.subject_id === subject_id && a.teacher_id !== teacher_id
      );
      if (duplicateForOther) {
        return {
          ok: false,
          status: 409,
          error: 'Conflict: Another teacher is already assigned to this subject for this class.',
        };
      }

      if (
        assignments.some(
          (a) => a.teacher_id === teacher_id && a.class_id === class_id && a.subject_id === subject_id
        )
      ) {
        return { ok: false, status: 409, error: 'This teaching assignment already exists.' };
      }

      const newAsg = {
        assignment_id: makeId('asg'),
        teacher_id,
        class_id,
        subject_id,
        is_demo: 'false',
        demo_batch: '',
        created_at: new Date().toISOString(),
      };
      await writeTable('teaching_assignments', [...assignments, newAsg], config.dataDir);
      return { ok: true, status: 201, assignment: newAsg };
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    req.app.get('socketBus')?.emitCatalogUpdated('assignments');
    return res.status(201).json({ ok: true, assignment: result.assignment });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to assign teacher.' });
  }
});

// College-wide Attendance Records, Corrections & Audit Logs
router.get('/attendance', async (req, res) => {
  try {
    const {
      classId = '',
      division = '',
      subjectId = '',
      teacherId = '',
      studentSearch = '',
      date = '',
      status = '',
    } = req.query;

    const [sessions, attendance, students, classes, subjects, teachers, auditLogs] = await Promise.all([
      readTable('sessions'),
      readTable('attendance'),
      readTable('students'),
      readTable('classes'),
      readTable('subjects'),
      readTable('teachers'),
      readTable('audit_logs'),
    ]);

    const sessionMap = new Map(sessions.map((s) => [s.session_id, s]));
    const studentMap = new Map(students.map((st) => [st.student_id, st]));
    const classMap = new Map(classes.map((c) => [c.class_id, c]));
    const subjectMap = new Map(subjects.map((sb) => [sb.subject_id, sb]));
    const teacherMap = new Map(teachers.map((t) => [t.teacher_id, t]));

    let rows = attendance.map((a) => {
      const sess = sessionMap.get(a.session_id);
      const st = studentMap.get(a.student_id);
      const cls = classMap.get(a.class_id || sess?.class_id);
      const sb = subjectMap.get(a.subject_id || sess?.subject_id);
      const tch = teacherMap.get(sess?.teacher_id);

      return {
        ...a,
        session_date: sess?.started_at || a.marked_at,
        teacher_id: sess?.teacher_id || '',
        teacher_name: tch?.full_name || sess?.teacher_id || '',
        division: sess?.division || st?.division || cls?.division || '',
        class_name: cls?.name || a.class_id,
        subject_name: sb?.name || a.subject_id,
        subject_code: sb?.code || '',
        student_name: st?.full_name || a.student_id,
        roll_number: st?.roll_number || '',
      };
    });

    if (classId && classId !== 'all') rows = rows.filter((r) => r.class_id === classId);
    if (division && division !== 'all') {
      rows = rows.filter((r) => String(r.division).toLowerCase() === String(division).toLowerCase());
    }
    if (subjectId && subjectId !== 'all') rows = rows.filter((r) => r.subject_id === subjectId);
    if (teacherId && teacherId !== 'all') rows = rows.filter((r) => r.teacher_id === teacherId);
    if (status && status !== 'all') rows = rows.filter((r) => r.status === status);
    if (date) rows = rows.filter((r) => String(r.session_date || '').startsWith(String(date)));

    const q = String(studentSearch).trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.student_name.toLowerCase().includes(q) ||
          r.roll_number.toLowerCase().includes(q) ||
          r.student_id.toLowerCase().includes(q)
      );
    }

    rows.sort((a, b) => new Date(b.session_date).getTime() - new Date(a.session_date).getTime());

    const enrichedSessions = await getEnrichedSessions();

    return res.json({
      ok: true,
      records: rows,
      sessions: enrichedSessions,
      audit_logs: [...auditLogs].reverse(),
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load attendance records.' });
  }
});

router.get('/sessions/:sessionId', async (req, res) => {
  try {
    const details = await getSessionDetails(req.params.sessionId);
    if (!details) return res.status(404).json({ ok: false, error: 'Session not found.' });
    return res.json({ ok: true, ...details });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load session.' });
  }
});

router.get('/students/:studentId/summary', async (req, res) => {
  try {
    const summary = await computeStudentAttendanceSummary(req.params.studentId);
    if (!summary) return res.status(404).json({ ok: false, error: 'Student not found.' });
    return res.json({ ok: true, ...summary });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load student attendance summary.' });
  }
});

router.patch('/attendance/:attendanceId/correct', async (req, res) => {
  try {
    const { status: newStatus, reason } = req.body || {};
    const result = await correctAttendanceRecord({
      attendanceId: req.params.attendanceId,
      newStatus,
      reason,
      actorUserId: req.auth.user_id,
      actorName: req.userProfile.full_name,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }

    req.app.get('socketBus')?.emitAttendanceCorrected({
      session: result.session,
      records: result.records,
      studentId: result.record.student_id,
      auditLog: result.auditLog,
    });

    return res.json({
      ok: true,
      record: result.record,
      auditLog: result.auditLog,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to correct attendance record.' });
  }
});

// CSV Reports & Export
router.get('/reports/export', async (req, res) => {
  try {
    const { type = 'session', classId = '', subjectId = '', studentId = '', sessionId = '', date = '' } = req.query;
    const [sessions, attendance, students, classes, subjects] = await Promise.all([
      readTable('sessions'),
      readTable('attendance'),
      readTable('students'),
      readTable('classes'),
      readTable('subjects'),
    ]);

    const sessMap = new Map(sessions.map((s) => [s.session_id, s]));
    const stMap = new Map(students.map((s) => [s.student_id, s]));
    const clsMap = new Map(classes.map((c) => [c.class_id, c]));
    const subMap = new Map(subjects.map((s) => [s.subject_id, s]));

    let rows = attendance.map((a) => {
      const sess = sessMap.get(a.session_id);
      const st = stMap.get(a.student_id);
      const cls = clsMap.get(a.class_id || sess?.class_id);
      const sub = subMap.get(a.subject_id || sess?.subject_id);
      return {
        attendance_id: a.attendance_id,
        session_id: a.session_id,
        session_date: sess?.started_at || a.marked_at,
        class_id: a.class_id,
        class_name: cls?.name || a.class_id,
        division: sess?.division || st?.division || '',
        subject_id: a.subject_id,
        subject_code: sub?.code || '',
        subject_name: sub?.name || a.subject_id,
        student_id: a.student_id,
        roll_number: st?.roll_number || '',
        student_name: st?.full_name || a.student_id,
        status: a.status,
        method: a.method,
        marked_at: a.marked_at,
        corrected_by: a.corrected_by,
      };
    });

    if (classId && classId !== 'all') rows = rows.filter((r) => r.class_id === classId);
    if (subjectId && subjectId !== 'all') rows = rows.filter((r) => r.subject_id === subjectId);
    if (studentId && studentId !== 'all') rows = rows.filter((r) => r.student_id === studentId);
    if (sessionId && sessionId !== 'all') rows = rows.filter((r) => r.session_id === sessionId);
    if (date) rows = rows.filter((r) => String(r.session_date || '').startsWith(String(date)));

    if (type === 'student') {
      const grouped = new Map();
      for (const r of rows) {
        if (!grouped.has(r.student_id)) {
          grouped.set(r.student_id, {
            student_id: r.student_id,
            roll_number: r.roll_number,
            student_name: r.student_name,
            class_name: r.class_name,
            division: r.division,
            present: 0,
            absent: 0,
            total: 0,
            percentage: 0,
          });
        }
        const g = grouped.get(r.student_id);
        if (r.status === 'present' || r.status === 'absent') {
          g.total += 1;
          if (r.status === 'present') g.present += 1;
          else g.absent += 1;
          g.percentage = Math.round((g.present / g.total) * 1000) / 10;
        }
      }
      const csv = exportRowsToCsv(
        ['student_id', 'roll_number', 'student_name', 'class_name', 'division', 'present', 'absent', 'total', 'percentage'],
        Array.from(grouped.values())
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="student_attendance_report.csv"');
      return res.send(csv);
    }

    if (type === 'subject') {
      const grouped = new Map();
      for (const r of rows) {
        if (!grouped.has(r.subject_id)) {
          grouped.set(r.subject_id, {
            subject_id: r.subject_id,
            subject_code: r.subject_code,
            subject_name: r.subject_name,
            present: 0,
            absent: 0,
            total: 0,
            percentage: 0,
          });
        }
        const g = grouped.get(r.subject_id);
        if (r.status === 'present' || r.status === 'absent') {
          g.total += 1;
          if (r.status === 'present') g.present += 1;
          else g.absent += 1;
          g.percentage = Math.round((g.present / g.total) * 1000) / 10;
        }
      }
      const csv = exportRowsToCsv(
        ['subject_id', 'subject_code', 'subject_name', 'present', 'absent', 'total', 'percentage'],
        Array.from(grouped.values())
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="subject_attendance_report.csv"');
      return res.send(csv);
    }

    if (type === 'class') {
      const grouped = new Map();
      for (const r of rows) {
        const key = `${r.class_id}__${r.division}`;
        if (!grouped.has(key)) {
          grouped.set(key, {
            class_id: r.class_id,
            class_name: r.class_name,
            division: r.division,
            present: 0,
            absent: 0,
            total: 0,
            percentage: 0,
          });
        }
        const g = grouped.get(key);
        if (r.status === 'present' || r.status === 'absent') {
          g.total += 1;
          if (r.status === 'present') g.present += 1;
          else g.absent += 1;
          g.percentage = Math.round((g.present / g.total) * 1000) / 10;
        }
      }
      const csv = exportRowsToCsv(
        ['class_id', 'class_name', 'division', 'present', 'absent', 'total', 'percentage'],
        Array.from(grouped.values())
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="class_attendance_report.csv"');
      return res.send(csv);
    }

    const csv = exportRowsToCsv(
      [
        'attendance_id',
        'session_id',
        'session_date',
        'class_name',
        'division',
        'subject_code',
        'subject_name',
        'roll_number',
        'student_name',
        'status',
        'method',
        'marked_at',
        'corrected_by',
      ],
      rows
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${type || 'attendance'}_report.csv"`);
    return res.send(csv);
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to export report CSV.' });
  }
});

// Demo Data Initialization, Preview & Safe Reset
router.get('/demo/status', async (req, res) => {
  try {
    const [status, preview] = await Promise.all([getDemoStatus(), previewDemoReset()]);
    return res.json({ ok: true, status, reset_preview: preview });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to check demo data status.' });
  }
});

router.post('/demo/initialize', async (req, res) => {
  try {
    const result = await initializeDemoData();
    req.app.get('socketBus')?.emitCatalogUpdated('demo');
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to initialize demo data.' });
  }
});

router.post('/demo/reset', async (req, res) => {
  try {
    const result = await resetDemoData();
    req.app.get('socketBus')?.emitCatalogUpdated('demo');
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to reset demo data.' });
  }
});

export default router;
