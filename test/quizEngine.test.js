import assert from 'node:assert';
import TeamManager from '../server/teamManager.js';
import QuizEngine, { QuizStatus } from '../server/quizEngine.js';
import AnswerEvaluator from '../server/evaluator.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runTests() {
  console.log('🧪 Starting QuizLAN Automated Tests...\n');

  // Test 1: TeamManager Registration & Duplication Prevention
  console.log('Test 1: TeamManager Registration & Validation');
  const teamManager = new TeamManager();

  const t1 = teamManager.registerTeam('Tech Titans', 'socket_1');
  assert.strictEqual(t1.success, true);
  assert.strictEqual(t1.team.id, 'T01');
  assert.strictEqual(t1.team.name, 'Tech Titans');
  assert.ok(t1.team.sessionToken);

  const t2 = teamManager.registerTeam('Quantum Minds', 'socket_2');
  assert.strictEqual(t2.success, true);
  assert.strictEqual(t2.team.id, 'T02');

  // Duplicate name check (case-insensitive)
  const dup = teamManager.registerTeam('tech titans', 'socket_3');
  assert.strictEqual(dup.success, false);
  assert.ok(dup.error.includes('already taken'));

  // Empty name check
  const empty = teamManager.registerTeam('   ', 'socket_4');
  assert.strictEqual(empty.success, false);
  assert.ok(empty.error.includes('empty'));

  console.log('  ✓ Team registration, IDs (T01, T02), and duplicate checks passed.');

  // Test 2: Reconnection
  console.log('Test 2: Reconnection Handling with Session Token');
  teamManager.handleDisconnect('socket_1');
  const disconnectedT1 = teamManager.getTeamById('T01');
  assert.strictEqual(disconnectedT1.connected, false);

  const reconnected = teamManager.reconnectTeam(t1.team.sessionToken, 'socket_1_new');
  assert.strictEqual(reconnected.success, true);
  assert.strictEqual(disconnectedT1.connected, true);
  assert.strictEqual(disconnectedT1.socketId, 'socket_1_new');
  console.log('  ✓ Disconnect and token-based reconnection verified.');

  // Test 3: Answer Sanitization & Security Boundary
  console.log('Test 3: Security - Answer Key Stripping');
  const quizzesDir = path.join(__dirname, '..', 'data', 'quizzes');
  const quizPath = path.join(quizzesDir, 'quiz.json');
  const availableQuizPath = fs.existsSync(quizPath)
    ? quizPath
    : path.join(quizzesDir, fs.readdirSync(quizzesDir).find((file) => file.endsWith('.json')) || 'quiz.json');
  const rawQuiz = JSON.parse(fs.readFileSync(availableQuizPath, 'utf8'));

  const engine = new QuizEngine(teamManager);
  engine.loadQuiz(rawQuiz);

  const publicQ = engine.getPublicQuestion();
  assert.strictEqual(publicQ.correctAnswer, undefined, 'CRITICAL: correctAnswer must NOT be in public question!');
  assert.strictEqual(publicQ.explanation, undefined, 'explanation must NOT be in active public question!');
  assert.ok(publicQ.question);
  assert.strictEqual(publicQ.options.length, 4);
  console.log('  ✓ Public question strictly strips correctAnswer.');

  // Test 4: Quiz Engine State Transitions & Timer
  console.log('Test 4: Lifecycle - Start Quiz -> Question 1 -> Submit Answers');
  assert.strictEqual(engine.status, QuizStatus.LOBBY);
  teamManager.registrationLocked = true;

  const startRes = engine.startQuiz();
  assert.strictEqual(startRes.success, true);
  assert.strictEqual(engine.status, QuizStatus.QUESTION_ACTIVE);
  assert.strictEqual(engine.currentQuestionIndex, 0);

  // Submit Answer for T01 (Correct: Option 2 is HTTPS in Q1)
  const sub1 = engine.submitAnswer('T01', 2);
  assert.strictEqual(sub1.success, true);
  assert.strictEqual(sub1.optionIndex, 2);

  // Submit Answer for T02 (Wrong: Option 0 is HTTP)
  const sub2 = engine.submitAnswer('T02', 0);
  assert.strictEqual(sub2.success, true);
  assert.strictEqual(sub2.optionIndex, 0);

  // Duplicate submission attempt (with allowChangeAnswer = false)
  const dupSub = engine.submitAnswer('T01', 1);
  assert.strictEqual(dupSub.success, false);
  assert.ok(dupSub.error.includes('already submitted'));
  console.log('  ✓ Team answer submissions & duplicate prevention verified.');

  // Test 5: Evaluation & Scoring
  console.log('Test 5: Evaluation & Leaderboard');
  const lockRes = engine.lockQuestion();
  assert.strictEqual(lockRes.success, true);
  assert.ok(lockRes.evaluation);
  assert.strictEqual(lockRes.evaluation.correctAnswerIndex, 2);

  const t1Data = teamManager.getTeamById('T01');
  const t2Data = teamManager.getTeamById('T02');
  assert.strictEqual(t1Data.score, 10, 'T01 should have +10 marks');
  assert.strictEqual(t2Data.score, 0, 'T02 should have 0 marks');

  const leaderboard = teamManager.getAllTeamsSummary();
  assert.strictEqual(leaderboard[0].id, 'T01');
  assert.strictEqual(leaderboard[0].rank, 1);
  assert.strictEqual(leaderboard[1].id, 'T02');
  assert.strictEqual(leaderboard[1].rank, 2);
  console.log('  ✓ Automatic evaluation, scoring, and leaderboard generation verified.');

  // Test 6: Question Progression & End of Quiz
  console.log('Test 6: Question Progression');
  const nextQ = engine.nextQuestion();
  assert.strictEqual(nextQ.success, true);
  assert.strictEqual(engine.currentQuestionIndex, 1);
  assert.strictEqual(engine.status, QuizStatus.QUESTION_ACTIVE);

  // Skip question
  engine.skipQuestion();
  assert.strictEqual(engine.currentQuestionIndex, 2);

  // End Quiz
  const endRes = engine.endQuiz();
  assert.strictEqual(endRes.success, true);
  assert.strictEqual(engine.status, QuizStatus.QUIZ_ENDED);
  console.log('  ✓ Question progression and quiz completion verified.');

  console.log('\n======================================================');
  console.log('🎉 ALL 6 TEST SUITES PASSED FLAWLESSLY!');
  console.log('======================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
