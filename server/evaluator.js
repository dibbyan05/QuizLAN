class AnswerEvaluator {
  /**
   * Evaluate answers for a single question across all teams.
   * @param {Object} question - The current question object (including correctAnswer, marks, etc.)
   * @param {TeamManager} teamManager - The team manager holding team states
   * @param {Object} options - Additional evaluation configuration
   * @returns {Object} Evaluation summary
   */
  static evaluateQuestion(question, teamManager, options = {}) {
    const marks = question.marks ?? options.defaultMarks ?? 10;
    const negativeMarking = question.negativeMarking ?? options.negativeMarking ?? 0;
    const correctAnswerIndex = question.correctAnswer;
    const correctAnswerText = question.options[correctAnswerIndex] || '';

    const results = [];
    const optionDistribution = new Array(question.options.length).fill(0);
    let unansweredCount = 0;
    let correctCount = 0;
    let wrongCount = 0;

    for (const team of teamManager.teams.values()) {
      const prevScore = team.score;
      let pointsEarned = 0;
      let isCorrect = false;
      let answered = false;
      let submittedOption = null;

      if (team.eligible === false) {
        results.push({
          teamId: team.id,
          teamName: team.name,
          answered: false,
          submittedOption: null,
          isCorrect: false,
          pointsEarned: 0,
          prevScore,
          newScore: team.score,
          remainingSec: null,
          eligible: false
        });
        unansweredCount++;
        continue;
      }

      if (team.currentAnswer !== null && team.currentAnswer.optionIndex !== undefined) {
        answered = true;
        submittedOption = team.currentAnswer.optionIndex;

        if (submittedOption >= 0 && submittedOption < question.options.length) {
          optionDistribution[submittedOption]++;
        }

        if (submittedOption === correctAnswerIndex) {
          isCorrect = true;
          pointsEarned = marks;
          correctCount++;
          team.totalCorrect++;
        } else {
          isCorrect = false;
          pointsEarned = -Math.abs(negativeMarking);
          wrongCount++;
          team.totalWrong++;
        }
      } else {
        unansweredCount++;
      }

      team.score = prevScore + pointsEarned;

      results.push({
        teamId: team.id,
        teamName: team.name,
        answered,
        submittedOption,
        isCorrect,
        pointsEarned,
        prevScore,
        newScore: team.score,
        remainingSec: team.currentAnswer ? team.currentAnswer.remainingSec : null
      });
    }

    return {
      questionId: question.id,
      questionNumber: options.questionNumber,
      correctAnswerIndex,
      correctAnswerText,
      explanation: question.explanation || '',
      optionDistribution,
      unansweredCount,
      correctCount,
      wrongCount,
      totalTeams: teamManager.teams.size,
      results
    };
  }
}

export default AnswerEvaluator;
