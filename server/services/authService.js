import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../utils/config.js';
import { readTable, writeTable } from '../storage/csvStore.js';

export async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, config.bcryptRounds);
}

export async function verifyPassword(plainPassword, hash) {
  if (!hash) return false;
  return bcrypt.compare(plainPassword, hash);
}

export function signAuthToken(payload) {
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: `${config.tokenExpiryMinutes}m`,
  });
}

export function verifyAuthToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

export async function buildUserSessionProfile(userRow, dataDir = config.dataDir) {
  const profile = {
    user_id: userRow.user_id,
    username: userRow.username,
    role: userRow.role,
    linked_id: userRow.linked_id,
    is_active: userRow.is_active === 'true' || userRow.is_active === true,
    full_name: userRow.username,
    email: '',
    student: null,
    teacher: null,
  };

  if (userRow.role === 'student' && userRow.linked_id) {
    const students = await readTable('students', dataDir);
    const classes = await readTable('classes', dataDir);
    const st = students.find((s) => s.student_id === userRow.linked_id);
    if (st) {
      const cls = classes.find((c) => c.class_id === st.class_id);
      profile.full_name = st.full_name;
      profile.email = st.email;
      profile.student = {
        ...st,
        class_name: cls ? cls.name : st.class_id,
        department: cls ? cls.department : '',
        semester: cls ? cls.semester : '',
      };
    }
  } else if (userRow.role === 'teacher' && userRow.linked_id) {
    const teachers = await readTable('teachers', dataDir);
    const tc = teachers.find((t) => t.teacher_id === userRow.linked_id);
    if (tc) {
      profile.full_name = tc.full_name;
      profile.email = tc.email;
      profile.teacher = tc;
    }
  } else if (userRow.role === 'management') {
    profile.full_name = 'College Administration';
  }

  return profile;
}

export async function authenticateUser(username, password, dataDir = config.dataDir) {
  const users = await readTable('auth_users', dataDir);
  const normalized = String(username || '').trim().toLowerCase();
  const user = users.find((u) => u.username.trim().toLowerCase() === normalized);

  if (!user) {
    return { ok: false, error: 'Invalid username or password.' };
  }
  if (user.is_active !== 'true' && user.is_active !== true) {
    return { ok: false, error: 'This account is inactive. Contact administration.' };
  }

  if (user.role === 'student' && user.linked_id) {
    const students = await readTable('students', dataDir);
    const st = students.find((s) => s.student_id === user.linked_id);
    if (st && st.status !== 'active') {
      return { ok: false, error: 'Student account is inactive.' };
    }
  }

  if (user.role === 'teacher' && user.linked_id) {
    const teachers = await readTable('teachers', dataDir);
    const tc = teachers.find((t) => t.teacher_id === user.linked_id);
    if (tc && tc.status !== 'active') {
      return { ok: false, error: 'Teacher account is inactive.' };
    }
  }

  const valid = await verifyPassword(String(password || ''), user.password_hash);
  if (!valid) {
    return { ok: false, error: 'Invalid username or password.' };
  }

  const profile = await buildUserSessionProfile(user, dataDir);
  const tokenPayload = {
    user_id: user.user_id,
    username: user.username,
    role: user.role,
    linked_id: user.linked_id,
    full_name: profile.full_name,
  };
  const token = signAuthToken(tokenPayload);
  return { ok: true, token, user: profile };
}

export async function changeUserPassword(userId, currentPassword, newPassword, dataDir = config.dataDir) {
  if (!newPassword || String(newPassword).length < 6) {
    return { ok: false, error: 'New password must be at least 6 characters long.' };
  }
  const users = await readTable('auth_users', dataDir);
  const idx = users.findIndex((u) => u.user_id === userId);
  if (idx === -1) {
    return { ok: false, error: 'User not found.' };
  }
  const valid = await verifyPassword(String(currentPassword || ''), users[idx].password_hash);
  if (!valid) {
    return { ok: false, error: 'Current password is incorrect.' };
  }
  users[idx].password_hash = await hashPassword(String(newPassword));
  users[idx].updated_at = new Date().toISOString();
  await writeTable('auth_users', users, dataDir);
  return { ok: true };
}
