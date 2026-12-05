import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(projectRoot, '.env') });

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(projectRoot, process.env.DATA_DIR || './data'),
  projectRoot,
  clientDistDir: path.resolve(projectRoot, 'client/dist'),
  jwtSecret: process.env.JWT_SECRET || 'dev-jwt-secret-change-in-production-2026',
  qrSigningSecret: process.env.QR_SIGNING_SECRET || 'dev-qr-secret-change-in-production-2026',
  cookieSecret: process.env.COOKIE_SECRET || 'dev-cookie-secret-change-in-production-2026',
  tokenExpiryMinutes: Number(process.env.TOKEN_EXPIRY_MINUTES || 720),
  qrRotationSeconds: Number(process.env.QR_ROTATION_SECONDS || 15),
  demoDefaultPassword: process.env.DEMO_DEFAULT_PASSWORD || 'DemoPass@2026',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 10),
  sslKeyPath: process.env.SSL_KEY_PATH ? path.resolve(projectRoot, process.env.SSL_KEY_PATH) : '',
  sslCertPath: process.env.SSL_CERT_PATH ? path.resolve(projectRoot, process.env.SSL_CERT_PATH) : '',
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  cookieName: 'sas_auth_token',
};
