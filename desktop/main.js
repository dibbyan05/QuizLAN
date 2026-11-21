import { app, BrowserWindow, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3000;
let mainWindow = null;
let quizServer = null;
let socketServer = null;

function writeStartupFailure(error) {
  try {
    const logDirectory = app.getPath('userData');
    fs.mkdirSync(logDirectory, { recursive: true });
    fs.appendFileSync(
      path.join(logDirectory, 'desktop-startup.log'),
      `${new Date().toISOString()} ${error?.stack || error?.message || 'QuizLAN startup failed.'}\n`,
      'utf8'
    );
  } catch {
    // A logging failure must not prevent the user-facing startup error dialog.
  }
}

function seedUserQuizFiles() {
  const bundledQuizDirectory = path.join(app.getAppPath(), 'data', 'quizzes');
  const userQuizDirectory = path.join(app.getPath('userData'), 'data', 'quizzes');
  fs.mkdirSync(userQuizDirectory, { recursive: true });
  if (!fs.existsSync(bundledQuizDirectory)) return;

  for (const filename of fs.readdirSync(bundledQuizDirectory)) {
    const source = path.join(bundledQuizDirectory, filename);
    const destination = path.join(userQuizDirectory, filename);
    if (filename.endsWith('.json') && !fs.existsSync(destination) && fs.statSync(source).isFile()) {
      fs.copyFileSync(source, destination);
    }
  }
  return path.join(app.getPath('userData'), 'data');
}

async function showLandingWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 900,
    minHeight: 650,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  await mainWindow.loadURL(`http://localhost:${PORT}/`);
}

async function startQuizLan() {
  process.env.PORT = String(PORT);
  process.env.QUIZLAN_DATA_DIR = seedUserQuizFiles() || path.join(app.getPath('userData'), 'data');

  const { startServer, server, io } = await import('../server.js');
  quizServer = server;
  socketServer = io;

  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
    startServer();
  });

  await showLandingWindow();
}

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(startQuizLan).catch(async (error) => {
    console.error('[QuizLAN desktop] Startup failed:', error?.message || 'unknown error');
    writeStartupFailure(error);
    await dialog.showMessageBox({
      type: 'error',
      title: 'QuizLAN could not start',
      message: 'QuizLAN could not start its local server.',
      detail: error?.code === 'EADDRINUSE'
        ? 'Port 3000 is already in use. Close the other QuizLAN server and try again.'
        : 'Restart the app. If the problem continues, contact the person who supplied QuizLAN.'
    });
    app.quit();
  });

  app.on('before-quit', () => {
    if (socketServer) socketServer.close();
    else if (quizServer?.listening) quizServer.close();
  });

  app.on('window-all-closed', () => app.quit());
}
