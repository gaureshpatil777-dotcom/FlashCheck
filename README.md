# Smart Attendance Management System

Full-stack college Smart Attendance Management System built with React, TypeScript, Tailwind CSS, Node.js, Express, Socket.IO, and persistent CSV storage.

## Quick Setup & Run

1. Install dependencies & configure environment:
   ```bash
   cp .env.example .env
   npm run install:all
   npm run seed
   ```
2. Run backend tests:
   ```bash
   npm test
   ```
3. Build frontend and start single authoritative backend (`0.0.0.0:3000`):
   ```bash
   npm run build
   npm start
   ```
   *(For local development with Vite hot-reload: `npm run dev`)*

## Local LAN & HTTPS (`mkcert`) Setup for Mobile Camera Scanning

1. Find your laptop's LAN IP (`ipconfig` on Windows, `ipconfig getifaddr en0` on macOS, `hostname -I` on Linux).
2. Generate a trusted local HTTPS certificate:
   ```bash
   mkcert -install
   mkdir -p certs
   mkcert -key-file certs/dev-key.pem -cert-file certs/dev-cert.pem localhost 127.0.0.1 ::1 <LAPTOP-LAN-IP>
   ```
3. Set `SSL_KEY_PATH=./certs/dev-key.pem` and `SSL_CERT_PATH=./certs/dev-cert.pem` in `.env`.
4. Copy `$(mkcert -CAROOT)/rootCA.pem` (never `rootCA-key.pem` or `dev-key.pem`) to your Android phone and install it via **Settings > Security > Encryption & credentials > Install a certificate > CA certificate**.
5. Open `https://<LAPTOP-LAN-IP>:3000/login` across your management device, teacher PC, and student smartphone.

## Demo Credentials (`DEMO_DEFAULT_PASSWORD=DemoPass@2026`)
- **Management**: `admin`
- **Teachers**: `teacher1`, `teacher2`
- **Students**: `student1`, `student2`, `student3`
