import crypto from 'crypto';
import QRCode from 'qrcode';
import { config } from '../utils/config.js';

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function createSignedQrToken(sessionId, nowMs = Date.now(), ttlSeconds = config.qrRotationSeconds) {
  const issuedAtMs = nowMs;
  const expiresAtMs = nowMs + ttlSeconds * 1000;
  const nonce = crypto.randomBytes(10).toString('hex');

  const payloadObj = {
    sid: sessionId,
    iat: issuedAtMs,
    exp: expiresAtMs,
    nonce,
  };

  const encodedPayload = base64UrlEncode(JSON.stringify(payloadObj));
  const signature = crypto
    .createHmac('sha256', config.qrSigningSecret)
    .update(encodedPayload)
    .digest();
  const encodedSig = base64UrlEncode(signature);

  return {
    token: `${encodedPayload}.${encodedSig}`,
    sessionId,
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
    ttlSeconds,
  };
}

export function verifyQrToken(tokenString, nowMs = Date.now()) {
  if (!tokenString || typeof tokenString !== 'string') {
    return { valid: false, code: 'INVALID_QR', error: 'Invalid QR code.' };
  }

  const parts = tokenString.trim().split('.');
  if (parts.length !== 2) {
    return { valid: false, code: 'INVALID_QR', error: 'Invalid QR code.' };
  }

  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) {
    return { valid: false, code: 'INVALID_QR', error: 'Invalid QR code.' };
  }

  const expectedSig = crypto
    .createHmac('sha256', config.qrSigningSecret)
    .update(encodedPayload)
    .digest();
  const expectedEncodedSig = base64UrlEncode(expectedSig);

  const sigBuf = Buffer.from(encodedSig, 'utf8');
  const expBuf = Buffer.from(expectedEncodedSig, 'utf8');

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, code: 'INVALID_SIGNATURE', error: 'Invalid QR code.' };
  }

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload));
  } catch {
    return { valid: false, code: 'INVALID_QR', error: 'Invalid QR code.' };
  }

  if (!payload || typeof payload.sid !== 'string' || typeof payload.exp !== 'number' || typeof payload.nonce !== 'string') {
    return { valid: false, code: 'INVALID_QR', error: 'Invalid QR code.' };
  }

  if (nowMs > payload.exp) {
    return {
      valid: false,
      code: 'EXPIRED_QR',
      error: 'QR code expired. Please scan the latest QR code.',
      sessionId: payload.sid,
    };
  }

  return {
    valid: true,
    sessionId: payload.sid,
    issuedAtMs: payload.iat,
    expiresAtMs: payload.exp,
    nonce: payload.nonce,
  };
}

export async function generateQrDataUrl(tokenString) {
  return QRCode.toDataURL(tokenString, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 320,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}
