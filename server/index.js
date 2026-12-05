import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './utils/config.js';
import { ensureDataFiles } from './storage/csvStore.js';
import { createSocketServer } from './sockets/socketManager.js';
import authRoutes from './routes/authRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import teacherRoutes from './routes/teacherRoutes.js';
import managementRoutes from './routes/managementRoutes.js';
import { logger } from './utils/logger.js';

function createCorsOriginChecker() {
  return (origin, callback) => {
    if (!origin) return callback(null, true);
    if (config.allowedOrigins.length === 0) {
      return callback(null, true);
    }
    if (config.allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS policy'));
  };
}

export async function createAppServer({ dataDir = config.dataDir } = {}) {
  config.dataDir = dataDir;
  await ensureDataFiles(dataDir);

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const corsChecker = createCorsOriginChecker();
  app.use(cors({ origin: corsChecker, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser(config.cookieSecret));

  const hasSsl = Boolean(config.sslKeyPath && config.sslCertPath && fs.existsSync(config.sslKeyPath) && fs.existsSync(config.sslCertPath));

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      status: 'healthy',
      httpsEnabled: hasSsl,
      qrRotationSeconds: config.qrRotationSeconds,
      serverTime: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/teacher', teacherRoutes);
  app.use('/api/management', managementRoutes);

  // Serve built React app when available
  const indexHtmlPath = path.join(config.clientDistDir, 'index.html');
  if (fs.existsSync(config.clientDistDir) && fs.existsSync(indexHtmlPath)) {
    app.use(express.static(config.clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        return next();
      }
      return res.sendFile(indexHtmlPath);
    });
  }

  // Centralized error handler
  app.use((err, req, res, next) => {
    logger.error('Unhandled request error', { path: req.path, error: err.message });
    if (res.headersSent) return next(err);
    const status = err.code === 'MALFORMED_CSV' ? 500 : 500;
    return res.status(status).json({
      ok: false,
      error: err.message || 'Internal server error.',
    });
  });

  let server;
  if (hasSsl) {
    const sslOptions = {
      key: fs.readFileSync(config.sslKeyPath),
      cert: fs.readFileSync(config.sslCertPath),
    };
    server = https.createServer(sslOptions, app);
  } else {
    if (config.sslKeyPath || config.sslCertPath) {
      logger.warn('SSL key/cert paths configured but one or both files were not found; falling back to HTTP.', {
        sslKeyPath: config.sslKeyPath,
        sslCertPath: config.sslCertPath,
      });
    }
    server = http.createServer(app);
  }

  const socketBus = createSocketServer(server, corsChecker);
  app.set('socketBus', socketBus);

  return { app, server, io: socketBus.io, socketBus, hasSsl };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

import { fileURLToPath } from 'url';

if (isDirectRun) {
  createAppServer()
    .then(({ server, hasSsl }) => {
      server.listen(config.port, config.host, () => {
        const protocol = hasSsl ? 'https' : 'http';
        logger.info(`Smart Attendance server listening on ${protocol}://${config.host}:${config.port}`, {
          dataDir: config.dataDir,
          httpsEnabled: hasSsl,
        });
      });
    })
    .catch((err) => {
      logger.error('Failed to start server', { error: err.message });
      process.exit(1);
    });
}
