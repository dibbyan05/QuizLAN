// Participant Client Logic
const socket = io();

let currentTeam = null;
let activeQuestion = null;
let selectedOption = null;
let isQuestionLocked = false;
let allowChangeAnswer = false;
let currentTimerDuration = 15;

const CIRCUMFERENCE = 2 * Math.PI * 44; // ~276.46

// DOM Elements
const headerBar = document.getElementById('headerBar');
const headerTeamId = document.getElementById('headerTeamId');
const headerTeamName = document.getElementById('headerTeamName');
const headerTeamScore = document.getElementById('headerTeamScore');
const soundToggleBtn = document.getElementById('soundToggleBtn');

const joinSection = document.getElementById('joinSection');
const joinForm = document.getElementById('joinForm');
const teamNameInput = document.getElementById('teamNameInput');
const joinBtn = document.getElementById('joinBtn');
const joinErrorMsg = document.getElementById('joinErrorMsg');

const waitingSection = document.getElementById('waitingSection');
const waitingTeamTitle = document.getElementById('waitingTeamTitle');
const waitingTeamIdBadge = document.getElementById('waitingTeamIdBadge');

const questionSection = document.getElementById('questionSection');
const timerCircle = document.getElementById('timerCircle');
const timerProgress = document.getElementById('timerProgress');
const timerSeconds = document.getElementById('timerSeconds');
const questionCategory = document.getElementById('questionCategory');
const questionNumberBadge = document.getElementById('questionNumberBadge');
const questionMarksBadge = document.getElementById('questionMarksBadge');
const questionText = document.getElementById('questionText');
const optionsContainer = document.getElementById('optionsContainer');
const submissionStatus = document.getElementById('submissionStatus');

const revealSection = document.getElementById('revealSection');
const revealResultBanner = document.getElementById('revealResultBanner');
const revealStatusTitle = document.getElementById('revealStatusTitle');
const revealStatusSub = document.getElementById('revealStatusSub');
const revealCorrectText = document.getElementById('revealCorrectText');
const revealExplanationBox = document.getElementById('revealExplanationBox');
const revealExplanationText = document.getElementById('revealExplanationText');

const endedSection = document.getElementById('endedSection');
const finalRankDisplay = document.getElementById('finalRankDisplay');
const finalScoreDisplay = document.getElementById('finalScoreDisplay');
const finalLeaderboardList = document.getElementById('finalLeaderboardList');

// Notify the host if this team's quiz page is hidden during an active question.
let tabHiddenWarningSent = false;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    tabHiddenWarningSent = false;
    return;
  }

  if (
    document.visibilityState === 'hidden' &&
    currentTeam &&
    activeQuestion &&
    !isQuestionLocked &&
    questionSection.style.display !== 'none' &&
    !tabHiddenWarningSent
  ) {
    tabHiddenWarningSent = true;
    socket.emit('participant_tab_hidden');
  }
});

// Sound Toggle
function updateSoundButton() {
  const isMuted = window.quizAudio.isMuted();
  const iconSpan = document.getElementById('soundIcon');
  if (iconSpan && window.QuizIcons) {
    iconSpan.innerHTML = isMuted ? QuizIcons.get('volumeX', 16) : QuizIcons.get('volume', 16);
  }
}
updateSoundButton();

soundToggleBtn.addEventListener('click', () => {
  window.quizAudio.toggleMute();
  updateSoundButton();
});

// Switch Screen Helper
function showScreen(screen) {
  joinSection.style.display = screen === 'join' ? 'block' : 'none';
  waitingSection.style.display = screen === 'waiting' ? 'block' : 'none';
  questionSection.style.display = screen === 'question' ? 'block' : 'none';
  revealSection.style.display = screen === 'reveal' ? 'block' : 'none';
  endedSection.style.display = screen === 'ended' ? 'block' : 'none';

  if (currentTeam) {
    headerBar.style.display = 'flex';
    headerTeamId.textContent = currentTeam.id;
    headerTeamName.textContent = currentTeam.name;
    headerTeamScore.textContent = `${currentTeam.score || 0} PTS`;
  } else {
    headerBar.style.display = 'none';
  }
}

// Join / Register Handler
function handleTeamRegister(event) {
  event.preventDefault();
  const name = teamNameInput.value.trim();
  if (!name) return;

  joinBtn.disabled = true;
  joinBtn.textContent = 'Joining...';
  joinErrorMsg.style.display = 'none';

  socket.emit('register_team', { teamName: name }, (response) => {
    joinBtn.disabled = false;
    joinBtn.textContent = 'Join Competition →';

    if (!response || !response.success) {
      joinErrorMsg.textContent = response?.error || 'Registration failed. Try again.';
      joinErrorMsg.style.display = 'block';
      return;
    }

    currentTeam = {
      id: response.team.id,
      name: response.team.name,
      score: 0,
      sessionToken: response.team.sessionToken
    };

    localStorage.setItem('quizlan_token', currentTeam.sessionToken);
    localStorage.setItem('quizlan_team_id', currentTeam.id);
    localStorage.setItem('quizlan_team_name', currentTeam.name);

    waitingTeamTitle.textContent = `${currentTeam.name} Ready!`;
    waitingTeamIdBadge.textContent = currentTeam.id;

    if (response.state && response.state.status === 'QUESTION_ACTIVE') {
      applyParticipantState(response.state);
    } else {
      showScreen('waiting');
    }
  });
}

// Reconnection check
function checkStoredSession() {
  const token = localStorage.getItem('quizlan_token');
  if (!token) {
    showScreen('join');
    return;
  }

  socket.emit('reconnect_team', { sessionToken: token }, (response) => {
    if (response && response.success) {
      currentTeam = {
        id: response.team.id,
        name: response.team.name,
        score: response.team.score || 0,
        sessionToken: response.team.sessionToken
      };
      applyParticipantState(response.state);
    } else {
      // Token expired or server restarted
      localStorage.removeItem('quizlan_token');
      localStorage.removeItem('quizlan_team_id');
      localStorage.removeItem('quizlan_team_name');
      showScreen('join');
    }
  });
}

function applyParticipantState(state) {
  if (!state) return;
  if (state.team) {
    currentTeam.score = state.team.score || 0;
    headerTeamScore.textContent = `${currentTeam.score} PTS`;
  }
  if (state.settings) {
    allowChangeAnswer = Boolean(state.settings.allowChangeAnswer);
  }

  switch (state.status) {
    case 'LOBBY':
      waitingTeamTitle.textContent = `${currentTeam.name} Ready!`;
      waitingTeamIdBadge.textContent = currentTeam.id;
      showScreen('waiting');
      break;

    case 'QUESTION_ACTIVE':
    case 'PAUSED':
      if (state.question) {
        renderQuestion(state.question, state.timer);
        if (state.team && state.team.currentAnswer !== null) {
          selectOptionUI(state.team.currentAnswer);
        }
      }
      break;

    case 'QUESTION_LOCKED':
      if (state.question) {
        renderQuestion(state.question, state.timer);
        lockQuestionUI();
      }
      break;

    case 'QUESTION_REVEAL':
      if (state.evaluation) {
        renderReveal(state.evaluation, state.teamResult);
      }
      break;

    case 'QUIZ_ENDED':
    case 'ROUND_ENDED':
      if (state.leaderboard) {
        renderEnded(state.leaderboard, state);
      }
      break;

    default:
      showScreen('waiting');
  }
}

// Render Question & Options
function renderQuestion(q, timerState) {
  activeQuestion = q;
  if (typeof q.allowChangeAnswer === 'boolean') {
    allowChangeAnswer = q.allowChangeAnswer;
  }
  selectedOption = null;
  isQuestionLocked = false;
  currentTimerDuration = q.duration || 15;

  questionCategory.textContent = q.category || 'General';
  questionNumberBadge.textContent = `Q${q.questionNumber} / ${q.totalQuestions}`;
  questionMarksBadge.textContent = `+${q.marks ?? 10} PTS`;
  questionText.textContent = q.question;

  // Reset timer visuals
  timerCircle.classList.remove('timer-warning');
  const rem = timerState ? timerState.remainingSec : currentTimerDuration;
  updateTimerUI(rem, currentTimerDuration);

  // Render 4 Options
  optionsContainer.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];

  q.options.forEach((optText, index) => {
    const btn = document.createElement('button');
    btn.className = `option-btn opt-${index}`;
    btn.id = `optionBtn_${index}`;
    btn.innerHTML = `
      <span class="option-letter">${letters[index]}</span>
      <span class="option-label">${escapeHtml(optText)}</span>
    `;

    btn.addEventListener('click', () => handleOptionClick(index));
    optionsContainer.appendChild(btn);
  });

  submissionStatus.style.display = 'none';
  showScreen('question');
}

// Handle Option Click
function handleOptionClick(index) {
  if (isQuestionLocked) return;
  if (selectedOption !== null && !allowChangeAnswer) return;

  const previousSelection = selectedOption;
  selectedOption = index;

  // Vibrate phone if supported
  if (navigator.vibrate) {
    try { navigator.vibrate(40); } catch (e) {}
  }

  window.quizAudio.playSubmit();

  socket.emit('submit_answer', { optionIndex: index }, (res) => {
    if (res && res.success) {
      selectOptionUI(index);
      submissionStatus.textContent = 'Answer submitted';
      submissionStatus.className = 'submission-status submitted';
      submissionStatus.style.display = 'block';
    } else {
      selectedOption = previousSelection;
      if (previousSelection !== null) {
        selectOptionUI(previousSelection);
      } else {
        optionsContainer.querySelectorAll('.option-btn').forEach((button) => button.classList.remove('selected'));
      }
      submissionStatus.textContent = res?.error || 'Submission failed';
      submissionStatus.className = 'submission-status locked';
      submissionStatus.style.display = 'block';
    }
  });
}

function selectOptionUI(index) {
  const allBtns = optionsContainer.querySelectorAll('.option-btn');
  allBtns.forEach((btn, idx) => {
    if (idx === index) {
      btn.classList.add('selected');
    } else {
      btn.classList.remove('selected');
    }
  });

  submissionStatus.textContent = 'Answer recorded';
  submissionStatus.className = 'submission-status submitted';
  submissionStatus.style.display = 'block';
}

function lockQuestionUI() {
  isQuestionLocked = true;
  timerSeconds.textContent = '0';
  timerProgress.style.strokeDashoffset = CIRCUMFERENCE;
  timerCircle.classList.remove('timer-warning');

  const allBtns = optionsContainer.querySelectorAll('.option-btn');
  allBtns.forEach((btn) => {
    btn.disabled = true;
  });

  submissionStatus.textContent = "Time expired. Answers locked.";
  submissionStatus.className = 'submission-status locked';
  submissionStatus.style.display = 'block';
}

// Timer UI Update
function updateTimerUI(remainingSec, totalSec) {
  timerSeconds.textContent = remainingSec;
  const progressRatio = totalSec > 0 ? (totalSec - remainingSec) / totalSec : 1;
  const offset = CIRCUMFERENCE * progressRatio;
  timerProgress.style.strokeDashoffset = offset;

  if (remainingSec <= 3 && remainingSec > 0) {
    timerCircle.classList.add('timer-warning');
    window.quizAudio.playUrgentTick();
  } else {
    timerCircle.classList.remove('timer-warning');
    if (remainingSec > 0) {
      window.quizAudio.playTick();
    }
  }
}

// Reveal Screen
function renderReveal(evaluation, teamResult) {
  showScreen('reveal');

  const isCorrect = teamResult ? teamResult.isCorrect : false;
  const points = teamResult ? teamResult.pointsEarned : 0;
  if (teamResult && teamResult.newScore !== undefined) {
    currentTeam.score = teamResult.newScore;
    headerTeamScore.textContent = `${currentTeam.score} PTS`;
  }

  if (isCorrect) {
    revealResultBanner.className = 'result-banner correct';
    revealStatusTitle.textContent = 'Correct';
    revealStatusSub.textContent = `+${points} Points Awarded`;
    window.quizAudio.playCorrect();
  } else {
    revealResultBanner.className = 'result-banner wrong';
    revealStatusTitle.textContent = teamResult?.submittedOption !== null ? 'Incorrect' : 'Time Expired';
    revealStatusSub.textContent = points !== 0 ? `${points} Points` : '+0 Points';
    window.quizAudio.playWrong();
  }

  const letters = ['A', 'B', 'C', 'D'];
  const correctLetter = letters[evaluation.correctAnswerIndex] || '';
  revealCorrectText.textContent = `Option ${correctLetter}: ${evaluation.correctAnswerText}`;

  if (evaluation.explanation) {
    revealExplanationBox.style.display = 'block';
    revealExplanationText.textContent = evaluation.explanation;
  } else {
    revealExplanationBox.style.display = 'none';
  }
}

// Quiz Ended / Leaderboard
function renderEnded(leaderboard, roundInfo = {}) {
  showScreen('ended');
  if (!roundInfo.hasNextRound) window.quizAudio.playFanfare();
  document.getElementById('participantEndBadge').textContent = roundInfo.hasNextRound
    ? `Round ${roundInfo.roundNumber} Complete` : 'Competition Completed';
  document.getElementById('participantStandingsTitle').textContent = roundInfo.hasNextRound
    ? 'Cumulative Standings' : 'Final Standings';
  document.getElementById('participantEndDescription').textContent = roundInfo.hasNextRound
    ? 'Your score carries forward. The host will start the next round shortly.'
    : 'Here are the official cumulative results from the Quiz Master.';
  document.getElementById('participantRankLabel').textContent = roundInfo.hasNextRound
    ? 'Your Current Rank' : 'Your Final Rank';

  // Find team's rank
  const myEntry = leaderboard.find((t) => t.id === currentTeam.id);
  if (myEntry) {
    finalRankDisplay.textContent = formatRank(myEntry.rank);
    finalScoreDisplay.textContent = `${myEntry.score} Points (${myEntry.totalCorrect} Correct)`;
  }

  finalLeaderboardList.innerHTML = '';
  leaderboard.forEach((t) => {
    const item = document.createElement('div');
    item.style.padding = '14px 16px';
    item.style.borderRadius = '14px';
    item.style.background = t.id === currentTeam.id ? '#edf1ff' : '#ffffff';
    item.style.border = t.id === currentTeam.id ? '1.5px solid var(--primary)' : '1px solid var(--line)';
    item.style.boxShadow = '0 2px 8px rgba(44, 66, 105, 0.03)';
    item.style.display = 'flex';
    item.style.alignItems = 'center';
    item.style.justifyContent = 'space-between';

    item.innerHTML = `
      <div style="display: flex; align-items: center; gap: 12px;">
        <span style="font-size: 1.1rem; font-weight: 800; font-family: 'JetBrains Mono', monospace; width: 28px;">
          ${getMedalOrRank(t.rank)}
        </span>
        <div>
          <strong style="color: var(--ink); display: block;">${escapeHtml(t.name)}</strong>
          <span style="font-size: 0.75rem; color: var(--muted);">${t.id}</span>
        </div>
      </div>
      <div style="font-family: 'JetBrains Mono', monospace; font-size: 1rem; font-weight: 800; color: var(--primary);">
        ${t.score} PTS
      </div>
    `;
    finalLeaderboardList.appendChild(item);
  });
}

function formatRank(rank) {
  if (rank === 1) return '1st Place - Champion';
  if (rank === 2) return '2nd Place - Runner Up';
  if (rank === 3) return '3rd Place';
  return `${rank}th Place`;
}

function getMedalOrRank(rank) {
  if (rank === 1) return '<span class="rank-badge rank-1">1ST</span>';
  if (rank === 2) return '<span class="rank-badge rank-2">2ND</span>';
  if (rank === 3) return '<span class="rank-badge rank-3">3RD</span>';
  return `<span class="rank-badge rank-other">#${rank}</span>`;
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Socket IO Event Listeners
socket.on('connect', () => {
  checkStoredSession();
});

socket.on('timer_tick', (data) => {
  if (isQuestionLocked) return;
  updateTimerUI(data.remainingSec, data.durationSec);
});

socket.on('question_start', (data) => {
  renderQuestion(data.question, data.timer);
});

socket.on('quiz_rules_update', (data) => {
  if (data && typeof data.allowChangeAnswer === 'boolean') {
    allowChangeAnswer = data.allowChangeAnswer;
  }
});

socket.on('question_lock', () => {
  window.quizAudio.playLock();
  lockQuestionUI();
});

socket.on('team_question_result', (data) => {
  renderReveal(data, {
    isCorrect: data.isCorrect,
    pointsEarned: data.pointsEarned,
    submittedOption: data.submittedOption,
    newScore: data.newScore
  });
});

socket.on('quiz_end', (data) => {
  renderEnded(data.leaderboard, data);
});

socket.on('score_adjusted', (data) => {
  if (currentTeam) {
    currentTeam.score = data.score;
    headerTeamScore.textContent = `${currentTeam.score} PTS`;
  }
});

socket.on('team_kicked', (data) => {
  alert(data.message || 'You have been removed from the quiz by the host.');
  localStorage.removeItem('quizlan_token');
  localStorage.removeItem('quizlan_team_id');
  localStorage.removeItem('quizlan_team_name');
  window.location.reload();
});
