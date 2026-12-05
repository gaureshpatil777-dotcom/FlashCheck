import React, { useEffect, useState, useCallback } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { apiFetch, apiUrl } from './services/api';
import { useSocket } from './hooks/useSocket';

type Role = 'student' | 'teacher' | 'management';

interface AuthUser {
  user_id: string;
  username: string;
  role: Role;
  linked_id: string;
  full_name: string;
  email: string;
  student?: any;
  teacher?: any;
}

function LoginPage({ onLogin }: { onLogin: (u: AuthUser) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('DemoPass@2026');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: true; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onLogin(res.user);
    } catch (err: any) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-8 space-y-6">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-indigo-600">College Portal</span>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Smart Attendance System</h1>
          <p className="text-sm text-slate-500 mt-1">Sign in with management-issued credentials.</p>
        </div>
        {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm border border-red-200">{error}</div>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700">Username</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2.5 text-sm"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
        <div className="pt-2 border-t border-slate-100">
          <p className="text-xs text-slate-500 mb-2">Demo quick fill (DemoPass@2026):</p>
          <div className="flex flex-wrap gap-1.5">
            {['admin', 'teacher1', 'teacher2', 'student1', 'student2', 'student3'].map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => {
                  setUsername(u);
                  setPassword('DemoPass@2026');
                }}
                className="px-2.5 py-1 text-xs rounded-md bg-slate-100 hover:bg-indigo-50 text-slate-700"
              >
                {u}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function StudentPortal({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [tab, setTab] = useState<'dashboard' | 'scan' | 'history' | 'profile'>('dashboard');
  const [data, setData] = useState<any>(null);
  const [scanMsg, setScanMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  const loadDashboard = useCallback(async () => {
    const res = await apiFetch('/api/student/dashboard');
    setData(res);
  }, []);

  const { socket, connected } = useSocket(true, loadDashboard);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!socket) return;
    const handler = () => loadDashboard();
    socket.on('student:attendance_changed', handler);
    return () => {
      socket.off('student:attendance_changed', handler);
    };
  }, [socket, loadDashboard]);

  const submitToken = async (token: string) => {
    setScanMsg(null);
    try {
      const res = await apiFetch<{ ok: true; message: string }>('/api/student/scan', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      setScanMsg({ ok: true, text: res.message });
      loadDashboard();
    } catch (err: any) {
      setScanMsg({ ok: false, text: err.message });
    }
  };

  useEffect(() => {
    if (tab !== 'scan') return;
    const qrRegionId = 'qr-reader-box';
    const scanner = new Html5Qrcode(qrRegionId);
    let stopped = false;

    scanner
      .start(
        { facingMode },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          if (!stopped) {
            stopped = true;
            scanner.stop().catch(() => {});
            submitToken(decodedText);
          }
        },
        () => {}
      )
      .catch(() => {
        setScanMsg({
          ok: false,
          text: window.isSecureContext
            ? 'Camera permission denied or unavailable on this device.'
            : 'Camera requires HTTPS on LAN. Use mkcert HTTPS or paste token below.',
        });
      });

    return () => {
      stopped = true;
      scanner.stop().catch(() => {});
    };
  }, [tab, facingMode]);

  return (
    <div className="min-h-screen pb-20 bg-slate-50">
      <header className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
        <div>
          <p className="text-xs text-indigo-300">{data?.profile?.roll_number || user.username}</p>
          <h1 className="font-semibold text-base">{user.full_name}</h1>
        </div>
        <span className={`text-xs px-2 py-0.5 rounded-full ${connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
          {connected ? 'Live' : 'Offline'}
        </span>
      </header>

      <main className="p-4 max-w-lg mx-auto space-y-4">
        {tab === 'dashboard' && data && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <p className="text-xs text-slate-500">Overall Attendance</p>
                <p className="text-2xl font-bold text-indigo-600 mt-1">{data.summary.overall_percentage}%</p>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <p className="text-xs text-slate-500">Conducted / Attended</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">
                  {data.summary.classes_attended}/{data.summary.total_classes_conducted}
                </p>
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <h2 className="font-semibold text-sm text-slate-800">Subject Breakdown</h2>
              {data.subject_breakdown.map((s: any) => (
                <div key={s.subject_id} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium">{s.subject_name}</span>
                    <span>{s.attended}/{s.total_classes} ({s.percentage}%)</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className="h-full bg-indigo-600" style={{ width: `${s.percentage}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'scan' && (
          <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm">Scan Classroom QR</h2>
              <button
                type="button"
                onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                className="text-xs px-2.5 py-1 rounded bg-slate-100"
              >
                Switch Camera ({facingMode === 'environment' ? 'Rear' : 'Front'})
              </button>
            </div>
            <div id="qr-reader-box" className="w-full rounded-lg overflow-hidden bg-slate-900 min-h-[240px]" />
            {scanMsg && (
              <div className={`p-3 rounded-lg text-sm ${scanMsg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                {scanMsg.text}
              </div>
            )}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <p className="text-xs text-slate-500">Or submit scanned token payload directly:</p>
              <div className="flex gap-2">
                <input
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="Paste QR token..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => submitToken(manualToken)}
                  className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium"
                >
                  Verify
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'history' && data && (
          <div className="bg-white rounded-xl border border-slate-200 divide-y">
            {data.history.map((h: any) => (
              <div key={h.attendance_id} className="p-3 flex items-center justify-between text-sm">
                <div>
                  <p className="font-medium text-slate-900">{h.subject_name}</p>
                  <p className="text-xs text-slate-500">{new Date(h.date).toLocaleString()}</p>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium capitalize ${
                  h.status === 'present' ? 'bg-emerald-100 text-emerald-800' :
                  h.status === 'absent' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                }`}>
                  {h.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {tab === 'profile' && data && (
          <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3 text-sm">
            <p><span className="text-slate-500">Name:</span> {data.profile.full_name}</p>
            <p><span className="text-slate-500">Student ID:</span> {data.profile.student_id}</p>
            <p><span className="text-slate-500">Roll Number:</span> {data.profile.roll_number}</p>
            <p><span className="text-slate-500">Class / Div:</span> {data.profile.class_name} - {data.profile.division}</p>
            <p><span className="text-slate-500">Email:</span> {data.profile.email}</p>
            <button onClick={onLogout} className="w-full mt-2 py-2 rounded-lg bg-red-600 text-white font-medium">
              Logout
            </button>
          </div>
        )}
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 grid grid-cols-4 text-xs">
        {(['dashboard', 'scan', 'history', 'profile'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`py-3 font-medium capitalize ${tab === t ? 'text-indigo-600 bg-indigo-50/50' : 'text-slate-600'}`}
          >
            {t === 'scan' ? 'Scan QR' : t}
          </button>
        ))}
      </nav>
    </div>
  );
}

function TeacherPortal({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [overview, setOverview] = useState<any>(null);
  const [selectedAssignment, setSelectedAssignment] = useState('');
  const [qr, setQr] = useState<any>(null);
  const [secondsLeft, setSecondsLeft] = useState(15);
  const [error, setError] = useState('');

  const loadOverview = useCallback(async () => {
    const res = await apiFetch('/api/teacher/overview');
    setOverview(res);
    if (!selectedAssignment && res.assignments?.length > 0) {
      setSelectedAssignment(res.assignments[0].assignment_id);
    }
  }, [selectedAssignment]);

  const { socket, connected } = useSocket(true, loadOverview);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadOverview();
    socket.on('attendance:updated', refresh);
    socket.on('session:ended', refresh);
    return () => {
      socket.off('attendance:updated', refresh);
      socket.off('session:ended', refresh);
    };
  }, [socket, loadOverview]);

  const activeSession = overview?.active_session;

  useEffect(() => {
    if (!activeSession?.session_id) {
      setQr(null);
      return;
    }
    let cancelled = false;
    const fetchQr = async () => {
      try {
        const res = await apiFetch(`/api/teacher/sessions/${activeSession.session_id}/qr`);
        if (!cancelled) {
          setQr(res.qr);
          setSecondsLeft(res.qr.ttlSeconds || 15);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      }
    };
    fetchQr();
    const rotateTimer = setInterval(fetchQr, 15000);
    const tickTimer = setInterval(() => {
      setSecondsLeft((s) => (s > 1 ? s - 1 : 15));
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(rotateTimer);
      clearInterval(tickTimer);
    };
  }, [activeSession?.session_id]);

  const handleStart = async () => {
    setError('');
    const asg = overview?.assignments?.find((a: any) => a.assignment_id === selectedAssignment);
    if (!asg) return;
    try {
      await apiFetch('/api/teacher/sessions/start', {
        method: 'POST',
        body: JSON.stringify({ classId: asg.class_id, division: asg.division, subjectId: asg.subject_id }),
      });
      loadOverview();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleEnd = async () => {
    if (!activeSession) return;
    try {
      await apiFetch(`/api/teacher/sessions/${activeSession.session_id}/end`, { method: 'POST' });
      loadOverview();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="font-bold text-lg">Teacher Attendance Console</h1>
          <p className="text-xs text-slate-300">{user.full_name} • Socket: {connected ? 'Connected' : 'Reconnecting'}</p>
        </div>
        <button onClick={onLogout} className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs">Logout</button>
      </header>

      <main className="max-w-6xl mx-auto p-6 space-y-6">
        {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</div>}

        {!activeSession ? (
          <div className="bg-white p-6 rounded-xl border border-slate-200 flex flex-wrap items-end gap-4">
            <div className="flex-1 min-w-[240px]">
              <label className="block text-xs font-medium text-slate-600 mb-1">Assigned Class & Subject</label>
              <select
                value={selectedAssignment}
                onChange={(e) => setSelectedAssignment(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {overview?.assignments?.map((a: any) => (
                  <option key={a.assignment_id} value={a.assignment_id}>
                    {a.class_name} (Div {a.division}) — {a.subject_code}: {a.subject_name}
                  </option>
                ))}
              </select>
            </div>
            <button onClick={handleStart} className="px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium">
              Start Attendance Session
            </button>
          </div>
        ) : (
          <div className="grid md:grid-cols-3 gap-6">
            <div className="bg-white p-6 rounded-xl border border-slate-200 flex flex-col items-center text-center space-y-3">
              <span className="text-xs font-semibold uppercase text-indigo-600">Dynamic QR (Rotates every 15s)</span>
              <div className="w-64 h-64 flex items-center justify-center border rounded-xl bg-white">
                {qr?.qrDataUrl ? <img src={qr.qrDataUrl} alt="Attendance QR" className="w-60 h-60" /> : <span className="text-xs text-slate-400">Generating...</span>}
              </div>
              <p className="text-sm font-semibold text-slate-800">Refreshes in {secondsLeft}s</p>
              <p className="text-xs text-slate-500">{activeSession.subject_name} • {activeSession.class_name} Div {activeSession.division}</p>
              <button onClick={handleEnd} className="w-full py-2 rounded-lg bg-red-600 text-white text-sm font-medium">
                End Session & Mark Remaining Absent
              </button>
            </div>

            <div className="md:col-span-2 bg-white p-6 rounded-xl border border-slate-200 space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="font-semibold text-base">Live Attendance Roster</h2>
                <div className="text-xs space-x-3">
                  <span className="text-emerald-700 font-semibold">Present: {activeSession.present_count}</span>
                  <span className="text-amber-700 font-semibold">Remaining: {activeSession.remaining_count}</span>
                  <span className="text-slate-600">Total: {activeSession.total_enrolled}</span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Roll No</th>
                      <th className="py-2 px-3">Student Name</th>
                      <th className="py-2 px-3">Time</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {overview?.active_records?.map((r: any) => (
                      <tr key={r.student_id}>
                        <td className="py-2 px-3 font-mono text-xs">{r.roll_number}</td>
                        <td className="py-2 px-3">{r.student_name}</td>
                        <td className="py-2 px-3 text-xs text-slate-500">{r.marked_at ? new Date(r.marked_at).toLocaleTimeString() : '—'}</td>
                        <td className="py-2 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                            r.status === 'present' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                          }`}>{r.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-3">
          <h2 className="font-semibold text-base">Recent Sessions</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 px-3">Subject</th>
                  <th className="py-2 px-3">Class</th>
                  <th className="py-2 px-3">Started</th>
                  <th className="py-2 px-3">Present / Absent</th>
                  <th className="py-2 px-3">Export</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {overview?.sessions?.map((s: any) => (
                  <tr key={s.session_id}>
                    <td className="py-2 px-3 font-medium">{s.subject_name}</td>
                    <td className="py-2 px-3">{s.class_name} ({s.division})</td>
                    <td className="py-2 px-3 text-xs">{new Date(s.started_at).toLocaleString()}</td>
                    <td className="py-2 px-3 text-xs">{s.present_count} / {s.absent_count}</td>
                    <td className="py-2 px-3">
                      <a href={apiUrl(`/api/teacher/sessions/${s.session_id}/export`)} className="text-indigo-600 hover:underline text-xs font-medium">
                        Download CSV
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}

function ManagementPortal({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [dash, setDash] = useState<any>(null);
  const [demoStatus, setDemoStatus] = useState<any>(null);
  const [msg, setMsg] = useState('');

  const loadAll = useCallback(async () => {
    const [d, dm] = await Promise.all([
      apiFetch('/api/management/dashboard'),
      apiFetch('/api/management/demo/status'),
    ]);
    setDash(d);
    setDemoStatus(dm);
  }, []);

  const { socket, connected } = useSocket(true, loadAll);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadAll();
    socket.on('attendance:updated', refresh);
    socket.on('session:started', refresh);
    socket.on('session:ended', refresh);
    socket.on('catalog:updated', refresh);
    return () => {
      socket.off('attendance:updated', refresh);
      socket.off('session:started', refresh);
      socket.off('session:ended', refresh);
      socket.off('catalog:updated', refresh);
    };
  }, [socket, loadAll]);

  const runDemoAction = async (endpoint: string) => {
    const res = await apiFetch(endpoint, { method: 'POST' });
    setMsg(`Demo operation completed (${res.idempotent ? 'already initialized' : 'updated'}).`);
    loadAll();
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="font-bold text-lg">College Management Dashboard</h1>
          <p className="text-xs text-slate-300">{user.full_name} • Real-Time Sync: {connected ? 'Active' : 'Offline'}</p>
        </div>
        <button onClick={onLogout} className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs">Logout</button>
      </header>

      <main className="max-w-6xl mx-auto p-6 space-y-6">
        {msg && <div className="p-3 rounded-lg bg-indigo-50 text-indigo-800 text-sm">{msg}</div>}
        {dash && (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200"><p className="text-xs text-slate-500">Students</p><p className="text-2xl font-bold">{dash.counts.total_students}</p></div>
            <div className="bg-white p-4 rounded-xl border border-slate-200"><p className="text-xs text-slate-500">Teachers</p><p className="text-2xl font-bold">{dash.counts.total_teachers}</p></div>
            <div className="bg-white p-4 rounded-xl border border-slate-200"><p className="text-xs text-slate-500">Classes</p><p className="text-2xl font-bold">{dash.counts.total_classes_divisions}</p></div>
            <div className="bg-white p-4 rounded-xl border border-slate-200"><p className="text-xs text-slate-500">Subjects</p><p className="text-2xl font-bold">{dash.counts.total_subjects}</p></div>
            <div className="bg-white p-4 rounded-xl border border-slate-200"><p className="text-xs text-slate-500">Sessions</p><p className="text-2xl font-bold">{dash.counts.total_sessions}</p></div>
            <div className="bg-white p-4 rounded-xl border border-slate-200"><p className="text-xs text-slate-500">Attendance</p><p className="text-2xl font-bold text-indigo-600">{dash.counts.overall_attendance_percentage}%</p></div>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-3">
            <h2 className="font-semibold text-base">Recent Activity (Live)</h2>
            {dash?.recent_activity?.map((a: any) => (
              <div key={a.id} className="border-b border-slate-100 pb-2 text-sm">
                <p className="font-medium text-slate-900">{a.title}</p>
                <p className="text-xs text-slate-500">{a.detail}</p>
              </div>
            ))}
          </div>

          <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
            <h2 className="font-semibold text-base">Demo Dataset & CSV Reports</h2>
            <p className="text-xs text-slate-600">
              Demo Status: <strong>{demoStatus?.status?.initialized ? 'Initialized' : 'Not Initialized'}</strong> • Genuine Students: {demoStatus?.status?.genuine_counts?.students ?? 0}
            </p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => runDemoAction('/api/management/demo/initialize')} className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium">
                Initialize Demo Data
              </button>
              <button onClick={() => runDemoAction('/api/management/demo/reset')} className="px-3 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium">
                Safe Demo Reset
              </button>
              <a href={apiUrl('/api/management/reports/export?type=session')} className="px-3 py-2 rounded-lg bg-slate-800 text-white text-xs font-medium">
                Export Attendance CSV
              </a>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    apiFetch<{ ok: true; user: AuthUser }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  const handleLogin = (u: AuthUser) => {
    setUser(u);
    navigate(`/${u.role}`);
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    navigate('/login');
  };

  if (checking) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">Loading session...</div>;
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={`/${user.role}`} replace /> : <LoginPage onLogin={handleLogin} />} />
      <Route
        path="/student/*"
        element={user?.role === 'student' ? <StudentPortal user={user} onLogout={handleLogout} /> : <Navigate to="/login" replace />}
      />
      <Route
        path="/teacher/*"
        element={user?.role === 'teacher' ? <TeacherPortal user={user} onLogout={handleLogout} /> : <Navigate to="/login" replace />}
      />
      <Route
        path="/management/*"
        element={user?.role === 'management' ? <ManagementPortal user={user} onLogout={handleLogout} /> : <Navigate to="/login" replace />}
      />
      <Route path="*" element={<Navigate to={user ? `/${user.role}` : '/login'} replace />} />
    </Routes>
  );
}
