import express from 'express';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

import TeamManager from './server/teamManager.js';
import QuizEngine from './server/quizEngine.js';
import { setupSocketIO } from './server/socket.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 3000;

// Initialize Core Managers
const teamManager = new TeamManager();
const quizEngine = new QuizEngine(teamManager);

// Load Default Quiz
const quizzesDir = path.join(__dirname, 'data', 'quizzes');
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
setupSocketIO(io, quizEngine, teamManager);

// Express Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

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
    res.status(500).json({ error: err.message });
  }
});

// API: List Available Quizzes
app.get('/api/quizzes', (req, res) => {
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
    res.status(500).json({ error: err.message });
  }
});

// API: Clear uploaded quiz files while preserving the bundled default quiz
app.delete('/api/quizzes/uploads', (req, res) => {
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
    res.status(500).json({ success: false, error: err.message });
  }
});

// API: Load Specific Quiz by Filename
app.post('/api/quizzes/load', (req, res) => {
  try {
    const { filename } = req.body;
    if (!filename) {
      return res.status(400).json({ error: 'Filename is required' });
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
    res.json({ success: true, quiz: quizContent });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Upload Custom Quiz JSON
app.post('/api/quizzes/upload', (req, res) => {
  try {
    const quizData = req.body;
    if (!quizData || !quizData.title || !Array.isArray(quizData.questions) || quizData.questions.length === 0) {
      return res.status(400).json({ error: 'Invalid quiz format. Must contain a title and questions array.' });
    }

    const safeTitle = quizData.title.toLowerCase().replace(/[^a-z0-9]/g, '_').substring(0, 30);
    const filename = `${safeTitle || 'custom_quiz'}_${Date.now()}.json`;
    const targetPath = path.join(quizzesDir, filename);

    const shouldLoad = req.body.load !== false;
    const { load: _load, ...storedQuizData } = quizData;
    fs.writeFileSync(targetPath, JSON.stringify(storedQuizData, null, 2), 'utf8');

    const result = shouldLoad ? quizEngine.loadQuiz(storedQuizData) : { success: true };
    if (shouldLoad) io.to('host_room').emit('host_state_update', quizEngine.getHostState());

    res.json({
      success: true,
      filename,
      message: 'Quiz uploaded and loaded successfully',
      quiz: quizData
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Export Results as CSV
app.get('/api/export-results', (req, res) => {
  try {
    const teams = teamManager.getAllTeamsSummary();
    const headers = ['Rank', 'Team ID', 'Team Name', 'Final Score', 'Total Correct', 'Total Wrong', 'Connected'];
    const rows = teams.map((t) => [
      t.rank,
      t.id,
      `"${(t.name || '').replace(/"/g, '""')}"`,
      t.score,
      t.totalCorrect,
      t.totalWrong,
      t.connected ? 'Yes' : 'No'
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const filename = `QuizLAN_Results_${Date.now()}.csv`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  } catch (err) {
    res.status(500).json({ error: err.message });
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

// Start Server
server.listen(PORT, '0.0.0.0', () => {
  const addresses = getLocalNetworkAddresses();
  console.log('\n======================================================');
  console.log('       QuizLAN: OFFLINE REAL-TIME QUIZ PLATFORM       ');
  console.log('       "One Network. Every Team. Zero Internet."     ');
  console.log('======================================================');
  console.log(`Server running on port: ${PORT}`);
  console.log(`Local Access:          http://localhost:${PORT}`);
  console.log(`Host Dashboard:        http://localhost:${PORT}/host`);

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
