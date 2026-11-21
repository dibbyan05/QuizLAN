import AuthoritativeTimer from './timer.js';
import AnswerEvaluator from './evaluator.js';
import { validateQuizData } from './quizValidator.js';

export const QuizStatus = {
  LOBBY: 'LOBBY',
  QUESTION_ACTIVE: 'QUESTION_ACTIVE',
  QUESTION_LOCKED: 'QUESTION_LOCKED',
  QUESTION_REVEAL: 'QUESTION_REVEAL',
  ROUND_ENDED: 'ROUND_ENDED',
  PAUSED: 'PAUSED',
  QUIZ_ENDED: 'QUIZ_ENDED'
};

class QuizEngine {
  constructor(teamManager) {
    this.teamManager = teamManager;
    this.timer = new AuthoritativeTimer();
    this.status = QuizStatus.LOBBY;
    this.previousStatusBeforePause = null;

    this.quizData = null;
    this.roundQuizzes = null;
    this.currentRoundIndex = 0;
    this.currentQuestionIndex = 0;
    this.currentEvaluation = null;
    this.answerHistory = [];

    // Configurable settings
    this.settings = {
      autoAdvance: false, // Wait for host to trigger next question by default, or auto
      autoReveal: true, // Automatically reveal after timer ends
      revealDurationSec: 5, // Auto-advance countdown if autoAdvance is true
      allowChangeAnswer: false, // Whether teams can change their answer before timer expires
      negativeMarking: 0
    };

    // Event hooks
    this.events = {
      onStateChange: () => {},
      onTimerTick: () => {},
      onQuestionStart: () => {},
      onQuestionLock: () => {},
      onAnswerReveal: () => {},
      onQuizEnd: () => {},
      onRoundEnd: () => {},
      onTeamListUpdate: () => {}
    };

    this.autoAdvanceTimeout = null;
    this.roundTransitionTimeout = null;
  }

  setEventHandler(event, callback) {
    if (this.events[event] !== undefined) {
      this.events[event] = callback;
    }
  }

  loadQuiz(quizData) {
    if (this.status !== QuizStatus.LOBBY) return { success: false, error: 'Quizzes can only be loaded from the lobby.' };
    const validationError = validateQuizData(quizData);
    if (validationError) return { success: false, error: `Invalid quiz format: ${validationError}` };

    this.quizData = quizData;
    this.roundQuizzes = null;
    this.currentRoundIndex = 0;
    this.currentQuestionIndex = 0;
    this.status = QuizStatus.LOBBY;
    this.currentEvaluation = null;
    this.answerHistory = [];
    this.timer.stop();
    if (this.autoAdvanceTimeout) clearTimeout(this.autoAdvanceTimeout);
    if (this.roundTransitionTimeout) clearTimeout(this.roundTransitionTimeout);
    this.roundTransitionTimeout = null;

    if (quizData.negativeMarking !== undefined) {
      this.settings.negativeMarking = quizData.negativeMarking;
    }
    if (quizData.allowChangeAnswer !== undefined) {
      this.settings.allowChangeAnswer = quizData.allowChangeAnswer;
    }

    this.teamManager.clearCurrentAnswers();
    this.events.onStateChange(this.status);
    return { success: true, totalQuestions: quizData.questions.length };
  }

  configureRounds(roundQuizzes) {
    if (this.status !== QuizStatus.LOBBY) {
      return { success: false, error: 'Rounds can only be configured from the lobby.' };
    }
    if (!Array.isArray(roundQuizzes) || roundQuizzes.length < 1 || roundQuizzes.length > 10) {
      return { success: false, error: 'Rounds must contain between 1 and 10 valid quizzes.' };
    }
    for (const [index, quiz] of roundQuizzes.entries()) {
      const validationError = validateQuizData(quiz);
      if (validationError) return { success: false, error: `Round ${index + 1}: ${validationError}` };
    }
    this.roundQuizzes = roundQuizzes;
    this.currentRoundIndex = 0;
    this.quizData = roundQuizzes[0];
    this.currentQuestionIndex = 0;
    this.currentEvaluation = null;
    this.answerHistory = [];
    this.status = QuizStatus.LOBBY;
    this.timer.stop();
    if (this.roundTransitionTimeout) clearTimeout(this.roundTransitionTimeout);
    this.roundTransitionTimeout = null;
    this.teamManager.clearCurrentAnswers();
    this.events.onStateChange(this.status);
    return { success: true, totalRounds: roundQuizzes.length };
  }

  startNextRound() {
    if (this.status !== QuizStatus.ROUND_ENDED || !this.roundQuizzes || this.currentRoundIndex >= this.roundQuizzes.length - 1) {
      return { success: false, error: 'There is no next round to start.' };
    }
    if (this.roundTransitionTimeout) clearTimeout(this.roundTransitionTimeout);
    this.roundTransitionTimeout = null;
    this.currentRoundIndex += 1;
    this.quizData = this.roundQuizzes[this.currentRoundIndex];
    if (this.quizData.negativeMarking !== undefined) {
      this.settings.negativeMarking = this.quizData.negativeMarking;
    }
    if (this.quizData.allowChangeAnswer !== undefined) {
      this.settings.allowChangeAnswer = this.quizData.allowChangeAnswer;
    }
    this.currentQuestionIndex = 0;
    this.currentEvaluation = null;
    this.teamManager.clearCurrentAnswers();
    // Carry the current competition scores forward. Only the quiz data and
    // per-question answers change at a round boundary.
    this.events.onTeamListUpdate();
    return this.startQuestion(0);
  }

  updateSettings(newSettings) {
    if (!newSettings || typeof newSettings !== 'object' || Array.isArray(newSettings)) {
      throw new Error('Settings must be an object.');
    }
    const nextSettings = { ...this.settings };
    for (const [key, value] of Object.entries(newSettings)) {
      if (!Object.hasOwn(this.settings, key)) throw new Error(`Unknown setting: ${key}`);
      if (['autoAdvance', 'autoReveal', 'allowChangeAnswer'].includes(key)) {
        if (typeof value !== 'boolean') throw new Error(`${key} must be true or false.`);
      } else if (key === 'negativeMarking') {
        if (!Number.isFinite(value) || value < 0) throw new Error('negativeMarking must be a non-negative finite number.');
      } else if (key === 'revealDurationSec') {
        if (!Number.isFinite(value) || value < 1 || value > 300) throw new Error('revealDurationSec must be between 1 and 300 seconds.');
      }
      nextSettings[key] = value;
    }
    this.settings = nextSettings;
    return this.settings;
  }

  startQuiz() {
    if (this.status !== QuizStatus.LOBBY) {
      return { success: false, error: 'The competition can only be started from the lobby.' };
    }
    if (!this.quizData || this.quizData.questions.length === 0) {
      return { success: false, error: 'No quiz loaded to start.' };
    }

    if (this.teamManager.teams.size === 0) {
      return { success: false, error: 'Cannot start quiz without any registered teams.' };
    }

    if (!this.teamManager.registrationLocked) {
      return { success: false, error: 'Lock team registration before starting the competition.' };
    }

    if (!this.roundQuizzes || this.currentRoundIndex === 0) this.teamManager.resetAllScores();
    this.answerHistory = [];
    this.currentQuestionIndex = 0;

    return this.startQuestion(0);
  }

  startQuestion(index) {
    if (!this.quizData) return { success: false, error: 'No quiz loaded.' };

    if (index < 0 || index >= this.quizData.questions.length) {
      return { success: false, error: 'Question index out of range.' };
    }

    if (this.autoAdvanceTimeout) {
      clearTimeout(this.autoAdvanceTimeout);
      this.autoAdvanceTimeout = null;
    }

    this.currentQuestionIndex = index;
    this.currentEvaluation = null;
    this.teamManager.clearCurrentAnswers();

    const question = this.quizData.questions[this.currentQuestionIndex];
    const duration = question.duration ?? this.quizData.defaultDuration ?? 15;

    this.status = QuizStatus.QUESTION_ACTIVE;

    // Start server authoritative timer
    this.timer.start(
      duration,
      (tickData) => {
        this.events.onTimerTick(tickData);
      },
      () => {
        // Authoritative timeout triggered!
        this.lockQuestion();
      }
    );

    this.events.onQuestionStart(this.getPublicQuestion(question), this.timer.getState());
    this.events.onStateChange(this.status);
    this.events.onTeamListUpdate();

    return { success: true, questionNumber: index + 1 };
  }

  lockQuestion({ reveal = this.settings.autoReveal } = {}) {
    if (this.status !== QuizStatus.QUESTION_ACTIVE && this.status !== QuizStatus.PAUSED) {
      return { success: false, error: 'Question is not active.' };
    }

    this.timer.stop();
    this.status = QuizStatus.QUESTION_LOCKED;

    // Automatically evaluate answers
    const question = this.quizData.questions[this.currentQuestionIndex];
    this.currentEvaluation = AnswerEvaluator.evaluateQuestion(
      question,
      this.teamManager,
      {
        questionNumber: this.currentQuestionIndex + 1,
        defaultMarks: this.quizData.defaultMarks || 10,
        negativeMarking: this.settings.negativeMarking
      }
    );

    const roundNumber = this.currentRoundIndex + 1;
    const questionNumber = this.currentQuestionIndex + 1;
    const questionOptions = [...(question.options || [])];
    this.currentEvaluation.results.forEach((result) => {
      const team = this.teamManager.getTeamById(result.teamId);
      const selectedOptionIndex = result.submittedOption;
      this.answerHistory.push({
        roundNumber,
        totalRounds: this.roundQuizzes ? this.roundQuizzes.length : 1,
        quizTitle: this.quizData.title || `Round ${roundNumber}`,
        questionNumber,
        questionId: question.id || `Q${String(questionNumber).padStart(3, '0')}`,
        question: question.question || '',
        options: questionOptions,
        teamId: result.teamId,
        teamName: result.teamName,
        answered: result.answered,
        outcome: !result.answered ? 'UNANSWERED' : (result.isCorrect ? 'RIGHT ANSWERS' : 'WRONG ANSWERS'),
        selectedOptionIndex,
        selectedOptionText: selectedOptionIndex === null ? '' : (questionOptions[selectedOptionIndex] ?? ''),
        submissionHistory: (team?.currentAnswer?.submissionHistory || []).map((submission) => ({
          optionIndex: submission.optionIndex,
          optionText: questionOptions[submission.optionIndex] ?? '',
          timestamp: submission.timestamp,
          remainingSec: submission.remainingSec
        })),
        correctAnswerIndex: question.correctAnswer,
        correctAnswerText: questionOptions[question.correctAnswer] ?? '',
        pointsEarned: result.pointsEarned,
        scoreAfterQuestion: result.newScore,
        isCorrect: result.answered ? result.isCorrect : null
      });
    });

    this.events.onQuestionLock(this.currentEvaluation);
    this.events.onStateChange(this.status);
    this.events.onTeamListUpdate();

    if (reveal) {
      this.revealAnswer();
    }

    return { success: true, evaluation: this.currentEvaluation };
  }

  revealAnswer() {
    if (this.status !== QuizStatus.QUESTION_LOCKED) {
      if (this.status === QuizStatus.QUESTION_ACTIVE) {
        const lockResult = this.lockQuestion({ reveal: false });
        if (!lockResult.success) return lockResult;
      } else {
        return { success: false, error: 'Cannot reveal answer in current state.' };
      }
    }

    this.status = QuizStatus.QUESTION_REVEAL;
    this.events.onAnswerReveal(this.currentEvaluation);
    this.events.onStateChange(this.status);

    // If auto-advance is enabled, schedule moving to next question
    if (this.settings.autoAdvance) {
      this.autoAdvanceTimeout = setTimeout(() => {
        const isLastQuestion = this.currentQuestionIndex >= this.quizData.questions.length - 1;
        const hasNextRound = Boolean(this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1);
        if (isLastQuestion && hasNextRound) this.endRound();
        else this.nextQuestion();
      }, this.settings.revealDurationSec * 1000);
    }

    return { success: true };
  }

  nextQuestion() {
    if (!this.quizData) return { success: false, error: 'No quiz loaded.' };
    if (this.status !== QuizStatus.QUESTION_REVEAL) {
      return { success: false, error: 'Lock and reveal the current question before continuing, or use Skip.' };
    }

    const nextIndex = this.currentQuestionIndex + 1;
    if (nextIndex >= this.quizData.questions.length) {
      if (this.roundQuizzes) {
        if (this.currentRoundIndex === this.roundQuizzes.length - 1) {
          return this.endQuiz();
        }
        return { success: false, error: 'This is the last question of the round. Use End Round to show the standings.' };
      }
      return this.endQuiz();
    }

    return this.startQuestion(nextIndex);
  }

  endRound() {
    if (this.currentQuestionIndex !== this.quizData?.questions.length - 1) {
      return { success: false, error: 'End Round is only available on the round’s last question.' };
    }

    // Make sure the final question is evaluated before publishing round scores.
    if (this.status === QuizStatus.QUESTION_ACTIVE || this.status === QuizStatus.PAUSED) {
      this.lockQuestion();
    }
    if (this.status === QuizStatus.QUESTION_LOCKED) {
      this.revealAnswer();
    }
    if (this.status !== QuizStatus.QUESTION_REVEAL) {
      return { success: false, error: 'The last question must be revealed before ending the round.' };
    }

    if (this.autoAdvanceTimeout) clearTimeout(this.autoAdvanceTimeout);
    this.autoAdvanceTimeout = null;

    if (this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1) {
      this.timer.stop();
      if (this.autoAdvanceTimeout) clearTimeout(this.autoAdvanceTimeout);
      this.autoAdvanceTimeout = null;
      this.status = QuizStatus.ROUND_ENDED;
      const leaderboard = this.teamManager.getAllTeamsSummary();
      const roundInfo = {
        roundNumber: this.currentRoundIndex + 1,
        totalRounds: this.roundQuizzes.length,
        hasNextRound: true,
        nextQuizTitle: this.roundQuizzes[this.currentRoundIndex + 1].title || `Round ${this.currentRoundIndex + 2}`
      };
      this.events.onRoundEnd(leaderboard, roundInfo);
      this.events.onStateChange(this.status);
      this.events.onTeamListUpdate();
      this.roundTransitionTimeout = setTimeout(() => this.startNextRound(), 5000);
      return { success: true, roundEnded: true, ...roundInfo };
    }

    return this.endQuiz();
  }

  prevQuestion() {
    if (!this.quizData) return { success: false, error: 'No quiz loaded.' };
    const prevIndex = Math.max(0, this.currentQuestionIndex - 1);
    return this.startQuestion(prevIndex);
  }

  skipQuestion() {
    if (![QuizStatus.QUESTION_ACTIVE, QuizStatus.QUESTION_LOCKED, QuizStatus.QUESTION_REVEAL, QuizStatus.PAUSED].includes(this.status)) {
      return { success: false, error: 'There is no active question to skip.' };
    }
    const isLastQuestion = this.currentQuestionIndex === this.quizData?.questions.length - 1;
    const hasNextRound = Boolean(this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1);
    if (this.status !== QuizStatus.QUESTION_REVEAL) {
      this.timer.stop();
      if (this.autoAdvanceTimeout) clearTimeout(this.autoAdvanceTimeout);
      this.autoAdvanceTimeout = null;
      if (this.status === QuizStatus.QUESTION_ACTIVE || this.status === QuizStatus.PAUSED) {
        this.teamManager.clearCurrentAnswers();
        this.currentEvaluation = null;
      }
      this.status = QuizStatus.QUESTION_REVEAL;
      this.events.onStateChange(this.status);
      this.events.onTeamListUpdate();
    }
    if (isLastQuestion && hasNextRound) {
      return this.endRound();
    }
    return this.nextQuestion();
  }

  pauseQuiz() {
    if (this.status === QuizStatus.QUESTION_ACTIVE) {
      this.timer.pause();
      this.previousStatusBeforePause = this.status;
      this.status = QuizStatus.PAUSED;
      this.events.onStateChange(this.status);
      return { success: true };
    }
    return { success: false, error: 'Quiz is not in an active question.' };
  }

  resumeQuiz() {
    if (this.status === QuizStatus.PAUSED) {
      this.timer.resume();
      this.status = this.previousStatusBeforePause || QuizStatus.QUESTION_ACTIVE;
      this.events.onStateChange(this.status);
      return { success: true };
    }
    return { success: false, error: 'Quiz is not paused.' };
  }

  endQuiz() {
    if (!this.quizData || this.status === QuizStatus.LOBBY) {
      return { success: false, error: 'Start a quiz before ending the competition.' };
    }
    if (this.status === QuizStatus.QUIZ_ENDED) {
      return { success: false, error: 'The competition has already ended.' };
    }
    if (this.status === QuizStatus.QUESTION_ACTIVE || this.status === QuizStatus.PAUSED) {
      this.lockQuestion({ reveal: false });
    }
    if (this.status === QuizStatus.QUESTION_LOCKED) {
      this.revealAnswer();
    }

    this.timer.stop();
    if (this.autoAdvanceTimeout) clearTimeout(this.autoAdvanceTimeout);
    if (this.roundTransitionTimeout) clearTimeout(this.roundTransitionTimeout);
    this.roundTransitionTimeout = null;

    this.status = QuizStatus.QUIZ_ENDED;
    const finalLeaderboard = this.teamManager.getAllTeamsSummary();

    this.events.onQuizEnd(finalLeaderboard, {
      roundNumber: this.currentRoundIndex + 1,
      totalRounds: this.roundQuizzes ? this.roundQuizzes.length : 1,
      hasNextRound: Boolean(this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1)
    });
    this.events.onStateChange(this.status);
    this.events.onTeamListUpdate();

    return { success: true, leaderboard: finalLeaderboard };
  }

  resetQuiz() {
    this.timer.stop();
    if (this.autoAdvanceTimeout) clearTimeout(this.autoAdvanceTimeout);
    if (this.roundTransitionTimeout) clearTimeout(this.roundTransitionTimeout);
    this.roundTransitionTimeout = null;

    this.status = QuizStatus.LOBBY;
    this.currentQuestionIndex = 0;
    this.currentEvaluation = null;
    this.answerHistory = [];
    this.roundQuizzes = null;
    this.currentRoundIndex = 0;
    this.teamManager.clearCurrentAnswers();
    this.teamManager.resetAllScores();
    this.teamManager.registrationLocked = false;

    this.events.onStateChange(this.status);
    this.events.onTeamListUpdate();
    return { success: true };
  }

  submitAnswer(teamId, optionIndex) {
    if (this.status !== QuizStatus.QUESTION_ACTIVE) {
      return { success: false, error: 'Answers are not currently accepted.' };
    }

    if (this.timer.getRemainingSeconds() <= 0) {
      return { success: false, error: 'Time has expired for this question.' };
    }

    const team = this.teamManager.getTeamById(teamId);
    if (!team) {
      return { success: false, error: 'Unregistered team.' };
    }

    if (!team.connected) {
      return { success: false, error: 'Team is not connected.' };
    }

    if (team.eligible === false) {
      return { success: false, error: 'This team is ineligible for the current competition. Contact the host.' };
    }

    // Check duplicate submission
    if (team.currentAnswer !== null && !this.settings.allowChangeAnswer) {
      return { success: false, error: 'Answer already submitted for this question.' };
    }

    const currentQuestion = this.getCurrentQuestion();
    if (!currentQuestion) {
      return { success: false, error: 'No active question.' };
    }

    const optIndex = optionIndex;
    if (!Number.isInteger(optIndex) || optIndex < 0 || optIndex >= currentQuestion.options.length) {
      return { success: false, error: 'Invalid option selected.' };
    }

    const remainingSec = this.timer.getRemainingSeconds();
    this.teamManager.recordAnswer(teamId, optIndex, remainingSec);
    this.events.onTeamListUpdate();

    return {
      success: true,
      teamId,
      optionIndex: optIndex,
      remainingSec
    };
  }

  recordPendingAnswerForRemovedTeam(team) {
    if (!team?.currentAnswer || ![QuizStatus.QUESTION_ACTIVE, QuizStatus.PAUSED].includes(this.status)) return;
    const question = this.getCurrentQuestion();
    if (!question) return;
    const questionNumber = this.currentQuestionIndex + 1;
    this.answerHistory.push({
      roundNumber: this.currentRoundIndex + 1,
      totalRounds: this.roundQuizzes ? this.roundQuizzes.length : 1,
      quizTitle: this.quizData.title || `Round ${this.currentRoundIndex + 1}`,
      questionNumber,
      questionId: question.id || `Q${String(questionNumber).padStart(3, '0')}`,
      question: question.question || '',
      options: [...(question.options || [])],
      teamId: team.id,
      teamName: team.name,
      answered: true,
      outcome: 'REMOVED BEFORE SCORING',
      selectedOptionIndex: team.currentAnswer.optionIndex,
      selectedOptionText: question.options[team.currentAnswer.optionIndex] ?? '',
      submissionHistory: (team.currentAnswer.submissionHistory || []).map((submission) => ({
        optionIndex: submission.optionIndex,
        optionText: question.options[submission.optionIndex] ?? '',
        timestamp: submission.timestamp,
        remainingSec: submission.remainingSec
      })),
      correctAnswerIndex: question.correctAnswer,
      correctAnswerText: question.options[question.correctAnswer] ?? '',
      pointsEarned: 0,
      scoreAfterQuestion: team.score,
      isCorrect: null
    });
  }

  getCurrentQuestion() {
    if (!this.quizData || !this.quizData.questions) return null;
    return this.quizData.questions[this.currentQuestionIndex] || null;
  }

  /**
   * IMPORTANT SECURITY SANITIZATION:
   * Strips correctAnswer and sensitive evaluation details before sending to participants!
   */
  getPublicQuestion(question = null) {
    const q = question || this.getCurrentQuestion();
    if (!q) return null;

    return {
      id: q.id,
      quizTitle: this.quizData ? this.quizData.title : 'QuizLAN',
      questionNumber: this.currentQuestionIndex + 1,
      totalQuestions: this.quizData ? this.quizData.questions.length : 0,
      roundNumber: this.currentRoundIndex + 1,
      totalRounds: this.roundQuizzes ? this.roundQuizzes.length : 1,
      question: q.question,
      options: q.options,
      marks: q.marks ?? this.quizData.defaultMarks ?? 10,
      duration: q.duration ?? this.quizData.defaultDuration ?? 15,
      allowChangeAnswer: this.settings.allowChangeAnswer,
      category: q.category || 'General',
      image: q.image || null
    };
  }

  getParticipantState(teamId) {
    const team = teamId ? this.teamManager.getTeamById(teamId) : null;
    const baseState = {
      status: this.status,
      quizTitle: this.quizData ? this.quizData.title : 'QuizLAN',
      currentQuestionIndex: this.currentQuestionIndex,
      totalQuestions: this.quizData ? this.quizData.questions.length : 0,
      timer: this.timer.getState(),
      settings: {
        allowChangeAnswer: this.settings.allowChangeAnswer
      },
      roundNumber: this.currentRoundIndex + 1,
      totalRounds: this.roundQuizzes ? this.roundQuizzes.length : 1,
      hasNextRound: Boolean(this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1)
    };

    if (team) {
      baseState.team = {
        id: team.id,
        name: team.name,
        score: team.score,
        eligible: team.eligible !== false,
        currentAnswer: team.currentAnswer ? team.currentAnswer.optionIndex : null
      };
    }

    if (this.status === QuizStatus.QUESTION_ACTIVE || this.status === QuizStatus.PAUSED) {
      baseState.question = this.getPublicQuestion();
    } else if (this.status === QuizStatus.QUESTION_LOCKED) {
      baseState.question = this.getPublicQuestion();
    } else if (this.status === QuizStatus.QUESTION_REVEAL) {
      baseState.question = this.getPublicQuestion();
      if (this.currentEvaluation) {
        baseState.evaluation = {
          correctAnswerIndex: this.currentEvaluation.correctAnswerIndex,
          correctAnswerText: this.currentEvaluation.correctAnswerText,
          explanation: this.currentEvaluation.explanation
        };
        // Team-specific result
        if (team) {
          const teamRes = this.currentEvaluation.results.find((r) => r.teamId === team.id);
          if (teamRes) {
            baseState.teamResult = {
              isCorrect: teamRes.isCorrect,
              pointsEarned: teamRes.pointsEarned,
              newScore: teamRes.newScore
            };
          }
        }
      }
    } else if (this.status === QuizStatus.ROUND_ENDED || this.status === QuizStatus.QUIZ_ENDED) {
      baseState.leaderboard = this.teamManager.getAllTeamsSummary();
    }

    return baseState;
  }

  getHostState() {
    return {
      status: this.status,
      quizTitle: this.quizData ? this.quizData.title : 'No Quiz Loaded',
      roundNumber: this.currentRoundIndex + 1,
      totalRounds: this.roundQuizzes ? this.roundQuizzes.length : 1,
      hasNextRound: Boolean(this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1),
      nextQuizTitle: this.roundQuizzes && this.currentRoundIndex < this.roundQuizzes.length - 1
        ? (this.roundQuizzes[this.currentRoundIndex + 1].title || `Round ${this.currentRoundIndex + 2}`)
        : null,
      quizDescription: this.quizData ? this.quizData.description : '',
      currentQuestionIndex: this.currentQuestionIndex,
      totalQuestions: this.quizData ? this.quizData.questions.length : 0,
      currentQuestion: this.getCurrentQuestion(), // Host can see full question with answer
      timer: this.timer.getState(),
      teams: this.teamManager.getAllTeamsSummary(),
      answeredCount: this.teamManager.getAnsweredCount(),
      totalTeams: this.teamManager.teams.size,
      connectedTeams: this.teamManager.getTotalConnectedCount(),
      registrationLocked: this.teamManager.registrationLocked,
      evaluation: this.currentEvaluation,
      settings: this.settings
    };
  }
}

export default QuizEngine;
