import AuthoritativeTimer from './timer.js';
import AnswerEvaluator from './evaluator.js';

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
    if (!quizData || !Array.isArray(quizData.questions) || quizData.questions.length === 0) {
      return { success: false, error: 'Invalid quiz data: must contain a questions array.' };
    }

    this.quizData = quizData;
    this.roundQuizzes = null;
    this.currentRoundIndex = 0;
    this.currentQuestionIndex = 0;
    this.status = QuizStatus.LOBBY;
    this.currentEvaluation = null;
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
    if (!Array.isArray(roundQuizzes) || roundQuizzes.length < 2 || roundQuizzes.length > 10 ||
        roundQuizzes.some((quiz) => !quiz || !Array.isArray(quiz.questions) || quiz.questions.length === 0)) {
      return { success: false, error: 'Rounds must contain between 2 and 10 valid quizzes.' };
    }
    this.roundQuizzes = roundQuizzes;
    this.currentRoundIndex = 0;
    this.quizData = roundQuizzes[0];
    this.currentQuestionIndex = 0;
    this.currentEvaluation = null;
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
    this.settings = { ...this.settings, ...newSettings };
    return this.settings;
  }

  startQuiz() {
    if (!this.quizData || this.quizData.questions.length === 0) {
      return { success: false, error: 'No quiz loaded to start.' };
    }

    if (this.teamManager.teams.size === 0) {
      return { success: false, error: 'Cannot start quiz without any registered teams.' };
    }

    this.teamManager.registrationLocked = true;
    if (!this.roundQuizzes || this.currentRoundIndex === 0) this.teamManager.resetAllScores();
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
    const duration = question.duration || this.quizData.defaultDuration || 15;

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

  lockQuestion() {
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

    this.events.onQuestionLock(this.currentEvaluation);
    this.events.onStateChange(this.status);
    this.events.onTeamListUpdate();

    if (this.settings.autoReveal) {
      this.revealAnswer();
    }

    return { success: true, evaluation: this.currentEvaluation };
  }

  revealAnswer() {
    if (this.status !== QuizStatus.QUESTION_LOCKED) {
      if (this.status === QuizStatus.QUESTION_ACTIVE) {
        this.lockQuestion();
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
        this.nextQuestion();
      }, this.settings.revealDurationSec * 1000);
    }

    return { success: true };
  }

  nextQuestion() {
    if (!this.quizData) return { success: false, error: 'No quiz loaded.' };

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
    this.timer.stop();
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

    // Check duplicate submission
    if (team.currentAnswer !== null && !this.settings.allowChangeAnswer) {
      return { success: false, error: 'Answer already submitted for this question.' };
    }

    const currentQuestion = this.getCurrentQuestion();
    if (!currentQuestion) {
      return { success: false, error: 'No active question.' };
    }

    const optIndex = Number(optionIndex);
    if (isNaN(optIndex) || optIndex < 0 || optIndex >= currentQuestion.options.length) {
      return { success: false, error: 'Invalid option selected.' };
    }

    const remainingSec = this.timer.getRemainingSeconds();
    this.teamManager.recordAnswer(teamId, optIndex, remainingSec);
    this.events.onTeamListUpdate();

    // Check if all connected teams have answered
    const totalConnected = this.teamManager.getTotalConnectedCount();
    const answeredCount = this.teamManager.getAnsweredCount();
    if (totalConnected > 0 && answeredCount >= totalConnected) {
      // Optional: automatically lock question once all active teams have answered!
      setTimeout(() => {
        if (this.status === QuizStatus.QUESTION_ACTIVE) {
          this.lockQuestion();
        }
      }, 500);
    }

    return {
      success: true,
      teamId,
      optionIndex: optIndex,
      remainingSec
    };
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
      marks: q.marks || this.quizData.defaultMarks || 10,
      duration: q.duration || this.quizData.defaultDuration || 15,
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
      evaluation: this.currentEvaluation,
      settings: this.settings
    };
  }
}

export default QuizEngine;
