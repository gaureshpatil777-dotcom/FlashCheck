import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { readTable, exportRowsToCsv } from '../storage/csvStore.js';
import {
  getEnrichedSessions,
  getSessionDetails,
  startAttendanceSession,
  endAttendanceSession,
} from '../services/attendanceService.js';
import { createSignedQrToken, generateQrDataUrl } from '../services/qrService.js';
import { config } from '../utils/config.js';

const router = Router();

router.use(requireAuth, requireRole('teacher'));

router.get('/overview', async (req, res) => {
  try {
    const teacherId = req.auth.linked_id;
    const [assignments, classes, subjects, allSessions] = await Promise.all([
      readTable('teaching_assignments'),
      readTable('classes'),
      readTable('subjects'),
      getEnrichedSessions(),
    ]);

    const classMap = new Map(classes.map((c) => [c.class_id, c]));
    const subjectMap = new Map(subjects.map((s) => [s.subject_id, s]));

    const myAssignments = assignments
      .filter((a) => a.teacher_id === teacherId)
      .map((a) => {
        const cls = classMap.get(a.class_id);
        const subj = subjectMap.get(a.subject_id);
        return {
          assignment_id: a.assignment_id,
          class_id: a.class_id,
          class_name: cls?.name || a.class_id,
          division: cls?.division || '',
          department: cls?.department || '',
          subject_id: a.subject_id,
          subject_name: subj?.name || a.subject_id,
          subject_code: subj?.code || '',
        };
      });

    const mySessions = allSessions.filter((s) => s.teacher_id === teacherId);
    const activeSession = mySessions.find((s) => s.status === 'active') || null;
    const activeDetails = activeSession ? await getSessionDetails(activeSession.session_id) : null;

    return res.json({
      ok: true,
      teacher: req.userProfile.teacher || { teacher_id: teacherId, full_name: req.userProfile.full_name },
      assignments: myAssignments,
      active_session: activeDetails?.session || null,
      active_records: activeDetails?.records || [],
      sessions: mySessions,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load teacher overview.' });
  }
});

router.post('/sessions/start', async (req, res) => {
  try {
    const { classId, division, subjectId } = req.body || {};
    if (!classId || !subjectId) {
      return res.status(400).json({ ok: false, error: 'Class and subject are required to start a session.' });
    }

    const result = await startAttendanceSession({
      teacherId: req.auth.linked_id,
      classId: String(classId).trim(),
      division: division ? String(division).trim() : '',
      subjectId: String(subjectId).trim(),
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        error: result.error,
        activeSessionId: result.activeSessionId,
      });
    }

    const socketBus = req.app.get('socketBus');
    socketBus?.emitSessionStarted({
      session: result.session,
      records: result.records,
    });

    return res.status(201).json({
      ok: true,
      session: result.session,
      records: result.records,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Could not start attendance session.' });
  }
});

router.get('/sessions/:sessionId/qr', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const sessions = await readTable('sessions');
    const session = sessions.find((s) => s.session_id === sessionId);

    if (!session) {
      return res.status(404).json({ ok: false, error: 'Session not found.' });
    }
    if (session.teacher_id !== req.auth.linked_id) {
      return res.status(403).json({ ok: false, error: 'Access denied for this session.' });
    }
    if (session.status !== 'active') {
      return res.status(409).json({ ok: false, error: 'Session is no longer active.' });
    }

    const qrToken = createSignedQrToken(session.session_id, Date.now(), config.qrRotationSeconds);
    const qrDataUrl = await generateQrDataUrl(qrToken.token);

    return res.json({
      ok: true,
      qr: {
        ...qrToken,
        qrDataUrl,
        serverTime: new Date().toISOString(),
        serverTimeMs: Date.now(),
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to generate QR code.' });
  }
});

router.get('/sessions/:sessionId', async (req, res) => {
  try {
    const details = await getSessionDetails(req.params.sessionId);
    if (!details) {
      return res.status(404).json({ ok: false, error: 'Session not found.' });
    }
    if (details.session.teacher_id !== req.auth.linked_id) {
      return res.status(403).json({ ok: false, error: 'You cannot access another teacher\'s session.' });
    }
    return res.json({ ok: true, ...details });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load session details.' });
  }
});

router.post('/sessions/:sessionId/end', async (req, res) => {
  try {
    const result = await endAttendanceSession({
      sessionId: req.params.sessionId,
      actorRole: 'teacher',
      actorTeacherId: req.auth.linked_id,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }

    const socketBus = req.app.get('socketBus');
    socketBus?.emitSessionEnded({
      session: result.session,
      records: result.records,
      autoAbsentCount: result.autoAbsentCount,
    });

    return res.json({
      ok: true,
      autoAbsentCount: result.autoAbsentCount,
      session: result.session,
      records: result.records,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to end attendance session.' });
  }
});

router.get('/sessions/:sessionId/export', async (req, res) => {
  try {
    const details = await getSessionDetails(req.params.sessionId);
    if (!details) {
      return res.status(404).json({ ok: false, error: 'Session not found.' });
    }
    if (details.session.teacher_id !== req.auth.linked_id) {
      return res.status(403).json({ ok: false, error: 'You cannot export another teacher\'s session.' });
    }

    const headers = ['roll_number', 'student_name', 'status', 'marked_at', 'method', 'subject_name', 'class_name', 'division'];
    const rows = details.records.map((r) => ({
      roll_number: r.roll_number,
      student_name: r.student_name,
      status: r.status,
      marked_at: r.marked_at,
      method: r.method,
      subject_name: details.session.subject_name,
      class_name: details.session.class_name,
      division: details.session.division,
    }));

    const csv = exportRowsToCsv(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="attendance_${details.session.session_id}.csv"`);
    return res.send(csv);
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to export session CSV.' });
  }
});

export default router;
