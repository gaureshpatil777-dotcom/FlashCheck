import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { computeStudentAttendanceSummary, recordQrScan } from '../services/attendanceService.js';

const router = Router();

router.use(requireAuth, requireRole('student'));

router.get('/dashboard', async (req, res) => {
  try {
    const studentId = req.auth.linked_id;
    const summary = await computeStudentAttendanceSummary(studentId);
    if (!summary) {
      return res.status(404).json({ ok: false, error: 'Student profile not found.' });
    }
    return res.json({ ok: true, ...summary });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to load student dashboard.' });
  }
});

router.post('/scan', async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ ok: false, code: 'INVALID_QR', error: 'Invalid QR code.' });
    }

    const result = await recordQrScan({
      token: token.trim(),
      studentId: req.auth.linked_id,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        code: result.code,
        error: result.error,
      });
    }

    const socketBus = req.app.get('socketBus');
    socketBus?.emitAttendanceMarked({
      session: result.session,
      records: result.records,
      studentId: req.auth.linked_id,
    });

    return res.status(201).json({
      ok: true,
      message: result.message,
      record: result.record,
      session: result.session,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Error processing QR attendance scan.' });
  }
});

router.get('/history', async (req, res) => {
  try {
    const summary = await computeStudentAttendanceSummary(req.auth.linked_id);
    if (!summary) {
      return res.status(404).json({ ok: false, error: 'Student profile not found.' });
    }

    let items = summary.history;
    const { subjectId, status, date } = req.query;

    if (subjectId && subjectId !== 'all') {
      items = items.filter((i) => i.subject_id === subjectId);
    }
    if (status && status !== 'all') {
      items = items.filter((i) => i.status === status);
    }
    if (date) {
      items = items.filter((i) => String(i.date || '').startsWith(String(date)));
    }

    return res.json({
      ok: true,
      history: items,
      subjects: summary.subject_breakdown,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Failed to retrieve attendance history.' });
  }
});

export default router;
