const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const currentLevel = LEVELS[process.env.LOG_LEVEL || 'info'] ?? LEVELS.info;

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  const blockedKeys = ['password', 'passwordHash', 'password_hash', 'secret', 'token', 'qrToken', 'jwt', 'cookie'];
  const clean = {};
  for (const [k, v] of Object.entries(meta)) {
    if (blockedKeys.some((b) => k.toLowerCase().includes(b.toLowerCase()))) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

function log(level, message, meta = undefined) {
  if (LEVELS[level] < currentLevel) return;
  const ts = new Date().toISOString();
  const base = `[${ts}] [${level.toUpperCase()}] ${message}`;
  if (meta !== undefined) {
    const safe = sanitizeMeta(meta);
    if (level === 'error') {
      console.error(base, safe);
    } else if (level === 'warn') {
      console.warn(base, safe);
    } else {
      console.log(base, safe);
    }
  } else if (level === 'error') {
    console.error(base);
  } else if (level === 'warn') {
    console.warn(base);
  } else {
    console.log(base);
  }
}

export const logger = {
  debug: (msg, meta) => log('debug', msg, meta),
  info: (msg, meta) => log('info', msg, meta),
  warn: (msg, meta) => log('warn', msg, meta),
  error: (msg, meta) => log('error', msg, meta),
};
