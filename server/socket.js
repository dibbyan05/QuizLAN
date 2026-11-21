import { QuizStatus } from './quizEngine.js';

export function setupSocketIO(io, quizEngine, teamManager, hostSecurity, auditHostAction = () => {}) {
  // Wire up QuizEngine event handlers to broadcast via Socket.IO
  quizEngine.setEventHandler('onTimerTick', (tickData) => {
    io.emit('timer_tick', tickData);
  });

  quizEngine.setEventHandler('onStateChange', (status) => {
    io.emit('state_change', { status });
    // Also push fresh host state to host room
    io.to('host_room').emit('host_state_update', quizEngine.getHostState());
  });

  quizEngine.setEventHandler('onQuestionStart', (publicQuestion, timerState) => {
    // Send sanitized question to participants and projector
    io.to('participants_room').emit('question_start', {
      question: publicQuestion,
      timer: timerState
    });
    io.to('projector_room').emit('question_start', {
      question: publicQuestion,
      timer: timerState
    });

    // Send complete host question details to host
    io.to('host_room').emit('host_question_start', {
      question: quizEngine.getCurrentQuestion(),
      publicQuestion,
      timer: timerState
    });
  });

  quizEngine.setEventHandler('onQuestionLock', (evaluation) => {
    // Notify all participants that time is up and answers are locked
    io.to('participants_room').emit('question_lock', {
      questionId: evaluation.questionId
    });
    io.to('projector_room').emit('question_lock', {
      questionId: evaluation.questionId,
      optionDistribution: evaluation.optionDistribution
    });
    io.to('host_room').emit('host_question_lock', evaluation);
  });

  quizEngine.setEventHandler('onAnswerReveal', (evaluation) => {
    // Broadcast public answer reveal (correct answer index, text, explanation, distribution)
    const publicReveal = {
      questionId: evaluation.questionId,
      correctAnswerIndex: evaluation.correctAnswerIndex,
      correctAnswerText: evaluation.correctAnswerText,
      explanation: evaluation.explanation,
      optionDistribution: evaluation.optionDistribution,
      leaderboard: teamManager.getAllTeamsSummary()
    };

    io.to('projector_room').emit('answer_reveal', publicReveal);

    // Send personalized results to each individual team room
    for (const res of evaluation.results) {
      io.to(`team_${res.teamId}`).emit('team_question_result', {
        ...publicReveal,
        isCorrect: res.isCorrect,
        pointsEarned: res.pointsEarned,
        submittedOption: res.submittedOption,
        newScore: res.newScore
      });
    }

    // Host receives full evaluation details
    io.to('host_room').emit('host_answer_reveal', evaluation);
  });

  quizEngine.setEventHandler('onQuizEnd', (leaderboard, roundInfo) => {
    io.emit('quiz_end', { leaderboard, ...roundInfo });
    io.to('host_room').emit('host_state_update', quizEngine.getHostState());
  });

  quizEngine.setEventHandler('onRoundEnd', (leaderboard, roundInfo) => {
    io.to('projector_room').emit('round_end_standings', { leaderboard, ...roundInfo });
  });

  quizEngine.setEventHandler('onTeamListUpdate', () => {
    const teams = teamManager.getAllTeamsSummary();
    const answeredCount = teamManager.getAnsweredCount();
    const totalConnected = teamManager.getTotalConnectedCount();

    io.to('host_room').emit('team_list_update', {
      teams,
      answeredCount,
      totalConnected
    });
    io.to('projector_room').emit('team_list_update', {
      teams,
      answeredCount,
      totalConnected
    });
  });

  // Client socket connection handler
  io.on('connection', (socket) => {
    const requireHostControl = (eventName, callback) => {
      const session = hostSecurity?.getSessionByKey(socket.data.hostSessionKey, { touch: true });
      if (socket.data.role === 'host' && session?.role === 'host') {
        auditHostAction(eventName);
        socket.data.hostSessionKey = session.key;
        return true;
      }

      if (typeof callback === 'function') callback({ success: false, statusCode: 401, error: 'Host authentication required.' });
      if (socket.data.role === 'host') {
        socket.emit('host_session_revoked');
        socket.disconnect(true);
      } else {
        socket.data.hostAuthorizationFailures = (socket.data.hostAuthorizationFailures || 0) + 1;
        if (socket.data.hostAuthorizationFailures >= 3) socket.disconnect(true);
      }
      return false;
    };

    const competitionIsLive = () => ![QuizStatus.LOBBY, QuizStatus.QUIZ_ENDED].includes(quizEngine.status);
    const flagTeamIneligible = (team, reason) => {
      if (!team || !competitionIsLive()) return false;
      const flaggedTeam = teamManager.markTeamIneligible(team.id, reason);
      if (!flaggedTeam) return false;

      const warning = {
        teamId: flaggedTeam.id,
        teamName: flaggedTeam.name,
        reason,
        questionNumber: quizEngine.currentQuestionIndex + 1,
        occurredAt: Date.now()
      };
      io.to('host_room').emit('participant_tab_warning', warning);
      io.to(`team_${flaggedTeam.id}`).emit('team_ineligible', warning);
      quizEngine.events.onTeamListUpdate();
      return true;
    };

    // Participant: Team Registration
    socket.on('register_team', (data, callback) => {
      const { teamName } = data || {};
      const result = teamManager.registerTeam(teamName, socket.id);

      if (!result.success) {
        if (typeof callback === 'function') callback(result);
        return;
      }

      const team = result.team;
      socket.join(`team_${team.id}`);
      socket.join('participants_room');

      // Trigger team list update
      quizEngine.events.onTeamListUpdate();

      const response = {
        success: true,
        team: {
          id: team.id,
          name: team.name,
          sessionToken: team.sessionToken,
          eligible: team.eligible !== false,
          ineligibleReason: team.ineligibleReason || null
        },
        state: quizEngine.getParticipantState(team.id)
      };

      if (typeof callback === 'function') callback(response);
    });

    // Participant: Reconnect using Session Token
    socket.on('reconnect_team', (data, callback) => {
      const { sessionToken } = data || {};
      const result = teamManager.reconnectTeam(sessionToken, socket.id);

      if (!result.success) {
        if (typeof callback === 'function') callback(result);
        return;
      }

      const team = result.team;
      socket.join(`team_${team.id}`);
      socket.join('participants_room');

      quizEngine.events.onTeamListUpdate();

      const response = {
        success: true,
        team: {
          id: team.id,
          name: team.name,
          score: team.score,
          sessionToken: team.sessionToken,
          eligible: team.eligible !== false,
          ineligibleReason: team.ineligibleReason || null
        },
        state: quizEngine.getParticipantState(team.id)
      };

      if (typeof callback === 'function') callback(response);
    });

    // Participant: Submit Answer
    socket.on('submit_answer', (data, callback) => {
      const team = teamManager.getTeamBySocketId(socket.id);
      if (!team) {
        const err = { success: false, error: 'Team not recognized or session expired.' };
        if (typeof callback === 'function') callback(err);
        return;
      }

      const { optionIndex } = data || {};
      const result = quizEngine.submitAnswer(team.id, optionIndex);

      if (typeof callback === 'function') callback(result);
    });

    // Participant: report leaving the quiz experience during a competition.
    socket.on('participant_integrity_violation', (data, callback) => {
      const team = teamManager.getTeamBySocketId(socket.id);
      const allowedReasons = new Set(['tab_hidden', 'fullscreen_exit', 'quit_button', 'back_navigation', 'connection_lost']);
      const reason = allowedReasons.has(data?.reason) ? data.reason : 'tab_hidden';
      const newlyFlagged = flagTeamIneligible(team, reason);
      if (typeof callback === 'function') callback({
        success: Boolean(team && (newlyFlagged || team.eligible === false)),
        eligible: team ? team.eligible !== false : false
      });
    });

    // Host: Join Host Room & Request State
    socket.on('host_join', (data, callback) => {
      if (!requireHostControl('host_join', callback)) return;
      socket.join('host_room');
      const hostState = quizEngine.getHostState();
      if (typeof callback === 'function') callback({ success: true, state: hostState });
      socket.emit('host_state_update', hostState);
    });

    socket.on('host_session_ping', (_data, callback) => {
      if (!requireHostControl('host_session_ping', callback)) return;
      if (typeof callback === 'function') callback({ success: true });
    });

    // Host Controls
    socket.on('host_start_quiz', (data, callback) => {
      if (!requireHostControl('host_start_quiz', callback)) return;
      const result = quizEngine.startQuiz();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_configure_rounds', (data, callback) => {
      if (!requireHostControl('host_configure_rounds', callback)) return;
      const result = quizEngine.configureRounds(data && data.quizzes);
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_start_question', (data, callback) => {
      if (!requireHostControl('host_start_question', callback)) return;
      const index = data && data.index !== undefined ? data.index : quizEngine.currentQuestionIndex;
      const result = quizEngine.startQuestion(index);
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_lock_question', (data, callback) => {
      if (!requireHostControl('host_lock_question', callback)) return;
      const result = quizEngine.lockQuestion();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_reveal_answer', (data, callback) => {
      if (!requireHostControl('host_reveal_answer', callback)) return;
      const result = quizEngine.revealAnswer();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_next_question', (data, callback) => {
      if (!requireHostControl('host_next_question', callback)) return;
      const result = quizEngine.nextQuestion();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_end_round', (data, callback) => {
      if (!requireHostControl('host_end_round', callback)) return;
      const result = quizEngine.endRound();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_prev_question', (data, callback) => {
      if (!requireHostControl('host_prev_question', callback)) return;
      const result = quizEngine.prevQuestion();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_skip_question', (data, callback) => {
      if (!requireHostControl('host_skip_question', callback)) return;
      const result = quizEngine.skipQuestion();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_pause_quiz', (data, callback) => {
      if (!requireHostControl('host_pause_quiz', callback)) return;
      const result = quizEngine.pauseQuiz();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_resume_quiz', (data, callback) => {
      if (!requireHostControl('host_resume_quiz', callback)) return;
      const result = quizEngine.resumeQuiz();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_end_quiz', (data, callback) => {
      if (!requireHostControl('host_end_quiz', callback)) return;
      const result = quizEngine.endQuiz();
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_reset_quiz', (data, callback) => {
      if (!requireHostControl('host_reset_quiz', callback)) return;
      const result = quizEngine.resetQuiz();
      if (result.success) {
        for (const team of teamManager.teams.values()) {
          io.to(`team_${team.id}`).emit('team_eligibility_restored');
        }
      }
      if (typeof callback === 'function') callback(result);
    });

    socket.on('host_toggle_registration', (data, callback) => {
      if (!requireHostControl('host_toggle_registration', callback)) return;
      const locked = Boolean(data && data.locked);
      if (quizEngine.status !== QuizStatus.LOBBY && !locked) {
        if (typeof callback === 'function') callback({ success: false, error: 'Registration must stay locked after the competition starts.' });
        return;
      }
      teamManager.registrationLocked = locked;
      io.to('host_room').emit('host_state_update', quizEngine.getHostState());
      if (typeof callback === 'function') callback({ success: true, locked });
    });

    socket.on('host_kick_team', (data, callback) => {
      if (!requireHostControl('host_kick_team', callback)) return;
      const { teamId } = data || {};
      const team = teamManager.getTeamById(teamId);
      if (team && team.socketId) {
        io.to(team.socketId).emit('team_kicked', { message: 'You have been removed by the host.' });
      }
      if (team) quizEngine.recordPendingAnswerForRemovedTeam(team);
      const success = teamManager.removeTeam(teamId);
      quizEngine.events.onTeamListUpdate();
      if (typeof callback === 'function') callback({ success });
    });

    socket.on('host_adjust_score', (data, callback) => {
      if (!requireHostControl('host_adjust_score', callback)) return;
      const { teamId, delta } = data || {};
      const team = teamManager.getTeamById(teamId);
      const scoreDelta = Number(delta);
      if (!Number.isFinite(scoreDelta)) {
        if (typeof callback === 'function') callback({ success: false, error: 'Score adjustment must be a finite number.' });
      } else if (team) {
        const previousScore = team.score;
        team.score = previousScore + scoreDelta;
        if (!Number.isFinite(team.score)) {
          team.score = previousScore;
          if (typeof callback === 'function') callback({ success: false, error: 'Score adjustment exceeds the supported range.' });
          return;
        }
        quizEngine.events.onTeamListUpdate();
        io.to(`team_${team.id}`).emit('score_adjusted', { score: team.score });
        if (typeof callback === 'function') callback({ success: true, newScore: team.score });
      } else {
        if (typeof callback === 'function') callback({ success: false, error: 'Team not found' });
      }
    });

    socket.on('host_update_settings', (data, callback) => {
      if (!requireHostControl('host_update_settings', callback)) return;
      const { settings } = data || {};
      try {
        const updated = quizEngine.updateSettings(settings || {});
        io.to('host_room').emit('host_state_update', quizEngine.getHostState());
        io.emit('quiz_rules_update', {
          allowChangeAnswer: updated.allowChangeAnswer
        });
        if (typeof callback === 'function') callback({ success: true, settings: updated });
      } catch (err) {
        if (typeof callback === 'function') callback({ success: false, error: err.message });
      }
    });

    // Projector: Join Projector Room & Request Public State
    socket.on('projector_join', (data, callback) => {
      socket.join('projector_room');
      const projectorState = {
        status: quizEngine.status,
        quizTitle: quizEngine.quizData ? quizEngine.quizData.title : 'QuizLAN',
        roundNumber: quizEngine.currentRoundIndex + 1,
        totalRounds: quizEngine.roundQuizzes ? quizEngine.roundQuizzes.length : 1,
        hasNextRound: Boolean(quizEngine.roundQuizzes && quizEngine.currentRoundIndex < quizEngine.roundQuizzes.length - 1),
        currentQuestionIndex: quizEngine.currentQuestionIndex,
        totalQuestions: quizEngine.quizData ? quizEngine.quizData.questions.length : 0,
        question: quizEngine.getPublicQuestion(),
        timer: quizEngine.timer.getState(),
        teams: teamManager.getAllTeamsSummary(),
        leaderboard: quizEngine.status === QuizStatus.ROUND_ENDED || quizEngine.status === QuizStatus.QUIZ_ENDED
          ? teamManager.getAllTeamsSummary() : null,
        answeredCount: teamManager.getAnsweredCount(),
        totalTeams: teamManager.teams.size,
        evaluation: quizEngine.status === QuizStatus.QUESTION_REVEAL && quizEngine.currentEvaluation ? {
          questionId: quizEngine.currentEvaluation.questionId,
          correctAnswerIndex: quizEngine.currentEvaluation.correctAnswerIndex,
          correctAnswerText: quizEngine.currentEvaluation.correctAnswerText,
          explanation: quizEngine.currentEvaluation.explanation,
          optionDistribution: quizEngine.currentEvaluation.optionDistribution
        } : null
      };

      if (typeof callback === 'function') callback({ success: true, state: projectorState });
      socket.emit('projector_state_update', projectorState);
    });

    // Handle Disconnect
    socket.on('disconnect', () => {
      const disconnectedTeam = teamManager.handleDisconnect(socket.id);
      if (disconnectedTeam) {
        quizEngine.events.onTeamListUpdate();
        if (competitionIsLive()) {
          const disconnectedTeamId = disconnectedTeam.id;
          const disconnectTimer = setTimeout(() => {
            const stillDisconnected = teamManager.getTeamById(disconnectedTeamId);
            if (stillDisconnected && !stillDisconnected.connected) {
              flagTeamIneligible(stillDisconnected, 'connection_lost');
            }
          }, 5000);
          disconnectTimer.unref?.();
        }
      }
    });
  });
}
