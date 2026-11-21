// Stage Projector Display Logic
const socket = io();

let currentProjectorState = null;
let activeQuestion = null;
let currentDuration = 15;
const lastAnswerByTeam = new Map();
const CIRCUMFERENCE = 2 * Math.PI * 42; // ~263.89

// DOM Elements
const projectorQuizTitle = document.getElementById('projectorQuizTitle');
const projectorTimerRing = document.getElementById('projectorTimerRing');
const projectorProgressRing = document.getElementById('projectorProgressRing');
const projectorTimerNum = document.getElementById('projectorTimerNum');

const projectorLobby = document.getElementById('projectorLobby');
const projectorQrImg = document.getElementById('projectorQrImg');
const projectorJoinUrlText = document.getElementById('projectorJoinUrlText');
const projectorLobbyCount = document.getElementById('projectorLobbyCount');
const projectorLobbyGrid = document.getElementById('projectorLobbyGrid');

const projectorQuestionView = document.getElementById('projectorQuestionView');
const projectorLiveLeaderboard = document.getElementById('projectorLiveLeaderboard');
const projectorLiveLeaderboardBody = document.getElementById('projectorLiveLeaderboardBody');
const projectorLiveLeaderboardCount = document.getElementById('projectorLiveLeaderboardCount');
const projectorLeaderboardToggle = document.getElementById('projectorLeaderboardToggle');
const projCat = document.getElementById('projCat');
const projQNum = document.getElementById('projQNum');
const projRound = document.getElementById('projRound');
const projMarks = document.getElementById('projMarks');
const projQText = document.getElementById('projQText');
const projOptionsGrid = document.getElementById('projOptionsGrid');
const projectorCorrectAnswer = document.getElementById('projectorCorrectAnswer');
const projectorCorrectAnswerText = document.getElementById('projectorCorrectAnswerText');

const projectorEndedView = document.getElementById('projectorEndedView');
const podiumFirstName = document.getElementById('podiumFirstName');
const podiumFirstScore = document.getElementById('podiumFirstScore');
const podiumSecondName = document.getElementById('podiumSecondName');
const podiumSecondScore = document.getElementById('podiumSecondScore');
const podiumThirdName = document.getElementById('podiumThirdName');
const podiumThirdScore = document.getElementById('podiumThirdScore');
const projectorFinalRankingsList = document.getElementById('projectorFinalRankingsList');

const projAnsweredCounter = document.getElementById('projAnsweredCounter');

// Fetch Network Info & QR Code
async function loadNetworkInfo() {
  try {
    const res = await fetch('/api/network-info');
    const data = await res.json();
    if (data.urls && data.urls.participant) {
      projectorJoinUrlText.textContent = data.urls.participant;
    }
    if (data.qrCode) {
      projectorQrImg.src = data.qrCode;
    }
  } catch (err) {
    console.warn('Network info error:', err);
  }
}

// Connect to Projector Room
socket.on('connect', () => {
  loadNetworkInfo();
  socket.emit('projector_join', {}, (res) => {
    if (res && res.success) {
      applyProjectorState(res.state);
    }
  });
});

socket.on('projector_state_update', (state) => {
  applyProjectorState(state);
});

socket.on('timer_tick', (data) => {
  updateProjectorTimer(data.remainingSec, data.durationSec);
});

socket.on('question_start', (data) => {
  projectorLobby.style.display = 'none';
  projectorEndedView.style.display = 'none';
  showProjectorQuestionView();
  activeQuestion = data.question;
  projectorCorrectAnswer.hidden = true;
  projectorCorrectAnswerText.textContent = '';
  projectorTimerRing.classList.remove('finished');
  renderProjectorQuestion(data.question);
  if (data.timer) {
    updateProjectorTimer(data.timer.remainingSec, data.timer.durationSec);
  }
});

socket.on('question_lock', (data) => {
  window.quizAudio.playLock();
  projectorTimerNum.textContent = '0';
  projectorProgressRing.style.strokeDashoffset = CIRCUMFERENCE;
  projectorTimerRing.classList.remove('warning');
  projectorTimerRing.classList.add('finished');
});

socket.on('answer_reveal', (evaluation) => {
  renderProjectorReveal(evaluation);
});

socket.on('quiz_end', (data) => {
  renderProjectorEnded(data.leaderboard, data);
});

socket.on('round_end_standings', (data) => {
  renderProjectorEnded(data.leaderboard, data);
});

socket.on('team_list_update', (data) => {
  updateProjectorTeams(data);
});

projectorLeaderboardToggle.addEventListener('click', () => {
  if (projectorLiveLeaderboard.style.display === 'block') {
    showProjectorQuestionView();
  } else {
    showProjectorLiveLeaderboard();
  }
});

function showProjectorQuestionView() {
  projectorQuestionView.style.display = 'block';
  projectorLiveLeaderboard.style.display = 'none';
  projectorTimerRing.style.visibility = 'visible';
  projectorLeaderboardToggle.textContent = 'Leaderboard';
  projectorLeaderboardToggle.hidden = false;
}

function showProjectorLiveLeaderboard() {
  projectorQuestionView.style.display = 'none';
  projectorLiveLeaderboard.style.display = 'block';
  projectorTimerRing.style.visibility = 'hidden';
  projectorLeaderboardToggle.textContent = 'Back to Question';
  projectorLeaderboardToggle.hidden = false;
}

function applyProjectorState(state) {
  if (!state) return;
  currentProjectorState = state;

  projectorQuizTitle.textContent = state.quizTitle || 'QuizLAN';

  if (state.status === 'LOBBY') {
    projectorLobby.style.display = 'block';
    projectorQuestionView.style.display = 'none';
    projectorLiveLeaderboard.style.display = 'none';
    projectorEndedView.style.display = 'none';
    projectorTimerRing.style.visibility = 'visible';
    projectorLeaderboardToggle.hidden = true;
    projectorCorrectAnswer.hidden = true;
    lastAnswerByTeam.clear();
    renderLobbyTeams(state.teams || []);
  } else if (state.status === 'ROUND_ENDED' || state.status === 'QUIZ_ENDED') {
    projectorLobby.style.display = 'none';
    projectorQuestionView.style.display = 'none';
    projectorLiveLeaderboard.style.display = 'none';
    projectorEndedView.style.display = 'block';
    projectorLeaderboardToggle.hidden = true;
    renderProjectorEnded(state.leaderboard || state.teams || [], state);
  } else {
    // Question active, locked, reveal, paused
    projectorLobby.style.display = 'none';
    projectorEndedView.style.display = 'none';
    showProjectorQuestionView();

    if (state.question) {
      renderProjectorQuestion(state.question);
      if (state.status === 'QUESTION_REVEAL' && state.evaluation) {
        renderProjectorReveal(state.evaluation);
      }
    }
    if (state.timer) {
      updateProjectorTimer(state.timer.remainingSec, state.timer.durationSec);
    }
  }

  updateProjectorTeams({
    teams: state.teams || [],
    answeredCount: state.answeredCount || 0,
    totalConnected: state.teams ? state.teams.filter(t => t.connected).length : 0
  });
}

function renderProjectorQuestion(q) {
  if (!q) return;
  activeQuestion = q;
  if (q.quizTitle) projectorQuizTitle.textContent = q.quizTitle;
  projCat.textContent = q.category || 'General';
  projRound.textContent = `Round ${q.roundNumber || 1} / ${q.totalRounds || 1}`;
  projQNum.textContent = `Question ${q.questionNumber} / ${q.totalQuestions}`;
  projMarks.textContent = `+${q.marks ?? 10} PTS`;
  projQText.textContent = q.question;

  projOptionsGrid.innerHTML = '';
  const letters = q.options.map((_, index) => optionLetter(index));

  q.options.forEach((optText, index) => {
    const card = document.createElement('div');
    card.className = `projector-option-card opt-card-${index}`;
    card.id = `projOptCard_${index}`;

    card.innerHTML = `
      <span class="projector-option-letter">${letters[index]}</span>
      <span class="projector-option-label">${escapeHtml(optText)}</span>
      <div id="projOptStats_${index}"></div>
    `;

    projOptionsGrid.appendChild(card);
  });
}

function renderProjectorReveal(evaluation) {
  if (!evaluation) return;
  const correctIdx = evaluation.correctAnswerIndex;
  const correctText = evaluation.correctAnswerText || activeQuestion?.options?.[correctIdx] || '';
  projectorCorrectAnswerText.textContent = `${optionLetter(correctIdx)} · ${correctText}`;
  projectorCorrectAnswer.hidden = false;

  // Highlight options and show distribution
  evaluation.optionDistribution.forEach((count, idx) => {
    const card = document.getElementById(`projOptCard_${idx}`);
    const statsDiv = document.getElementById(`projOptStats_${idx}`);

    if (card) {
      if (idx === correctIdx) {
        card.classList.add('correct');
      } else {
        card.classList.add('wrong');
      }
    }

    if (statsDiv) {
      statsDiv.innerHTML = `
        <span class="badge ${idx === correctIdx ? 'badge-green' : 'badge-cyan'}" style="font-size: 0.95rem; padding: 6px 14px;">
          ${count} Team${count === 1 ? '' : 's'}
        </span>
      `;
    }
  });

  window.quizAudio.playCorrect();
}

function updateProjectorTimer(remainingSec, totalSec) {
  projectorTimerNum.textContent = Math.max(0, remainingSec);
  const progress = totalSec > 0 ? (totalSec - remainingSec) / totalSec : 1;
  projectorProgressRing.style.strokeDashoffset = CIRCUMFERENCE * Math.min(1, Math.max(0, progress));

  if (remainingSec <= 0) {
    projectorTimerRing.classList.remove('warning');
    projectorTimerRing.classList.add('finished');
    return;
  }
  projectorTimerRing.classList.remove('finished');

  if (remainingSec <= 3 && remainingSec > 0) {
    projectorTimerRing.classList.add('warning');
    window.quizAudio.playUrgentTick();
  } else {
    projectorTimerRing.classList.remove('warning');
    if (remainingSec > 0) {
      window.quizAudio.playTick();
    }
  }
}

function updateProjectorTeams(data) {
  const total = data.teams ? data.teams.length : 0;
  const answered = data.answeredCount || 0;
  projAnsweredCounter.textContent = `Live Responses: ${answered} / ${total} Teams Answered`;
  renderProjectorLiveLeaderboard(data.teams || []);

  if (projectorLobby.style.display === 'block') {
    renderLobbyTeams(data.teams || []);
  }
}

function renderProjectorLiveLeaderboard(teams) {
  if (!projectorLiveLeaderboardBody) return;

  teams.forEach((team) => {
    if (team.answeredOption !== null && team.answeredOption !== undefined) {
      lastAnswerByTeam.set(team.id, Number(team.answeredOption));
    }
  });

  const orderedTeams = [...teams].sort((a, b) =>
    (a.rank || Number.MAX_SAFE_INTEGER) - (b.rank || Number.MAX_SAFE_INTEGER) ||
    (b.score || 0) - (a.score || 0) ||
    (a.name || '').localeCompare(b.name || '')
  );
  projectorLiveLeaderboardCount.textContent = `${orderedTeams.length} ${orderedTeams.length === 1 ? 'team' : 'teams'}`;
  projectorLiveLeaderboardBody.replaceChildren();

  if (!orderedTeams.length) {
    const emptyRow = document.createElement('tr');
    const emptyCell = document.createElement('td');
    emptyCell.colSpan = 4;
    emptyCell.className = 'projector-live-empty';
    emptyCell.textContent = 'Team standings will appear as teams join.';
    emptyRow.appendChild(emptyCell);
    projectorLiveLeaderboardBody.appendChild(emptyRow);
    return;
  }

  orderedTeams.forEach((team, index) => {
    const row = document.createElement('tr');
    if ((team.rank || index + 1) <= 3) row.classList.add(`projector-live-rank-${team.rank || index + 1}`);

    const position = document.createElement('td');
    position.className = 'projector-live-position';
    position.textContent = String(team.rank || index + 1);

    const name = document.createElement('td');
    name.className = 'projector-live-team-name';
    name.textContent = team.name || team.id || 'Team';

    const points = document.createElement('td');
    points.className = 'projector-live-points';
    points.textContent = `${team.score ?? 0} pts`;

    const lastAnswer = document.createElement('td');
    lastAnswer.className = 'projector-live-answer';
    const optionIndex = lastAnswerByTeam.get(team.id);
    lastAnswer.textContent = Number.isInteger(optionIndex) ? `Option ${optionLetter(optionIndex)}` : '—';

    row.append(position, name, points, lastAnswer);
    projectorLiveLeaderboardBody.appendChild(row);
  });
}

function optionLetter(index) {
  if (!Number.isInteger(Number(index)) || Number(index) < 0) return '';
  let number = Number(index) + 1;
  let letter = '';
  while (number > 0) {
    number -= 1;
    letter = String.fromCharCode(65 + number % 26) + letter;
    number = Math.floor(number / 26);
  }
  return letter;
}

function renderLobbyTeams(teams) {
  projectorLobbyCount.textContent = teams.length;
  projectorLobbyGrid.innerHTML = '';

  if (teams.length === 0) {
    projectorLobbyGrid.innerHTML = `
      <div style="color: var(--text-dim); font-size: 1.1rem; padding: 20px 0;">
        Waiting for teams to connect to Wi-Fi and register...
      </div>
    `;
    return;
  }

  teams.forEach((t) => {
    const chip = document.createElement('div');
    chip.style.padding = '10px 18px';
    chip.style.background = '#ffffff';
    chip.style.border = '1px solid var(--line)';
    chip.style.borderRadius = '12px';
    chip.style.boxShadow = '0 2px 8px rgba(44, 66, 105, 0.04)';
    chip.style.display = 'flex';
    chip.style.alignItems = 'center';
    chip.style.gap = '10px';

    chip.innerHTML = `
      <span class="status-dot ${t.connected ? 'online' : 'offline'}"></span>
      <span style="font-family: 'JetBrains Mono', monospace; font-size: 0.85rem; font-weight: 800; color: var(--primary);">${t.id}</span>
      <strong style="color: var(--ink); font-size: 1rem;">${escapeHtml(t.name)}</strong>
    `;

    projectorLobbyGrid.appendChild(chip);
  });
}

function renderProjectorEnded(leaderboard, roundInfo = {}) {
  projectorLobby.style.display = 'none';
  projectorQuestionView.style.display = 'none';
  projectorLiveLeaderboard.style.display = 'none';
  projectorEndedView.style.display = 'block';
  projectorLeaderboardToggle.hidden = true;

  window.quizAudio.playFanfare();
  const isFinal = !roundInfo.hasNextRound;
  const roundLabel = document.getElementById('projectorRoundLabel');
  const rankingTitle = document.getElementById('projectorRankingTitle');
  const rankingLabel = document.getElementById('projectorRankingLabel');
  if (roundLabel) roundLabel.textContent = roundInfo.totalRounds > 1
    ? `Round ${roundInfo.roundNumber} Complete` : 'Competition Concluded';
  if (rankingTitle) rankingTitle.textContent = isFinal ? 'Final' : 'Round';
  if (rankingLabel) rankingLabel.textContent = isFinal ? 'Champions' : 'Standings';

  // Populate Podium 1st, 2nd, 3rd
  if (leaderboard.length >= 1) {
    podiumFirstName.textContent = leaderboard[0].name;
    podiumFirstScore.textContent = `${leaderboard[0].score} PTS`;
  }
  if (leaderboard.length >= 2) {
    podiumSecondName.textContent = leaderboard[1].name;
    podiumSecondScore.textContent = `${leaderboard[1].score} PTS`;
  } else {
    document.getElementById('podiumSecondCol').style.opacity = '0.3';
  }
  if (leaderboard.length >= 3) {
    podiumThirdName.textContent = leaderboard[2].name;
    podiumThirdScore.textContent = `${leaderboard[2].score} PTS`;
  } else {
    document.getElementById('podiumThirdCol').style.opacity = '0.3';
  }

  // Populate Extended List
  projectorFinalRankingsList.innerHTML = '';
  leaderboard.forEach((t) => {
    const row = document.createElement('div');
    row.style.padding = '14px 20px';
    row.style.background = '#ffffff';
    row.style.border = '1px solid var(--line)';
    row.style.borderRadius = '14px';
    row.style.boxShadow = '0 2px 8px rgba(44, 66, 105, 0.03)';
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.justifyContent = 'space-between';

    const medal = t.rank === 1 ? '🥇' : t.rank === 2 ? '🥈' : t.rank === 3 ? '🥉' : `#${t.rank}`;

    row.innerHTML = `
      <div style="display: flex; align-items: center; gap: 16px;">
        <span style="font-family: 'JetBrains Mono', monospace; font-size: 1.2rem; font-weight: 800; width: 32px;">
          ${medal}
        </span>
        <div>
          <strong style="color: var(--ink); font-size: 1.05rem; display: block;">${escapeHtml(t.name)}</strong>
          <span style="font-size: 0.8rem; color: var(--muted);">${t.id} • ${t.totalCorrect} Correct answers</span>
        </div>
      </div>
      <div style="font-family: 'JetBrains Mono', monospace; font-size: 1.25rem; font-weight: 800; color: var(--primary);">
        ${t.score} PTS
      </div>
    `;

    projectorFinalRankingsList.appendChild(row);
  });
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
