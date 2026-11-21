import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { io as createSocket } from 'socket.io-client';
import { HostSecurity, HOST_SESSION_IDLE_MS, HOST_SESSION_TTL_MS, isBcryptHash } from '../server/hostSecurity.js';

async function checkHostSecurityUnit() {
  assert.equal(isBcryptHash('plaintext'), false);
  const security = new HostSecurity();
  assert.equal(security.configured, false);
  assert.equal((await security.initializePassword('short', 'short')).statusCode, 400);
  assert.equal((await security.initializePassword('long enough password', 'different password')).statusCode, 400);
  const attempts = await Promise.all([
    security.initializePassword('first authorized password', 'first authorized password'),
    security.initializePassword('second authorized password', 'second authorized password')
  ]);
  assert.equal(attempts.filter((result) => result.success).length, 1);
  assert.equal(attempts.filter((result) => result.statusCode === 409).length, 1);
  assert.equal(isBcryptHash(security.passwordHash), true);
  const acceptedPassword = attempts[0].success ? 'first authorized password' : 'second authorized password';
  const rejectedPassword = attempts[0].success ? 'second authorized password' : 'first authorized password';
  assert.equal(await security.verifyPassword(acceptedPassword), true);
  assert.equal(await security.verifyPassword(rejectedPassword), false);
  assert.equal((await security.initializePassword('another authorized password', 'another authorized password')).statusCode, 409);

  let now = 10_000;
  const expiring = new HostSecurity({ now: () => now });
  assert.equal((await expiring.initializePassword('time limited password', 'time limited password')).success, true);
  const { token, session } = expiring.createSession();
  assert.equal(expiring.getSessionFromCookieHeader(`quizlan_host_session=${token}`), session);
  now += HOST_SESSION_IDLE_MS + 1;
  assert.equal(expiring.getSessionByKey(session.key), null);

  const failures = new HostSecurity();
  for (let attempt = 0; attempt < 4; attempt += 1) failures.recordLoginFailure('test-ip');
  assert.equal(failures.checkLoginRateLimit('test-ip').allowed, true);
  assert.equal(failures.recordLoginFailure('test-ip').blocked, true);
  assert.equal(failures.checkLoginRateLimit('test-ip').allowed, false);
  assert.equal(HOST_SESSION_TTL_MS > HOST_SESSION_IDLE_MS, true);
  security.destroy();
  assert.equal(security.configured, false);
  assert.equal(await security.verifyPassword(acceptedPassword), false);
  console.log('✓ Atomic password setup, bcrypt verification, session expiry, and login throttling');
}

function quizFixture() {
  return {
    title: 'Security test quiz',
    defaultDuration: 10,
    questions: [{
      id: 'Q1', question: 'Which answer is correct?', options: ['A', 'B'],
      correctAnswer: 1, duration: 10, marks: 10
    }]
  };
}

function onceSocket(socket, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (value) => { clearTimeout(timer); resolve(value); });
  });
}

async function checkHttpAndSocketBoundaries() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quizlan-security-'));
  const quizDir = path.join(tempDir, 'quizzes');
  fs.mkdirSync(quizDir, { recursive: true });
  fs.writeFileSync(path.join(quizDir, 'quiz.json'), JSON.stringify(quizFixture()));
  const previousLegacyHash = process.env.QUIZLAN_HOST_PASSWORD_HASH;
  const previousDataDirectory = process.env.QUIZLAN_DATA_DIR;
  const previousPort = process.env.PORT;
  process.env.QUIZLAN_HOST_PASSWORD_HASH = '$2b$10$WuCrI7wgmk9NSsZRme8dueHIiDLJu0O0g2mvtXxJxmD93NRtaUmyC';
  process.env.QUIZLAN_DATA_DIR = tempDir;
  process.env.PORT = '0';

  const { server, io: socketServer, quizEngine, hostSecurity } = await import('../server.js');
  server.listen(0, '0.0.0.0');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const origin = baseUrl;
  const headers = { Origin: origin, Referer: `${origin}/host`, 'Content-Type': 'application/json' };
  const clients = [];
  let socketClosed = false;
  let winningPassword;

  try {
    for (const url of ['/api/quizzes', '/api/export-results.pdf']) {
      const response = await fetch(`${baseUrl}${url}`);
      assert.equal(response.status, 401, `${url} is host-only`);
    }
    const unauthWrite = await fetch(`${baseUrl}/api/quizzes/uploads`, { method: 'DELETE', headers });
    assert.equal(unauthWrite.status, 401);

    const initialState = await fetch(`${baseUrl}/api/host/session`, { headers });
    assert.equal(initialState.status, 200);
    assert.equal((await initialState.json()).canInitialize, true);
    const legacyEnvironmentLogin = await fetch(`${baseUrl}/api/host/login`, {
      method: 'POST', headers, body: JSON.stringify({ password: 'legacy environment password' })
    });
    assert.equal(legacyEnvironmentLogin.status, 409, 'legacy environment hashes are ignored');

    const invalidConfirmation = await fetch(`${baseUrl}/api/host/initialize`, {
      method: 'POST', headers, body: JSON.stringify({ password: 'a secure first host password', confirmation: 'a different password' })
    });
    assert.equal(invalidConfirmation.status, 400);

    const externalAddress = Object.values(os.networkInterfaces()).flat().find((address) => address?.family === 'IPv4' && !address.internal)?.address;
    if (externalAddress) {
      const lanUrl = `http://${externalAddress}:${server.address().port}`;
      const lanSession = await fetch(`${lanUrl}/api/host/session`, {
        headers: { Origin: lanUrl, Referer: `${lanUrl}/host` }
      });
      assert.equal((await lanSession.json()).canInitialize, false, 'LAN Host Panel does not display password creation');
      for (const clientPage of ['participant', 'projector']) {
        const participantAttempt = await fetch(`${lanUrl}/api/host/initialize`, {
          method: 'POST', headers: { Origin: lanUrl, Referer: `${lanUrl}/${clientPage}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'client cannot initialize', confirmation: 'client cannot initialize' })
        });
        assert.equal(participantAttempt.status, 403, `${clientPage} clients cannot initialize host access`);
      }
    }

    const initializationAttempts = await Promise.all([
      fetch(`${baseUrl}/api/host/initialize`, {
        method: 'POST', headers, body: JSON.stringify({ password: 'first authorized host password', confirmation: 'first authorized host password' })
      }),
      fetch(`${baseUrl}/api/host/initialize`, {
        method: 'POST', headers, body: JSON.stringify({ password: 'second authorized host password', confirmation: 'second authorized host password' })
      })
    ]);
    assert.equal(initializationAttempts.filter((response) => response.status === 201).length, 1);
    assert.equal(initializationAttempts.filter((response) => response.status === 409).length, 1);
    const winnerIndex = initializationAttempts.findIndex((response) => response.status === 201);
    const password = winnerIndex === 0 ? 'first authorized host password' : 'second authorized host password';
    winningPassword = password;
    const initializeBody = await initializationAttempts[winnerIndex].json();
    assert.equal(initializeBody.authenticated, true);
    assert.equal(isBcryptHash(hostSecurity.passwordHash), true);
    assert.equal(initializationAttempts[winnerIndex].headers.get('set-cookie').includes(hostSecurity.passwordHash), false);
    const initializeCookie = initializationAttempts[winnerIndex].headers.get('set-cookie').split(';')[0];
    const refreshedHostPanel = await fetch(`${baseUrl}/api/host/session`, { headers: { ...headers, Cookie: initializeCookie } });
    assert.equal((await refreshedHostPanel.json()).authenticated, true, 'refresh preserves the password and host session cookie');

    const secondInitialization = await fetch(`${baseUrl}/api/host/initialize`, {
      method: 'POST', headers, body: JSON.stringify({ password, confirmation: password })
    });
    assert.equal(secondInitialization.status, 409);

    const incorrectLogin = await fetch(`${baseUrl}/api/host/login`, {
      method: 'POST', headers, body: JSON.stringify({ password: 'incorrect password' })
    });
    assert.equal(incorrectLogin.status, 401);

    const login = await fetch(`${baseUrl}/api/host/login`, {
      method: 'POST', headers, body: JSON.stringify({ password })
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.equal(loginBody.authenticated, true);
    assert.ok(loginBody.csrfToken);
    assert.equal(Object.hasOwn(loginBody, 'token'), false);
    assert.equal(Object.hasOwn(loginBody, 'passwordHash'), false);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    const cookie = setCookie.split(';')[0];

    const initializationSession = await fetch(`${baseUrl}/api/host/session`, { headers: { ...headers, Cookie: initializeCookie } });
    assert.equal((await initializationSession.json()).authenticated, false, 'a subsequent login replaces the initial host session');
    const cookieHeaders = { ...headers, Cookie: cookie };
    const listed = await fetch(`${baseUrl}/api/quizzes`, { headers: cookieHeaders });
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).quizzes[0].title, 'Security test quiz');

    const csrfDenied = await fetch(`${baseUrl}/api/quizzes/uploads`, { method: 'DELETE', headers: cookieHeaders });
    assert.equal(csrfDenied.status, 403);
    const invalidOrigin = await fetch(`${baseUrl}/api/quizzes/uploads`, {
      method: 'DELETE', headers: { ...cookieHeaders, Origin: 'http://attacker.invalid', 'x-csrf-token': loginBody.csrfToken }
    });
    assert.equal(invalidOrigin.status, 403);

    const traversal = await fetch(`${baseUrl}/api/quizzes/load`, {
      method: 'POST', headers: { ...cookieHeaders, 'x-csrf-token': loginBody.csrfToken },
      body: JSON.stringify({ filename: '../quiz.json' })
    });
    assert.equal(traversal.status, 400);
    const load = await fetch(`${baseUrl}/api/quizzes/load`, {
      method: 'POST', headers: { ...cookieHeaders, 'x-csrf-token': loginBody.csrfToken },
      body: JSON.stringify({ filename: 'quiz.json' })
    });
    assert.equal(load.status, 200);

    const deniedSocket = createSocket(baseUrl, { transports: ['websocket'], reconnection: false });
    clients.push(deniedSocket);
    await onceSocket(deniedSocket, 'connect');
    const deniedHostJoin = await new Promise((resolve) => deniedSocket.emit('host_join', {}, resolve));
    assert.equal(deniedHostJoin.success, false);
    assert.equal(deniedHostJoin.statusCode, 401);
    const deniedStart = await new Promise((resolve) => deniedSocket.emit('host_start_quiz', {}, resolve));
    assert.equal(deniedStart.success, false);
    assert.equal(quizEngine.status, 'LOBBY');

    const teamSocket = createSocket(baseUrl, { transports: ['websocket'], reconnection: false });
    clients.push(teamSocket);
    await onceSocket(teamSocket, 'connect');
    const registered = await new Promise((resolve) => teamSocket.emit('register_team', { teamName: 'Security Team' }, resolve));
    assert.equal(registered.success, true);
    assert.equal(registered.team.eligible, true);
    const blockedTeamControl = await new Promise((resolve) => teamSocket.emit('host_reset_quiz', {}, resolve));
    assert.equal(blockedTeamControl.success, false);

    const evilOriginSocket = createSocket(baseUrl, {
      transports: ['websocket'], reconnection: false,
      extraHeaders: { Origin: 'http://attacker.invalid' }
    });
    clients.push(evilOriginSocket);
    const rejectedOrigin = await Promise.race([
      onceSocket(evilOriginSocket, 'connect_error', 3000).then(() => true),
      onceSocket(evilOriginSocket, 'connect', 3000).then(() => false)
    ]);
    assert.equal(rejectedOrigin, true, 'untrusted socket origin is rejected');

    const authorizedSocket = createSocket(baseUrl, {
      transports: ['websocket'], reconnection: false,
      extraHeaders: { Cookie: cookie }
    });
    clients.push(authorizedSocket);
    await onceSocket(authorizedSocket, 'connect');
    const authorizedJoin = await new Promise((resolve) => authorizedSocket.emit('host_join', {}, resolve));
    assert.equal(authorizedJoin.success, true);
    const lockRegistration = await new Promise((resolve) => authorizedSocket.emit('host_toggle_registration', { locked: true }, resolve));
    assert.equal(lockRegistration.success, true);
    const started = await new Promise((resolve) => authorizedSocket.emit('host_start_quiz', {}, resolve));
    assert.equal(started.success, true);
    assert.notEqual(quizEngine.status, 'LOBBY');

    const projectorSocket = createSocket(baseUrl, { transports: ['websocket'], reconnection: false });
    clients.push(projectorSocket);
    await onceSocket(projectorSocket, 'connect');
    const projectorJoin = await new Promise((resolve) => projectorSocket.emit('projector_join', {}, resolve));
    assert.equal(projectorJoin.success, true);
    assert.equal(Object.hasOwn(projectorJoin.state.question, 'correctAnswer'), false);
    assert.equal(projectorJoin.state.evaluation, null);
    assert.equal(JSON.stringify(projectorJoin).includes(hostSecurity.passwordHash), false);

    authorizedSocket.disconnect();
    const reconnectedHostSocket = createSocket(baseUrl, {
      transports: ['websocket'], reconnection: false,
      extraHeaders: { Cookie: cookie }
    });
    clients.push(reconnectedHostSocket);
    await onceSocket(reconnectedHostSocket, 'connect');
    const reconnectedHostJoin = await new Promise((resolve) => reconnectedHostSocket.emit('host_join', {}, resolve));
    assert.equal(reconnectedHostJoin.success, true, 'temporary Socket.IO disconnect does not clear the session password');

    const revokedNotice = onceSocket(reconnectedHostSocket, 'host_session_revoked');
    const logout = await fetch(`${baseUrl}/api/host/logout`, {
      method: 'POST', headers: { ...cookieHeaders, 'x-csrf-token': loginBody.csrfToken }
    });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${baseUrl}/api/quizzes`, { headers: cookieHeaders });
    assert.equal(afterLogout.status, 401);
    const revoked = await revokedNotice;
    assert.equal(revoked, undefined);

    console.log('✓ Host API authentication, CSRF, origin checks, and path validation');
    console.log('✓ Socket host authorization, session revocation, and LAN team access');
  } finally {
    for (const client of clients) client.disconnect();
    if (!socketClosed) {
      socketClosed = true;
      await new Promise((resolve) => socketServer.close(resolve));
    }
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (previousLegacyHash === undefined) delete process.env.QUIZLAN_HOST_PASSWORD_HASH;
    else process.env.QUIZLAN_HOST_PASSWORD_HASH = previousLegacyHash;
    if (previousDataDirectory === undefined) delete process.env.QUIZLAN_DATA_DIR;
    else process.env.QUIZLAN_DATA_DIR = previousDataDirectory;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
  }
  return { hostSecurity, password: winningPassword };
}

await checkHostSecurityUnit();
const runtime = await checkHttpAndSocketBoundaries();
assert.equal(runtime.hostSecurity.configured, false, 'server shutdown clears the in-memory password hash');
assert.equal(await runtime.hostSecurity.verifyPassword(runtime.password), false, 'credentials cannot authenticate after shutdown');
assert.equal(await new HostSecurity().verifyPassword(runtime.password), false, 'a new server process requires a new password');
console.log('✓ Server shutdown clears password state; restart requires new setup');
