import { Server } from 'socket.io';
import { config } from '../utils/config.js';
import { verifyAuthToken, buildUserSessionProfile } from '../services/authService.js';
import { readTable } from '../storage/csvStore.js';
import { logger } from '../utils/logger.js';

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

export function createSocketServer(httpServer, corsOriginHandler) {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOriginHandler,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const handshakeToken =
        socket.handshake.auth?.token ||
        (socket.handshake.headers?.authorization?.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : null) ||
        parseCookies(socket.handshake.headers?.cookie || '')[config.cookieName];

      const decoded = verifyAuthToken(handshakeToken);
      if (!decoded || !decoded.user_id) {
        return next(new Error('UNAUTHORIZED'));
      }

      const users = await readTable('auth_users');
      const user = users.find((u) => u.user_id === decoded.user_id);
      if (!user || (user.is_active !== 'true' && user.is_active !== true)) {
        return next(new Error('UNAUTHORIZED'));
      }

      const profile = await buildUserSessionProfile(user);
      socket.user = {
        user_id: user.user_id,
        username: user.username,
        role: user.role,
        linked_id: user.linked_id,
        full_name: profile.full_name,
      };
      return next();
    } catch (err) {
      logger.warn('Socket authentication failed', { error: err.message });
      return next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { role, linked_id, user_id } = socket.user;
    socket.join(`role:${role}`);
    socket.join(`user:${user_id}`);
    if (role === 'student' && linked_id) {
      socket.join(`student:${linked_id}`);
    } else if (role === 'teacher' && linked_id) {
      socket.join(`teacher:${linked_id}`);
    }

    logger.debug('Socket connected', { socketId: socket.id, role, user_id });

    // Only teachers who own the session or management may subscribe to live session room
    socket.on('session:subscribe', async ({ sessionId }, ack) => {
      try {
        if (!sessionId) {
          return ack?.({ ok: false, error: 'Session ID is required.' });
        }
        if (role === 'student') {
          return ack?.({ ok: false, error: 'Students cannot subscribe to raw teacher session streams.' });
        }
        const sessions = await readTable('sessions');
        const sess = sessions.find((s) => s.session_id === sessionId);
        if (!sess) {
          return ack?.({ ok: false, error: 'Session not found.' });
        }
        if (role === 'teacher' && sess.teacher_id !== linked_id) {
          return ack?.({ ok: false, error: 'You are not assigned to this session.' });
        }
        socket.join(`session:${sessionId}`);
        return ack?.({ ok: true, sessionId });
      } catch (err) {
        return ack?.({ ok: false, error: err.message });
      }
    });

    socket.on('disconnect', () => {
      logger.debug('Socket disconnected', { socketId: socket.id, role, user_id });
    });
  });

  return {
    io,
    emitAttendanceMarked({ session, records, studentId }) {
      io.to('role:management').emit('attendance:updated', {
        type: 'marked',
        session,
        records,
        studentId,
      });
      if (session?.teacher_id) {
        io.to(`teacher:${session.teacher_id}`).emit('attendance:updated', {
          type: 'marked',
          session,
          records,
          studentId,
        });
      }
      if (session?.session_id) {
        io.to(`session:${session.session_id}`).emit('attendance:updated', {
          type: 'marked',
          session,
          records,
          studentId,
        });
      }
      if (studentId) {
        io.to(`student:${studentId}`).emit('student:attendance_changed', {
          sessionId: session?.session_id,
          status: 'present',
        });
      }
    },
    emitSessionStarted({ session, records }) {
      io.to('role:management').emit('session:started', { session, records });
      if (session?.teacher_id) {
        io.to(`teacher:${session.teacher_id}`).emit('session:started', { session, records });
      }
    },
    emitSessionEnded({ session, records, autoAbsentCount }) {
      io.to('role:management').emit('session:ended', { session, records, autoAbsentCount });
      if (session?.teacher_id) {
        io.to(`teacher:${session.teacher_id}`).emit('session:ended', { session, records, autoAbsentCount });
      }
      if (session?.session_id) {
        io.to(`session:${session.session_id}`).emit('session:ended', { session, records, autoAbsentCount });
      }
      io.to('role:student').emit('student:attendance_changed', {
        sessionId: session?.session_id,
        status: 'finalized',
      });
    },
    emitAttendanceCorrected({ session, records, studentId, auditLog }) {
      io.to('role:management').emit('attendance:corrected', { session, records, studentId, auditLog });
      if (session?.teacher_id) {
        io.to(`teacher:${session.teacher_id}`).emit('attendance:corrected', { session, records, studentId, auditLog });
      }
      if (studentId) {
        io.to(`student:${studentId}`).emit('student:attendance_changed', {
          sessionId: session?.session_id,
          status: 'corrected',
        });
      }
    },
    emitCatalogUpdated(entity) {
      io.emit('catalog:updated', { entity, timestamp: new Date().toISOString() });
    },
  };
}
