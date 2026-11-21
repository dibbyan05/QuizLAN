// Quiz Master Host Dashboard Logic
const socket = io({ autoConnect: false });

let hostState = null;
let currentTimerDuration = 15;
let hostCsrfToken = null;
let hostSessionPingTimer = null;

// DOM Elements
const hostStatusBadge = document.getElementById('hostStatusBadge');
const soundToggleBtn = document.getElementById('soundToggleBtn');

const lobbyView = document.getElementById('lobbyView');
const lobbyQuizTitle = document.getElementById('lobbyQuizTitle');
const lobbyQuizDesc = document.getElementById('lobbyQuizDesc');
const lobbyTeamCount = document.getElementById('lobbyTeamCount');
const startQuizBtn = document.getElementById('startQuizBtn');

const questionView = document.getElementById('questionView');
const roundBreakView = document.getElementById('roundBreakView');
const monitorCategory = document.getElementById('monitorCategory');
const monitorQuestionNumber = document.getElementById('monitorQuestionNumber');
const monitorRound = document.getElementById('monitorRound');
const monitorMarks = document.getElementById('monitorMarks');
const hostTimerDisplay = document.getElementById('hostTimerDisplay');
const monitorQuestionText = document.getElementById('monitorQuestionText');
const hostOptionsContainer = document.getElementById('hostOptionsContainer');
const submissionCountText = document.getElementById('submissionCountText');
const submissionBarFill = document.getElementById('submissionBarFill');
const pauseResumeBtn = document.getElementById('pauseResumeBtn');

const finishedView = document.getElementById('finishedView');

const statTotalTeams = document.getElementById('statTotalTeams');
const statConnectedTeams = document.getElementById('statConnectedTeams');
const statAnsweredTeams = document.getElementById('statAnsweredTeams');
const lockRegCheckbox = document.getElementById('lockRegCheckbox');
const teamsTableBody = document.getElementById('teamsTableBody');

// Modals
const qrModal = document.getElementById('qrModal');
const modalQrImg = document.getElementById('modalQrImg');
const modalJoinUrl = document.getElementById('modalJoinUrl');

const quizModal = document.getElementById('quizModal');
const quizListContainer = document.getElementById('quizListContainer');
const roundCountSelect = document.getElementById('roundCountSelect');
const roundFileInputs = document.getElementById('roundFileInputs');

const settingsModal = document.getElementById('settingsModal');
const settingAllowChange = document.getElementById('settingAllowChange');
const settingAutoAdvance = document.getElementById('settingAutoAdvance');
const settingAutoReveal = document.getElementById('settingAutoReveal');
const settingNegativeMarking = document.getElementById('settingNegativeMarking');
const hostAuthOverlay = document.getElementById('hostAuthOverlay');
const hostLoginForm = document.getElementById('hostLoginForm');
const hostPasswordInput = document.getElementById('hostPasswordInput');
const hostPasswordConfirmInput = document.getElementById('hostPasswordConfirmInput');
const hostPasswordConfirmGroup = document.getElementById('hostPasswordConfirmGroup');
const hostAuthControls = document.getElementById('hostAuthControls');
const hostAuthTitle = document.getElementById('hostAuthTitle');
const hostAuthDescription = document.getElementById('hostAuthDescription');
const hostPasswordLabel = document.getElementById('hostPasswordLabel');
const hostLoginBtn = document.getElementById('hostLoginBtn');
const hostAuthMessage = document.getElementById('hostAuthMessage');
let hostAuthMode = 'login';

function showHostAuthentication(message = '', mode = 'login', disabled = false) {
  hostCsrfToken = null;
  if (hostSessionPingTimer) window.clearInterval(hostSessionPingTimer);
  hostSessionPingTimer = null;
  socket.disconnect();
  hostAuthOverlay.hidden = false;
  hostAuthMode = mode;
  const creating = mode === 'create';
  const unavailable = mode === 'unavailable';
  hostAuthTitle.textContent = creating ? 'Create Host Password' : unavailable ? 'Host Setup Unavailable' : 'Host Login';
  hostAuthDescription.textContent = creating
    ? 'Create a password for this QuizLAN server session. It will be cleared when the server stops.'
    : unavailable
      ? 'First-time host setup is only available on the computer running QuizLAN.'
      : 'Enter the password for this QuizLAN server session.';
  hostPasswordLabel.textContent = mode === 'create' ? 'New password' : 'Host password';
  hostPasswordInput.autocomplete = creating ? 'new-password' : 'current-password';
  hostPasswordInput.minLength = creating ? 12 : 1;
  hostPasswordConfirmGroup.hidden = !creating;
  hostPasswordConfirmInput.required = creating;
  hostAuthControls.hidden = unavailable;
  hostPasswordInput.disabled = disabled;
  hostPasswordConfirmInput.disabled = disabled;
  hostLoginBtn.disabled = disabled;
  hostLoginBtn.textContent = mode === 'create' ? 'Create Password' : 'Login';
  hostAuthMessage.textContent = message;
  hostPasswordInput.value = '';
  hostPasswordConfirmInput.value = '';
  hostPasswordInput.focus();
}

async function initializeHostAuthentication() {
  try {
    const response = await fetch('/api/host/session', { credentials: 'same-origin', cache: 'no-store' });
    const session = await response.json();
    if (session.authenticated) {
      hostCsrfToken = session.csrfToken;
      hostAuthOverlay.hidden = true;
      socket.connect();
      return;
    }
    if (session.configured) {
      showHostAuthentication();
    } else if (session.initializing) {
      showHostAuthentication('Password setup is already in progress. Refresh this page in a moment.', 'create', true);
    } else if (session.canInitialize) {
      showHostAuthentication('', 'create');
    } else {
      showHostAuthentication('Open the Host Panel on the QuizLAN computer using localhost to set up host access.', 'unavailable', true);
    }
  } catch {
    showHostAuthentication('Could not contact the QuizLAN server. Refresh when it is available.');
  }
}

hostLoginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  hostLoginBtn.disabled = true;
  hostAuthMessage.textContent = '';
  try {
    if (hostAuthMode === 'create' && hostPasswordInput.value !== hostPasswordConfirmInput.value) {
      hostAuthMessage.textContent = 'Password confirmation does not match.';
      hostPasswordConfirmInput.focus();
      return;
    }
    const response = await fetch(hostAuthMode === 'create' ? '/api/host/initialize' : '/api/host/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: hostPasswordInput.value, confirmation: hostPasswordConfirmInput.value })
    });
    const result = await response.json();
    hostPasswordInput.value = '';
    if (!response.ok || !result.authenticated) {
      hostAuthMessage.textContent = result.error || (hostAuthMode === 'create' ? 'Password creation failed.' : 'Sign in failed.');
      return;
    }
    hostCsrfToken = result.csrfToken;
    hostAuthOverlay.hidden = true;
    socket.connect();
  } catch {
    hostAuthMessage.textContent = 'Could not contact the QuizLAN server.';
  } finally {
    hostLoginBtn.disabled = false;
  }
});

async function logoutHost() {
  try {
    const response = await hostRequest('/api/host/logout', { method: 'POST' });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      hostAuthMessage.textContent = result.error || 'Could not sign out.';
      return;
    }
    showHostAuthentication('You have signed out.');
  } catch {
    hostAuthMessage.textContent = 'Could not contact the QuizLAN server.';
  }
}

async function hostRequest(url, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && hostCsrfToken) {
    headers.set('X-CSRF-Token', hostCsrfToken);
  }
  const response = await fetch(url, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401) showHostAuthentication('Your host session expired. Sign in again.');
  return response;
}

// Icon initialization
function initHostIcons() {
  if (!window.QuizIcons) return;
  const setIcon = (id, icon, size = 16) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = QuizIcons.get(icon, size);
  };

  setIcon('iconQr', 'qr', 15);
  setIcon('iconQuizzes', 'folder', 15);
  setIcon('iconRules', 'settings', 15);
  setIcon('iconExport', 'download', 15);
  setIcon('iconStartPlay', 'play', 18);
  setIcon('iconPauseState', 'pause', 15);
  setIcon('iconLockAction', 'lock', 15);
  setIcon('iconRevealAction', 'eye', 15);
  setIcon('iconSkipAction', 'skip', 15);
  setIcon('iconNextAction', 'arrowRight', 15);
  setIcon('iconEndAction', 'stop', 15);
  setIcon('iconProjView', 'display', 15);
  setIcon('iconDownloadRes', 'download', 15);
  setIcon('iconReset', 'rotate', 15);
  setIcon('iconTeamsHeader', 'users', 18);
  setIcon('iconModalQr', 'qr', 20);
  setIcon('iconModalQuiz', 'folder', 20);
  setIcon('iconModalRules', 'settings', 20);
}

function updateHostSoundIcon() {
  const isMuted = window.quizAudio.isMuted();
  const el = document.getElementById('hostSoundIcon');
  if (el && window.QuizIcons) {
    el.innerHTML = isMuted ? QuizIcons.get('volumeX', 16) : QuizIcons.get('volume', 16);
  }
}

// Sound Toggle
soundToggleBtn.addEventListener('click', () => {
  window.quizAudio.toggleMute();
  updateHostSoundIcon();
});

window.addEventListener('DOMContentLoaded', () => {
  initHostIcons();
  updateHostSoundIcon();
  initializeHostAuthentication();
});

// Initialize on Connect
socket.on('connect', () => {
  socket.emit('host_join', {}, (res) => {
    if (res && res.success) {
      applyHostState(res.state);
      if (hostSessionPingTimer) window.clearInterval(hostSessionPingTimer);
      hostSessionPingTimer = window.setInterval(() => {
        socket.emit('host_session_ping', {}, (ping) => {
          if (!ping || !ping.success) showHostAuthentication('Your host session expired. Sign in again.');
        });
      }, 5 * 60 * 1000);
    } else {
      showHostAuthentication(res?.error || 'Host authentication required.');
    }
  });
});

socket.on('host_session_revoked', () => {
  showHostAuthentication('Your host session ended. Sign in again to continue.');
});

socket.on('host_state_update', (state) => {
  applyHostState(state);
});

socket.on('quiz_end', (data) => {
  if (hostState) {
    hostState.status = 'QUIZ_ENDED';
    hostState.teams = data.leaderboard || hostState.teams;
    hostState.hasNextRound = Boolean(data.hasNextRound);
    hostState.roundNumber = data.roundNumber || hostState.roundNumber;
    hostState.totalRounds = data.totalRounds || hostState.totalRounds;
    applyHostState(hostState);
  }
});

socket.on('timer_tick', (data) => {
  updateHostTimer(data.remainingSec, data.durationSec);
});

socket.on('team_list_update', (data) => {
  if (hostState) {
    hostState.teams = data.teams;
    hostState.answeredCount = data.answeredCount;
    hostState.connectedTeams = data.totalConnected;
    renderTeamsRoster(data.teams);
    updateSubmissionProgress();
  }
});

socket.on('participant_tab_warning', (warning) => {
  showParticipantTabWarning(warning);
});

function showParticipantTabWarning(warning) {
  if (!warning) return;

  let region = document.getElementById('participantTabWarningRegion');
  if (!region) {
    region = document.createElement('div');
    region.id = 'participantTabWarningRegion';
    region.className = 'participant-tab-warning-region';
    region.setAttribute('aria-live', 'assertive');
    region.setAttribute('aria-label', 'Participant tab warnings');
    document.body.appendChild(region);
  }

  const card = document.createElement('section');
  card.className = 'participant-tab-warning';
  card.setAttribute('role', 'alert');

  const message = document.createElement('div');
  message.className = 'participant-tab-warning-message';
  const heading = document.createElement('strong');
  heading.textContent = 'Team marked ineligible';
  const detail = document.createElement('span');
  const teamLabel = warning.teamName ? `${warning.teamName} (${warning.teamId})` : warning.teamId || 'A team';
  const reasonLabels = {
    tab_hidden: 'left the quiz page',
    fullscreen_exit: 'exited fullscreen',
    quit_button: 'pressed Quit',
    back_navigation: 'used browser navigation',
    connection_lost: 'disconnected from the quiz'
  };
  const reasonLabel = reasonLabels[warning.reason] || 'left the quiz page';
  const questionLabel = warning.questionNumber ? ` · Question ${warning.questionNumber}` : '';
  const timeLabel = warning.occurredAt
    ? ` · ${new Date(warning.occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
    : '';
  detail.textContent = `${teamLabel} ${reasonLabel}${questionLabel}${timeLabel}`;
  message.append(heading, detail);

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'participant-tab-warning-dismiss';
  dismiss.textContent = 'Dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss participant tab warning');
  dismiss.addEventListener('click', () => card.remove());

  card.append(message, dismiss);
  region.prepend(card);
  while (region.children.length > 4) region.lastElementChild.remove();

  window.setTimeout(() => card.remove(), 10000);
}

socket.on('host_question_start', (data) => {
  if (hostState) {
    hostState.currentQuestion = data.question;
    hostState.status = 'QUESTION_ACTIVE';
    hostState.evaluation = null;
    applyHostState(hostState);
  }
});

socket.on('host_question_lock', (evaluation) => {
  if (hostState) {
    hostState.status = 'QUESTION_LOCKED';
    hostState.evaluation = evaluation;
    applyHostState(hostState);
  }
});

socket.on('host_answer_reveal', (evaluation) => {
  if (hostState) {
    hostState.status = 'QUESTION_REVEAL';
    hostState.evaluation = evaluation;
    applyHostState(hostState);
  }
});

// Apply Central State
function applyHostState(state) {
  if (!state) return;
  hostState = state;

  updateStatusBadge(state.status);
  lockRegCheckbox.checked = Boolean(state.registrationLocked);
  lockRegCheckbox.disabled = state.status !== 'LOBBY';

  // Update Settings in Modal
  if (state.settings) {
    settingAllowChange.checked = Boolean(state.settings.allowChangeAnswer);
    settingAutoAdvance.checked = Boolean(state.settings.autoAdvance);
    settingAutoReveal.checked = Boolean(state.settings.autoReveal);
    settingNegativeMarking.value = state.settings.negativeMarking || 0;
  }

  // Manage Views
  if (state.status === 'LOBBY') {
    lobbyView.style.display = 'block';
    questionView.style.display = 'none';
    roundBreakView.style.display = 'none';
    finishedView.style.display = 'none';

    lobbyQuizTitle.textContent = state.quizTitle || 'QuizLAN';
    lobbyQuizDesc.textContent = state.quizDescription || 'Waiting to start...';
    lobbyTeamCount.textContent = state.teams ? state.teams.length : 0;
    startQuizBtn.disabled = !state.registrationLocked || !state.teams || state.teams.length === 0;
    startQuizBtn.title = state.registrationLocked
      ? 'Start the competition with the registered teams'
      : 'Lock registration before starting the competition';
  } else if (state.status === 'ROUND_ENDED') {
    lobbyView.style.display = 'none';
    questionView.style.display = 'none';
    roundBreakView.style.display = 'block';
    finishedView.style.display = 'none';
    document.getElementById('roundBreakBadge').textContent = `Round ${state.roundNumber} Complete`;
    document.getElementById('roundBreakDescription').textContent =
      `Cumulative standings are on the projector. Round ${state.roundNumber + 1}, “${state.nextQuizTitle}”, starts automatically in a few seconds.`;
  } else if (state.status === 'QUIZ_ENDED') {
    lobbyView.style.display = 'none';
    questionView.style.display = 'none';
    roundBreakView.style.display = 'none';
    finishedView.style.display = 'block';
    document.getElementById('roundEndBadge').textContent = 'Competition Concluded';
    document.getElementById('roundEndTitle').textContent = 'Quiz Completed';
    document.getElementById('roundEndDescription').textContent =
      'The final cumulative scores are ready. You can view the podium on the Stage Projector or export results.';
  } else {
    // Active / Locked / Reveal / Paused
    lobbyView.style.display = 'none';
    questionView.style.display = 'block';
    roundBreakView.style.display = 'none';
    finishedView.style.display = 'none';

    if (state.currentQuestion) {
      renderHostQuestion(state.currentQuestion, state.status, state.evaluation);
    }

    if (state.timer) {
      updateHostTimer(state.timer.remainingSec, state.timer.durationSec);
    }

    const pauseBtnText = document.getElementById('pauseBtnText');
    const iconPauseState = document.getElementById('iconPauseState');
    if (pauseBtnText && iconPauseState && window.QuizIcons) {
      if (state.status === 'PAUSED') {
        pauseBtnText.textContent = 'Resume Timer';
        iconPauseState.innerHTML = QuizIcons.get('play', 15);
      } else {
        pauseBtnText.textContent = 'Pause Timer';
        iconPauseState.innerHTML = QuizIcons.get('pause', 15);
      }
    }
  }

  // Render Roster & Stats
  renderTeamsRoster(state.teams || []);
  updateSubmissionProgress();
}

function updateStatusBadge(status) {
  hostStatusBadge.textContent = status;
  hostStatusBadge.className = 'host-status-badge';

  switch (status) {
    case 'LOBBY': hostStatusBadge.classList.add('status-lobby'); break;
    case 'QUESTION_ACTIVE': hostStatusBadge.classList.add('status-active'); break;
    case 'QUESTION_LOCKED': hostStatusBadge.classList.add('status-locked'); break;
    case 'QUESTION_REVEAL': hostStatusBadge.classList.add('status-active'); break;
    case 'ROUND_ENDED': hostStatusBadge.textContent = 'ROUND BREAK'; hostStatusBadge.classList.add('status-locked'); break;
    case 'PAUSED': hostStatusBadge.classList.add('status-paused'); break;
    case 'QUIZ_ENDED': hostStatusBadge.classList.add('status-ended'); break;
    default: hostStatusBadge.classList.add('status-lobby');
  }
}

function renderHostQuestion(q, status, evaluation) {
  monitorCategory.textContent = q.category || 'General';
  monitorRound.textContent = `Round ${q.roundNumber || hostState.roundNumber || 1} / ${q.totalRounds || hostState.totalRounds || 1}`;
  monitorQuestionNumber.textContent = `Q${hostState.currentQuestionIndex + 1} / ${hostState.totalQuestions}`;
  const isLastQuestion = hostState.currentQuestionIndex >= hostState.totalQuestions - 1;
  const nextQuestionBtn = document.getElementById('nextQuestionBtn');
  const nextLabel = isLastQuestion
    ? (hostState.hasNextRound ? 'Next Round' : 'Finish Competition')
    : 'Next Question';
  document.getElementById('nextQuestionBtnText').textContent = nextLabel;
  nextQuestionBtn.disabled = status !== 'QUESTION_REVEAL';
  nextQuestionBtn.title = isLastQuestion
    ? (hostState.hasNextRound ? 'Show cumulative standings, then load the next uploaded round' : 'Finish the competition and show final standings')
    : 'Move to the next question';
  monitorMarks.textContent = `+${q.marks ?? 10} PTS`;
  monitorQuestionText.textContent = q.question;

  hostOptionsContainer.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];
  const isTimeOver = (status === 'QUESTION_LOCKED' || status === 'QUESTION_REVEAL' || status === 'QUIZ_ENDED');

  q.options.forEach((optText, index) => {
    const isCorrect = index === q.correctAnswer;
    const showCorrect = isCorrect && isTimeOver;
    const item = document.createElement('div');
    item.className = `host-option-item ${showCorrect ? 'is-correct' : ''}`;

    // Distribution count if revealed or locked
    let countBadge = '';
    if (isTimeOver && evaluation && evaluation.optionDistribution && evaluation.optionDistribution[index] !== undefined) {
      const count = evaluation.optionDistribution[index];
      countBadge = `<span class="badge badge-cyan">${count} team${count === 1 ? '' : 's'}</span>`;
    }

    item.innerHTML = `
      <div style="display: flex; align-items: center; gap: 12px; flex: 1;">
        <span class="host-option-pill opt-pill-${index}">${letters[index]}</span>
        <span style="font-weight: 600; font-size: 1rem; color: var(--ink);">${escapeHtml(optText)}</span>
      </div>
      <div style="display: flex; align-items: center; gap: 8px;">
        ${countBadge}
        ${showCorrect ? `<span class="badge badge-green">${window.QuizIcons ? QuizIcons.get('check', 12) : ''} CORRECT ANSWER</span>` : ''}
      </div>
    `;

    hostOptionsContainer.appendChild(item);
  });
}

function updateHostTimer(remainingSec, totalSec) {
  hostTimerDisplay.textContent = remainingSec;
  if (remainingSec <= 3 && remainingSec > 0) {
    hostTimerDisplay.classList.add('warning');
  } else {
    hostTimerDisplay.classList.remove('warning');
  }
}

function updateSubmissionProgress() {
  if (!hostState || !hostState.teams) return;
  const eligibleTeams = hostState.teams.filter((team) => team.eligible !== false);
  const total = eligibleTeams.length;
  const answered = hostState.answeredCount || 0;
  const percent = total > 0 ? Math.round((answered / total) * 100) : 0;

  submissionCountText.textContent = `${answered} / ${total} (${percent}%)`;
  submissionBarFill.style.width = `${percent}%`;

  statTotalTeams.textContent = total;
  statConnectedTeams.textContent = eligibleTeams.filter((team) => team.connected).length;
  statAnsweredTeams.textContent = answered;
}

function renderTeamsRoster(teams) {
  if (!teams || teams.length === 0) {
    teamsTableBody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--text-dim); padding: 30px;">
          No teams registered yet. Share the local Wi-Fi link!
        </td>
      </tr>
    `;
    return;
  }

  teamsTableBody.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];
  const currentStatus = hostState ? hostState.status : 'LOBBY';
  const isTimeOver = (currentStatus === 'QUESTION_LOCKED' || currentStatus === 'QUESTION_REVEAL' || currentStatus === 'QUIZ_ENDED');

  const correctIdx = hostState && hostState.currentQuestion
    ? hostState.currentQuestion.correctAnswer
    : (hostState && hostState.evaluation ? hostState.evaluation.correctAnswerIndex : null);

  teams.forEach((t) => {
    const tr = document.createElement('tr');

    // Status column: ON = online, OFF = offline
    const statusCell = t.eligible === false
      ? '<span class="badge badge-red" style="font-weight: 800; font-size: 0.7rem; letter-spacing: 0.03em; padding: 3px 8px;">INELIGIBLE</span>'
      : t.connected
        ? '<span class="badge badge-green" style="font-weight: 800; font-size: 0.75rem; letter-spacing: 0.05em; padding: 3px 8px;">ON</span>'
        : '<span class="badge badge-red" style="font-weight: 800; font-size: 0.75rem; letter-spacing: 0.05em; padding: 3px 8px;">OFF</span>';

    // Team evaluation if available
    const teamEval = (hostState && hostState.evaluation && hostState.evaluation.results)
      ? hostState.evaluation.results.find((r) => r.teamId === t.id)
      : null;

    let answerCell = '';
    if (currentStatus === 'LOBBY') {
      answerCell = '<span style="color: var(--muted); font-size: 0.82rem;">-</span>';
    } else if (!isTimeOver) {
      // Question is active / paused: show pending or the selected option letter
      if (t.hasAnswered) {
        const optLetter = (t.answeredOption !== null && t.answeredOption !== undefined && letters[t.answeredOption])
          ? letters[t.answeredOption]
          : '—';
        answerCell = `<span class="badge badge-cyan" style="font-weight: 600;">${optLetter}</span>`;
      } else {
        answerCell = '<span style="color: var(--muted); font-size: 0.82rem; font-weight: 600;">Pending</span>';
      }
    } else {
      // Time is over: evaluate answer
      const hasAnswered = t.hasAnswered || (teamEval && teamEval.answered);
      const optIndex = (t.answeredOption !== null && t.answeredOption !== undefined)
        ? t.answeredOption
        : (teamEval ? teamEval.submittedOption : null);

      if (!hasAnswered || optIndex === null || optIndex === undefined) {
        // No answer submitted -> NA (no score deducted or increased)
        answerCell = '<span class="badge" style="background: #f1f4f8; color: var(--muted); border: 1px solid var(--line); font-weight: 800; padding: 3px 8px;">NA</span>';
      } else {
        const optLetter = letters[optIndex] || 'A';
        const isCorrect = teamEval ? teamEval.isCorrect : (correctIdx !== null && optIndex === correctIdx);
        const status = isCorrect ? 'Correct' : 'Wrong';
        const statusClass = isCorrect ? 'badge-green' : 'badge-red';

        answerCell = `<span class="badge ${statusClass}" style="font-weight: 700;">${optLetter} • ${status}</span>`;
      }
    }

    tr.innerHTML = `
      <td style="font-family: 'JetBrains Mono', monospace; font-weight: 700;">#${t.rank}</td>
      <td>
        <strong style="color: var(--ink); display: block;">${escapeHtml(t.name)}</strong>
        <span style="font-size: 0.75rem; color: var(--muted);">${t.id}</span>
      </td>
      <td>${statusCell}</td>
      <td>${answerCell}</td>
      <td style="font-family: 'JetBrains Mono', monospace; font-weight: 800; color: var(--primary);">
        ${t.score}
      </td>
      <td>
        <div style="display: flex; gap: 4px;">
          <button class="button button-secondary" onclick="adjustScore('${t.id}', 10)" style="min-height: 28px; padding: 0 8px; font-size: 0.75rem;" title="Award +10">+10</button>
          <button class="button button-secondary" onclick="adjustScore('${t.id}', -5)" style="min-height: 28px; padding: 0 8px; font-size: 0.75rem;" title="Deduct -5">-5</button>
          <button class="button button-danger" onclick="kickTeam('${t.id}')" style="min-height: 28px; padding: 0 8px; font-size: 0.75rem;" title="Remove Team">${window.QuizIcons ? QuizIcons.get('x', 12) : 'x'}</button>
        </div>
      </td>
    `;

    teamsTableBody.appendChild(tr);
  });
}

// Host Action Controls
function startQuiz() {
  socket.emit('host_start_quiz', {}, (res) => {
    if (!res || !res.success) {
      alert(res?.error || 'Failed to start quiz');
    }
  });
}

function togglePause() {
  if (!hostState) return;
  if (hostState.status === 'PAUSED') {
    socket.emit('host_resume_quiz');
  } else {
    socket.emit('host_pause_quiz');
  }
}

function lockQuestionNow() {
  socket.emit('host_lock_question');
}

function revealAnswerNow() {
  socket.emit('host_reveal_answer');
}

function nextQuestionNow() {
  const isLastQuestion = hostState && hostState.currentQuestionIndex >= hostState.totalQuestions - 1;
  socket.emit(isLastQuestion ? 'host_end_round' : 'host_next_question', {}, (res) => {
    if (!res || !res.success) alert(res?.error || 'Could not continue the competition.');
  });
}

function skipQuestionNow() {
  if (confirm('Skip this question for all teams?')) {
    socket.emit('host_skip_question');
  }
}

function confirmEndQuiz() {
  if (confirm('Are you sure you want to conclude the quiz competition and declare the final leaderboard?')) {
    socket.emit('host_end_quiz');
  }
}

function resetQuizCompetition() {
  if (confirm('Reset quiz competition back to lobby? Scores will be reset.')) {
    socket.emit('host_reset_quiz');
  }
}

function toggleRegistrationLock(locked) {
  socket.emit('host_toggle_registration', { locked }, (res) => {
    if (!res || !res.success) {
      lockRegCheckbox.checked = Boolean(hostState?.registrationLocked);
      alert(res?.error || 'Could not update team registration.');
    }
  });
}

function adjustScore(teamId, delta) {
  socket.emit('host_adjust_score', { teamId, delta });
}

function kickTeam(teamId) {
  if (confirm(`Remove team ${teamId} from competition?`)) {
    socket.emit('host_kick_team', { teamId });
  }
}

// Modals Handling
async function openQrModal() {
  try {
    const res = await fetch('/api/network-info');
    const data = await res.json();
    if (data.qrCode) {
      modalQrImg.src = data.qrCode;
    }
    if (data.urls && data.urls.participant) {
      modalJoinUrl.textContent = data.urls.participant;
    }
    qrModal.style.display = 'flex';
  } catch (err) {
    alert('Failed to load network info: ' + err.message);
  }
}

function closeQrModal() {
  qrModal.style.display = 'none';
}

function copyModalUrl() {
  const url = modalJoinUrl.textContent;
  navigator.clipboard.writeText(url).then(() => {
    alert('Copied URL: ' + url);
  });
}

async function openQuizModal() {
  try {
    const res = await hostRequest('/api/quizzes');
    const data = await res.json();
    quizListContainer.innerHTML = '';

    const uploadedCount = data.quizzes.filter((q) => !q.isDefault).length;
    const clearButton = document.querySelector('#quizModal button[onclick="clearUploadedQuizzes()"]');
    if (clearButton) clearButton.disabled = uploadedCount === 0;

    data.quizzes.forEach((q) => {
      const item = document.createElement('div');
      item.style.padding = '14px';
      item.style.background = '#f8fafd';
      item.style.border = '1px solid var(--line)';
      item.style.borderRadius = '12px';
      item.style.display = 'flex';
      item.style.alignItems = 'center';
      item.style.justifyContent = 'space-between';

      item.innerHTML = `
        <div>
          <strong style="color: var(--ink); display: block;">${escapeHtml(q.title)}</strong>
          <span style="font-size: 0.8rem; color: var(--muted);">${q.questionCount} Questions | ${q.defaultDuration}s</span>
        </div>
        <button class="button button-secondary" onclick="loadQuizFile('${escapeHtml(q.filename)}')" style="min-height: 36px; padding: 0 14px; font-size: 0.82rem;">
          Load Quiz
        </button>
      `;

      quizListContainer.appendChild(item);
    });

    quizModal.style.display = 'flex';
  } catch (err) {
    alert('Failed to list quizzes: ' + err.message);
  }
}

async function clearUploadedQuizzes() {
  if (!confirm('Delete uploaded quiz files from the quiz library? The built-in default quiz will be kept.')) return;
  try {
    const response = await hostRequest('/api/quizzes/uploads', { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Could not clear uploaded quizzes.');
    await openQuizModal();
    alert(`${result.deletedCount} uploaded quiz file${result.deletedCount === 1 ? '' : 's'} cleared. The default quiz was kept.`);
  } catch (err) {
    alert(`Could not clear uploaded quizzes: ${err.message}`);
  }
}

function closeQuizModal() {
  quizModal.style.display = 'none';
}

async function loadQuizFile(filename) {
  try {
    const res = await hostRequest('/api/quizzes/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename })
    });
    const data = await res.json();
    if (data.success) {
      alert(`Loaded quiz: "${data.quiz.title}"`);
      closeQuizModal();
    } else {
      alert(data.error || 'Failed to load quiz');
    }
  } catch (err) {
    alert('Error loading quiz: ' + err.message);
  }
}

function renderRoundFileInputs() {
  const count = Number(roundCountSelect.value);
  roundFileInputs.innerHTML = '';
  for (let round = 1; round <= count; round += 1) {
    const label = document.createElement('label');
    label.style.display = 'block';
    label.style.fontSize = '0.82rem';
    label.textContent = `Round ${round} quiz JSON`;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.className = 'input round-file-input';
    input.dataset.round = round;
    input.style.marginTop = '4px';
    label.appendChild(input);
    roundFileInputs.appendChild(label);
  }
}

async function uploadRoundQuizzes() {
  const files = [...roundFileInputs.querySelectorAll('input[type="file"]')];
  if (files.some((input) => !input.files[0])) {
    alert('Choose one quiz JSON file for every round.');
    return;
  }
  try {
    const quizzes = [];
    for (const input of files) {
      const quiz = JSON.parse(await input.files[0].text());
      if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) {
        throw new Error(`Round ${input.dataset.round} must contain a non-empty questions array.`);
      }
      const response = await hostRequest('/api/quizzes/upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...quiz, load: false })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || `Could not save round ${input.dataset.round}.`);
      quizzes.push(quiz);
    }
    socket.emit('host_configure_rounds', { quizzes }, (result) => {
      if (!result || !result.success) {
        alert(result?.error || 'Could not configure rounds.');
        return;
      }
      alert(`Configured ${result.totalRounds} rounds. Start Competition when teams are ready.`);
      closeQuizModal();
    });
  } catch (err) {
    alert(`Could not upload round files: ${err.message}`);
  }
}

renderRoundFileInputs();

function openSettingsModal() {
  settingsModal.style.display = 'flex';
}

function closeSettingsModal() {
  settingsModal.style.display = 'none';
}

function saveSettings() {
  const newSettings = {
    allowChangeAnswer: settingAllowChange.checked,
    autoAdvance: settingAutoAdvance.checked,
    autoReveal: settingAutoReveal.checked,
    negativeMarking: Math.max(0, parseInt(settingNegativeMarking.value, 10) || 0)
  };

  socket.emit('host_update_settings', { settings: newSettings }, (res) => {
    if (res && res.success) {
      alert('Competition rules updated successfully!');
      closeSettingsModal();
    } else {
      alert(res?.error || 'Could not update competition rules.');
    }
  });
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
