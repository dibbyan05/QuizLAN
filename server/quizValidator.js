export function validateQuizData(quiz, { requireTitle = false } = {}) {
  if (!quiz || typeof quiz !== 'object' || Array.isArray(quiz)) {
    return 'Quiz data must be a JSON object.';
  }
  if (requireTitle && (typeof quiz.title !== 'string' || !quiz.title.trim())) {
    return 'Quiz title is required.';
  }
  if (quiz.title !== undefined && typeof quiz.title !== 'string') {
    return 'Quiz title must be text.';
  }
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    return 'Quiz must contain at least one question.';
  }

  const validNumber = (value, minimum, field) =>
    value === undefined || (Number.isFinite(value) && value >= minimum)
      ? null
      : `${field} must be a finite number of at least ${minimum}.`;

  for (const [index, question] of quiz.questions.entries()) {
    const label = `Question ${index + 1}`;
    if (!question || typeof question !== 'object' || Array.isArray(question)) {
      return `${label} must be an object.`;
    }
    if (typeof question.question !== 'string' || !question.question.trim()) {
      return `${label} must have question text.`;
    }
    if (!Array.isArray(question.options) || question.options.length < 2 ||
        question.options.some((option) => typeof option !== 'string' || !option.trim())) {
      return `${label} must have at least two non-empty text options.`;
    }
    if (!Number.isInteger(question.correctAnswer) || question.correctAnswer < 0 || question.correctAnswer >= question.options.length) {
      return `${label} must select a valid zero-based correctAnswer index.`;
    }
    for (const [value, minimum, field] of [
      [question.duration, 1, `${label} duration`],
      [question.marks, 0, `${label} marks`],
      [question.negativeMarking, 0, `${label} negative marking`]
    ]) {
      const error = validNumber(value, minimum, field);
      if (error) return error;
    }
  }

  for (const [value, minimum, field] of [
    [quiz.defaultDuration, 1, 'Default duration'],
    [quiz.defaultMarks, 0, 'Default marks'],
    [quiz.negativeMarking, 0, 'Negative marking']
  ]) {
    const error = validNumber(value, minimum, field);
    if (error) return error;
  }
  if (quiz.allowChangeAnswer !== undefined && typeof quiz.allowChangeAnswer !== 'boolean') {
    return 'allowChangeAnswer must be true or false.';
  }
  return null;
}
