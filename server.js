import express from 'express';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import {
  clearHostSessionCookie,
  HostSecurity,
  requireHostCsrf,
  requireHostRequest,
  setHostSessionCookie
} from './server/hostSecurity.js';

import TeamManager from './server/teamManager.js';
import QuizEngine from './server/quizEngine.js';
import { setupSocketIO } from './server/socket.js';
import { validateQuizData } from './server/quizValidator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new Error('PORT must be a valid TCP port number.');
}

function buildTrustedOrigins() {
  const origins = new Set();
  const hostnames = new Set(['localhost', '127.0.0.1', os.hostname().toLowerCase()]);
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const iface of interfaces || []) {
      if (iface.family === 'IPv4' && !iface.internal) hostnames.add(iface.address);
    }
  }
  for (const hostname of hostnames) origins.add(`http://${hostname}:${PORT}`);
  for (const configured of String(process.env.QUIZLAN_TRUSTED_ORIGINS || '').split(',')) {
    const value = configured.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      if (['http:', 'https:'].includes(url.protocol) && url.origin === value.replace(/\/$/, '')) origins.add(url.origin);
    } catch {
      console.warn('[QuizLAN] Ignoring an invalid QUIZLAN_TRUSTED_ORIGINS entry.');
    }
  }
  return origins;
}

const trustedOrigins = buildTrustedOrigins();
const hostSecurity = new HostSecurity();
const hostSessionMiddleware = hostSecurity.createExpressMiddleware();
const isTrustedOrigin = (origin) => {
  if (typeof origin !== 'string' || origin === 'null') return false;
  try { return trustedOrigins.has(new URL(origin).origin); } catch { return false; }
};
const isTrustedRequestOrigin = (req) => {
  const origin = req.get('origin');
  const candidate = origin || req.get('referer');
  if (!candidate) return false;
  try {
    const url = new URL(candidate);
    if (trustedOrigins.has(url.origin)) return true;
    const proxyHttps = process.env.QUIZLAN_TRUST_PROXY === '1' && req.get('x-forwarded-proto') === 'https';
    const expectedProtocol = (req.socket.encrypted || proxyHttps) ? 'https:' : 'http:';
    return url.host === req.get('host') && url.protocol === expectedProtocol;
  } catch {
    return false;
  }
};
function isLoopbackAddress(address) {
  const normalized = String(address || '').toLowerCase().replace(/^::ffff:/, '');
  return normalized === '::1' || normalized.startsWith('127.');
}

function isLocalBootstrapRequest(req) {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  const candidate = req.get('origin') || req.get('referer');
  if (!candidate) return false;
  try {
    const url = new URL(candidate);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const localHostname = hostname === 'localhost' || hostname === '::1' || hostname.startsWith('127.');
    return localHostname && url.host === req.get('host');
  } catch {
    return false;
  }
}
const auditHostAction = (action, details = {}) => {
  console.info(`[QuizLAN audit] ${JSON.stringify({ at: new Date().toISOString(), action, ...details })}`);
};

const app = express();
app.disable('x-powered-by');
if (process.env.QUIZLAN_TRUST_PROXY === '1') app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: [...trustedOrigins],
    methods: ['GET', 'POST'],
    credentials: true
  },
  allowRequest: (req, callback) => {
    const origin = req.headers.origin;
    callback(null, !origin || isTrustedOrigin(origin));
  }
});

// Initialize Core Managers
const teamManager = new TeamManager();
const quizEngine = new QuizEngine(teamManager);

// Load Default Quiz
const dataDirectory = path.resolve(process.env.QUIZLAN_DATA_DIR || path.join(__dirname, 'data'));
const quizzesDir = path.join(dataDirectory, 'quizzes');
const defaultQuizPath = path.join(quizzesDir, 'quiz.json');

try {
  if (fs.existsSync(defaultQuizPath)) {
    const rawData = fs.readFileSync(defaultQuizPath, 'utf8');
    const defaultQuiz = JSON.parse(rawData);
    quizEngine.loadQuiz(defaultQuiz);
    console.log(`[QuizLAN] Loaded default quiz: "${defaultQuiz.title}" (${defaultQuiz.questions.length} questions)`);
  } else {
    console.warn(`[QuizLAN] Default quiz file not found at ${defaultQuizPath}`);
  }
} catch (err) {
  console.error('[QuizLAN] Error loading default quiz:', err.message);
}

// Setup Socket.IO Handlers
io.engine.use(hostSessionMiddleware);
io.use((socket, next) => {
  const session = socket.request.hostSession;
  socket.data.hostSessionKey = session?.key || null;
  socket.data.role = session?.role || 'public';
  next();
});

function disconnectHostSessions(sessionKeys) {
  const keys = new Set(sessionKeys);
  if (!keys.size) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.hostSessionKey && keys.has(socket.data.hostSessionKey)) {
      socket.emit('host_session_revoked');
      socket.disconnect(true);
    }
  }
}

setupSocketIO(io, quizEngine, teamManager, hostSecurity, auditHostAction);

const sessionSweep = setInterval(() => {
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.hostSessionKey && !hostSecurity.getSessionByKey(socket.data.hostSessionKey)) {
      socket.emit('host_session_revoked');
      socket.disconnect(true);
    }
  }
}, 60 * 1000);
sessionSweep.unref?.();
server.on('close', () => {
  clearInterval(sessionSweep);
  hostSecurity.destroy();
});
process.once('exit', () => hostSecurity.destroy());

// Express Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb', parameterLimit: 100 }));
app.use(hostSessionMiddleware);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

function sendInternalError(res, action, error) {
  console.error(`[QuizLAN] ${action} failed:`, error?.message || 'unknown error');
  return res.status(500).json({ error: 'Request could not be completed.' });
}

function requireTrustedBrowserOrigin(req, res, next) {
  if (!isTrustedRequestOrigin(req)) return res.status(403).json({ error: 'Request origin is not trusted.' });
  next();
}

function auditRequestIp(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

app.get('/api/host/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(req.hostSession
    ? { authenticated: true, csrfToken: req.hostSession.csrfToken, expiresAt: req.hostSession.expiresAt }
    : {
      authenticated: false,
      configured: hostSecurity.configured,
      initializing: hostSecurity.initializationState === 'initializing',
      canInitialize: !hostSecurity.configured && isLocalBootstrapRequest(req)
    });
});

app.post('/api/host/initialize', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isLocalBootstrapRequest(req)) {
    return res.status(403).json({ error: 'Open the Host Panel on the computer running QuizLAN to create its session password.' });
  }
  void (async () => {
    const result = await hostSecurity.initializePassword(req.body?.password, req.body?.confirmation);
    if (!result.success) return res.status(result.statusCode).json({ error: result.error });

    const { token, session } = hostSecurity.createSession();
    setHostSessionCookie(res, token, { secure: req.secure });
    auditHostAction('host_password_initialized');
    return res.status(201).json({ authenticated: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
  })().catch((error) => sendInternalError(res, 'host-initialize', error));
});

app.post('/api/host/login', requireTrustedBrowserOrigin, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!hostSecurity.configured) {
    return res.status(409).json({ error: 'Create the host password from the QuizLAN server computer first.' });
  }

  const ip = auditRequestIp(req);
  const rate = hostSecurity.checkLoginRateLimit(ip);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSeconds));
    return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
  }

  const valid = await hostSecurity.verifyPassword(req.body?.password);
  if (!valid) {
    const failure = hostSecurity.recordLoginFailure(ip);
    auditHostAction('host_login_failed');
    if (failure.blocked) res.setHeader('Retry-After', String(failure.retryAfterSeconds));
    return res.status(failure.blocked ? 429 : 401).json({ error: 'Invalid host password.' });
  }

  hostSecurity.clearLoginFailures(ip);
  const { token, session, revokedSessionKeys } = hostSecurity.createSession();
  disconnectHostSessions(revokedSessionKeys);
  setHostSessionCookie(res, token, { secure: req.secure });
  auditHostAction('host_login_succeeded');
  return res.json({ authenticated: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
});

app.post('/api/host/logout', requireHostRequest, requireTrustedBrowserOrigin, requireHostCsrf, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sessionKey = req.hostSession.key;
  hostSecurity.invalidateSession(sessionKey);
  disconnectHostSessions([sessionKey]);
  clearHostSessionCookie(res, { secure: req.secure });
  auditHostAction('host_logout');
  res.json({ success: true });
});

// Detect LAN IP Addresses
function getLocalNetworkAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      // Filter out internal/loopback and non-IPv4 addresses
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({
          interface: name,
          ip: iface.address
        });
      }
    }
  }

  return addresses;
}

// API: Get Network Info and QR Code
app.get('/api/network-info', async (req, res) => {
  try {
    const networkAddresses = getLocalNetworkAddresses();
    const primaryIp = networkAddresses.length > 0 ? networkAddresses[0].ip : 'localhost';
    const participantUrl = `http://${primaryIp}:${PORT}/participant`;
    const hostUrl = `http://${primaryIp}:${PORT}/host`;
    const projectorUrl = `http://${primaryIp}:${PORT}/projector`;

    // Generate QR code as data URL
    const qrCodeDataUrl = await QRCode.toDataURL(participantUrl, {
      width: 320,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    });

    res.json({
      port: PORT,
      primaryIp,
      networkAddresses,
      urls: {
        participant: participantUrl,
        host: hostUrl,
        projector: projectorUrl
      },
      qrCode: qrCodeDataUrl
    });
  } catch (err) {
    sendInternalError(res, 'network-info', err);
  }
});

// API: List Available Quizzes
app.get('/api/quizzes', requireHostRequest, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!fs.existsSync(quizzesDir)) {
      return res.json({ quizzes: [] });
    }

    const files = fs.readdirSync(quizzesDir).filter((file) => file.endsWith('.json'));
    const quizzes = [];

    for (const file of files) {
      try {
        const content = JSON.parse(fs.readFileSync(path.join(quizzesDir, file), 'utf8'));
        quizzes.push({
          filename: file,
          isDefault: file === 'quiz.json',
          title: content.title || file,
          description: content.description || '',
          questionCount: content.questions ? content.questions.length : 0,
          defaultDuration: content.defaultDuration || 15
        });
      } catch (e) {
        console.warn(`[QuizLAN] Could not parse quiz file ${file}:`, e.message);
      }
    }

    res.json({ quizzes });
  } catch (err) {
    sendInternalError(res, 'quiz-list', err);
  }
});

// API: Clear uploaded quiz files while preserving the bundled default quiz
app.delete('/api/quizzes/uploads', requireHostRequest, requireTrustedBrowserOrigin, requireHostCsrf, (req, res) => {
  auditHostAction('quiz_uploads_deleted');
  try {
    if (!fs.existsSync(quizzesDir)) return res.json({ success: true, deletedCount: 0 });
    const uploadedFiles = fs.readdirSync(quizzesDir).filter((file) =>
      file.endsWith('.json') && file !== 'quiz.json' && /_\d{13}\.json$/.test(file)
    );
    for (const file of uploadedFiles) {
      fs.unlinkSync(path.join(quizzesDir, file));
    }
    res.json({ success: true, deletedCount: uploadedFiles.length });
  } catch (err) {
    sendInternalError(res, 'quiz-delete', err);
  }
});

// API: Load Specific Quiz by Filename
app.post('/api/quizzes/load', requireHostRequest, requireTrustedBrowserOrigin, requireHostCsrf, (req, res) => {
  try {
    const filename = req.body?.filename;
    if (typeof filename !== 'string' || !filename.trim()) {
      return res.status(400).json({ error: 'Filename is required' });
    }
    if (path.extname(filename).toLowerCase() !== '.json') {
      return res.status(400).json({ error: 'Quiz filename must end in .json' });
    }

    if (filename !== path.basename(filename) || /[\\/]/.test(filename)) {
      return res.status(400).json({ error: 'Invalid quiz filename.' });
    }

    const safeFilename = path.basename(filename);
    const targetPath = path.join(quizzesDir, safeFilename);

    if (!fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'Quiz file not found' });
    }

    const quizContent = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    const result = quizEngine.loadQuiz(quizContent);

    if (!result.success) {
      return res.status(400).json(result);
    }

    io.to('host_room').emit('host_state_update', quizEngine.getHostState());
    auditHostAction('quiz_loaded', { filename: safeFilename });
    res.json({ success: true, quiz: quizContent });
  } catch (err) {
    sendInternalError(res, 'quiz-load', err);
  }
});

// API: Upload Custom Quiz JSON
app.post('/api/quizzes/upload', requireHostRequest, requireTrustedBrowserOrigin, requireHostCsrf, (req, res) => {
  try {
    const quizData = req.body;
    const validationError = validateQuizData(quizData, { requireTitle: true });
    if (validationError) return res.status(400).json({ error: `Invalid quiz format: ${validationError}` });

    const shouldLoad = quizData.load !== false;
    if (shouldLoad && quizEngine.status !== 'LOBBY') {
      return res.status(409).json({ error: 'Finish or reset the competition before loading a new quiz.' });
    }

    const safeTitle = quizData.title.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').substring(0, 30);
    const filename = `${safeTitle || 'custom_quiz'}_${Date.now()}.json`;
    const targetPath = path.join(quizzesDir, filename);

    const { load: _load, ...storedQuizData } = quizData;
    fs.mkdirSync(quizzesDir, { recursive: true });
    fs.writeFileSync(targetPath, JSON.stringify(storedQuizData, null, 2), 'utf8');

    const result = shouldLoad ? quizEngine.loadQuiz(storedQuizData) : { success: true };
    if (!result.success) {
      fs.unlinkSync(targetPath);
      return res.status(400).json({ error: result.error || 'Quiz could not be loaded.' });
    }
    if (shouldLoad) io.to('host_room').emit('host_state_update', quizEngine.getHostState());
    auditHostAction('quiz_uploaded', { filename });

    res.json({
      success: true,
      filename,
      message: shouldLoad ? 'Quiz uploaded and loaded successfully' : 'Quiz uploaded successfully',
      quiz: quizData
    });
  } catch (err) {
    sendInternalError(res, 'quiz-upload', err);
  }
});

// API: Export complete team results as a print-friendly PDF
app.get('/api/export-results.pdf', requireHostRequest, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const optionLetter = (index) => {
      if (index === null || index === undefined || !Number.isInteger(Number(index)) || Number(index) < 0) return '';
      let number = Number(index) + 1;
      let label = '';
      while (number > 0) {
        number -= 1;
        label = String.fromCharCode(65 + (number % 26)) + label;
        number = Math.floor(number / 26);
      }
      return label;
    };
    const teams = [
      ...teamManager.getAllTeamsSummary(),
      ...teamManager.getRemovedTeamsSummary()
    ].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    let rank = 1;
    for (let index = 0; index < teams.length; index += 1) {
      if (index > 0 && teams[index].score < teams[index - 1].score) rank = index + 1;
      teams[index].rank = rank;
    }

    const history = [...quizEngine.answerHistory].sort((a, b) =>
      a.roundNumber - b.roundNumber ||
      a.questionNumber - b.questionNumber ||
      a.teamName.localeCompare(b.teamName)
    );
    const recordsByTeam = new Map();
    for (const record of history) {
      if (!recordsByTeam.has(record.teamId)) recordsByTeam.set(record.teamId, []);
      recordsByTeam.get(record.teamId).push(record);
    }

    const pdfBuffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 58, bottom: 52, left: 42, right: 42 },
        bufferPages: true,
        info: { Title: 'QuizLAN Competition Results', Author: 'QuizLAN' }
      });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;
      const left = doc.page.margins.left;
      const right = pageWidth - doc.page.margins.right;
      const contentWidth = right - left;
      const bottomLimit = pageHeight - doc.page.margins.bottom;
      const topMargin = doc.page.margins.top;
      const regularFontPath = 'C:/Windows/Fonts/arial.ttf';
      const boldFontPath = 'C:/Windows/Fonts/arialbd.ttf';
      const regularFont = process.platform === 'win32' && fs.existsSync(regularFontPath) ? regularFontPath : 'Helvetica';
      const boldFont = process.platform === 'win32' && fs.existsSync(boldFontPath) ? boldFontPath : 'Helvetica-Bold';
      const ink = '#111111';
      const muted = '#444444';
      let activeTeamContext = null;
      let activeRoundContext = null;

      const drawContinuation = () => {
        if (!activeTeamContext) return;
        let y = topMargin;
        doc.font(boldFont).fontSize(9).fillColor(ink)
          .text(`Team ${activeTeamContext.rank}: ${activeTeamContext.name} (${activeTeamContext.id}) - continued`, left, y, { width: contentWidth, lineBreak: false, ellipsis: true });
        y += 13;
        if (activeRoundContext) {
          doc.font(regularFont).fontSize(8).fillColor(muted)
            .text(`${activeRoundContext} - continued`, left, y, { width: contentWidth, lineBreak: false, ellipsis: true });
          y += 12;
        }
        doc.y = y;
      };

      const ensureSpace = (height) => {
        if (doc.y + height <= bottomLimit) return;
        doc.addPage();
        doc.y = topMargin;
        drawContinuation();
      };

      doc.y = topMargin;
      doc.font(boldFont).fontSize(15).fillColor(ink).text('QuizLAN Results', left, doc.y, { width: contentWidth });
      const generatedAt = new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata'
      }).format(new Date());
      doc.font(regularFont).fontSize(8).fillColor(muted)
        .text(`Final results | ${teams.length} teams | Generated ${generatedAt}`, left, doc.y + 19, { width: contentWidth });
      doc.y += 34;

      if (!teams.length) {
        doc.font(regularFont).fontSize(9).fillColor(muted).text('No teams were registered for this competition.', left, doc.y, { width: contentWidth });
      }

      for (const team of teams) {
        activeTeamContext = null;
        activeRoundContext = null;
        ensureSpace(34);
        activeTeamContext = { rank: team.rank, id: team.id, name: team.name || team.id };
        doc.font(boldFont).fontSize(10).fillColor(ink)
          .text(`Rank ${team.rank} | ${team.name || team.id} (${team.id})`, left, doc.y, { width: contentWidth, lineBreak: false, ellipsis: true });
        doc.y += 13;
        const statusText = team.removed ? 'Removed' : (team.connected ? 'Connected' : 'Disconnected');
        doc.font(regularFont).fontSize(8).fillColor(ink)
          .text(`Final score (all rounds): ${team.score} | Correct: ${team.totalCorrect} | Wrong: ${team.totalWrong} | Status: ${statusText}`, left, doc.y, { width: contentWidth, lineBreak: false, ellipsis: true });
        doc.y += 15;

        const teamRecords = recordsByTeam.get(team.id) || [];
        if (!teamRecords.length) {
          ensureSpace(13);
          doc.font(regularFont).fontSize(8).fillColor(muted).text('No question answers recorded.', left, doc.y, { width: contentWidth });
          doc.y += 12;
        }

        let previousRound = null;
        for (const record of teamRecords) {
          const roundLabel = `Round ${record.roundNumber} - ${record.quizTitle || `Round ${record.roundNumber}`}`;
          if (record.roundNumber !== previousRound) {
            doc.font(boldFont).fontSize(8.5).fillColor(ink);
            const roundHeight = doc.heightOfString(roundLabel, { width: contentWidth }) + 2;
            ensureSpace(roundHeight);
            activeRoundContext = roundLabel;
            doc.text(roundLabel, left, doc.y, { width: contentWidth });
            doc.y += 2;
            previousRound = record.roundNumber;
          }
          const questionLabel = `Question ${record.questionNumber}${record.questionId ? ` (${record.questionId})` : ''}`;
          const tappedOptions = (record.submissionHistory || [])
            .map((submission) => optionLetter(submission.optionIndex))
            .filter(Boolean);
          const selected = tappedOptions.length
            ? tappedOptions.join(' > ')
            : (record.selectedOptionIndex === null ? 'No option selected' : optionLetter(record.selectedOptionIndex));
          const rowText = `${questionLabel}: ${selected}`;
          doc.font(regularFont).fontSize(8).fillColor(ink);
          const rowHeight = doc.heightOfString(rowText, { width: contentWidth - 8 }) + 2;
          ensureSpace(rowHeight);
          doc.text(rowText, left + 8, doc.y, { width: contentWidth - 8 });
          doc.y += 2;
        }
        doc.y += 5;
      }

      const pageRange = doc.bufferedPageRange();
      const pageCount = pageRange.count;
      for (let pageIndex = pageRange.start; pageIndex < pageRange.start + pageCount; pageIndex += 1) {
        doc.switchToPage(pageIndex);
        const savedY = doc.y;
        doc.font(boldFont).fontSize(7.5).fillColor(ink)
          .text('QUIZLAN RESULTS', left, 24, { width: contentWidth, lineBreak: false });
        doc.moveTo(left, pageHeight - 76).lineTo(right, pageHeight - 76).lineWidth(0.4).stroke('#999999');
        doc.font(regularFont).fontSize(7).fillColor(muted)
          .text(`Page ${pageIndex + 1} of ${pageCount}`, right - 70, pageHeight - 64, { width: 70, align: 'right', lineBreak: false });
        doc.y = savedY;
      }
      doc.end();
    });

    const filename = `QuizLAN_Results_${Date.now()}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    sendInternalError(res, 'results-export', err);
  }
});

// Direct Page Routes
app.get('/host', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'host', 'index.html'));
});

app.get('/participant', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'participant', 'index.html'));
});

app.get('/projector', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'projector', 'index.html'));
});

// Default Root redirects to Landing Hub
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

export function startServer() {
  return server.listen(PORT, '0.0.0.0', () => {
    const addresses = getLocalNetworkAddresses();
    console.log('\n======================================================');
    console.log('       QuizLAN: OFFLINE REAL-TIME QUIZ PLATFORM       ');
    console.log('       "One Network. Every Team. Zero Internet."     ');
    console.log('======================================================');
    console.log(`Server running on port: ${PORT}`);
    console.log(`Local Access:          http://localhost:${PORT}`);
    console.log(`Host Dashboard:        http://localhost:${PORT}/host`);

    console.log(`[QuizLAN] Create the session host password on this computer: http://localhost:${PORT}/host`);
    console.log(`[QuizLAN] Socket.IO trusted origins configured: ${trustedOrigins.size}`);

    if (addresses.length > 0) {
      console.log('\nLAN Access Points (Share with participants on same Wi-Fi):');
      addresses.forEach((addr) => {
        console.log(`  -> [${addr.interface}] Participant Join: http://${addr.ip}:${PORT}/participant`);
        console.log(`  -> [${addr.interface}] Stage Projector:  http://${addr.ip}:${PORT}/projector`);
      });
    } else {
      console.log('\n[NOTE] No active external Wi-Fi/LAN interface detected. Connect to Wi-Fi/Router or hotspot.');
    }
    console.log('======================================================\n');
  });
}

export { app, io, server, hostSecurity, trustedOrigins, quizEngine, teamManager };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) startServer();
