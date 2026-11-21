import crypto from 'node:crypto';

class TeamManager {
  constructor() {
    this.teams = new Map(); // key: teamId (e.g., 'T01'), value: TeamObject
    this.removedTeams = new Map();
    this.tokenToTeamId = new Map(); // key: sessionToken, value: teamId
    this.socketToTeamId = new Map(); // key: socketId, value: teamId
    this.nextTeamIndex = 1;
    this.registrationLocked = false;
  }

  // Format team id: T01, T02, ...
  generateTeamId() {
    const id = `T${String(this.nextTeamIndex).padStart(2, '0')}`;
    this.nextTeamIndex++;
    return id;
  }

  registerTeam(teamName, socketId) {
    if (this.registrationLocked) {
      return { success: false, error: 'Registration is currently locked by the host.' };
    }

    if (typeof teamName !== 'string') {
      return { success: false, error: 'Team name must be text.' };
    }

    const trimmedName = teamName.trim();
    if (!trimmedName) {
      return { success: false, error: 'Team name cannot be empty.' };
    }

    if (trimmedName.length > 30) {
      return { success: false, error: 'Team name cannot exceed 30 characters.' };
    }

    // Check for duplicate name (case-insensitive)
    for (const team of this.teams.values()) {
      if (team.name.toLowerCase() === trimmedName.toLowerCase()) {
        return { success: false, error: `Team name "${trimmedName}" is already taken.` };
      }
    }

    const teamId = this.generateTeamId();
    const sessionToken = crypto.randomUUID();

    const team = {
      id: teamId,
      name: trimmedName,
      sessionToken,
      socketId,
      connected: true,
      score: 0,
      totalCorrect: 0,
      totalWrong: 0,
      eligible: true,
      ineligibleReason: null,
      currentAnswer: null, // { optionIndex, timestamp, answeredAtRemainingSec }
      joinedAt: Date.now()
    };

    this.teams.set(teamId, team);
    this.tokenToTeamId.set(sessionToken, teamId);
    this.socketToTeamId.set(socketId, teamId);

    return {
      success: true,
      team: {
        id: team.id,
        name: team.name,
        sessionToken: team.sessionToken,
        eligible: team.eligible !== false,
        ineligibleReason: team.ineligibleReason || null
      }
    };
  }

  reconnectTeam(sessionToken, newSocketId) {
    if (!sessionToken || !this.tokenToTeamId.has(sessionToken)) {
      return { success: false, error: 'Invalid or expired session token.' };
    }

    const teamId = this.tokenToTeamId.get(sessionToken);
    const team = this.teams.get(teamId);

    if (!team) {
      return { success: false, error: 'Team not found.' };
    }

    // Clean up old socket mapping if any
    if (team.socketId && this.socketToTeamId.get(team.socketId) === teamId) {
      this.socketToTeamId.delete(team.socketId);
    }

    team.socketId = newSocketId;
    team.connected = true;
    this.socketToTeamId.set(newSocketId, teamId);

    return {
      success: true,
      team: {
        id: team.id,
        name: team.name,
        score: team.score,
        sessionToken: team.sessionToken,
        currentAnswer: team.currentAnswer,
        eligible: team.eligible !== false,
        ineligibleReason: team.ineligibleReason || null
      }
    };
  }

  handleDisconnect(socketId) {
    const teamId = this.socketToTeamId.get(socketId);
    if (!teamId) return null;

    const team = this.teams.get(teamId);
    if (team) {
      team.connected = false;
      this.socketToTeamId.delete(socketId);
      return team;
    }
    return null;
  }

  getTeamBySocketId(socketId) {
    const teamId = this.socketToTeamId.get(socketId);
    if (!teamId) return null;
    return this.teams.get(teamId) || null;
  }

  getTeamById(teamId) {
    return this.teams.get(teamId) || null;
  }

  markTeamIneligible(teamId, reason) {
    const team = this.teams.get(teamId);
    if (!team || team.eligible === false) return null;
    team.eligible = false;
    team.ineligibleReason = reason || 'integrity_violation';
    team.currentAnswer = null;
    return team;
  }

  removeTeam(teamId) {
    const team = this.teams.get(teamId);
    if (!team) return false;

    this.removedTeams.set(teamId, {
      id: team.id,
      name: team.name,
      connected: false,
      removed: true,
      score: team.score,
      totalCorrect: team.totalCorrect,
      totalWrong: team.totalWrong,
      joinedAt: team.joinedAt
    });
    if (team.sessionToken) this.tokenToTeamId.delete(team.sessionToken);
    if (team.socketId) this.socketToTeamId.delete(team.socketId);
    this.teams.delete(teamId);
    return true;
  }

  recordAnswer(teamId, optionIndex, remainingSec) {
    const team = this.teams.get(teamId);
    if (!team) return { success: false, error: 'Team not found' };

    const submissionHistory = team.currentAnswer?.submissionHistory || [];
    const submittedAt = Date.now();
    submissionHistory.push({
      optionIndex: Number(optionIndex),
      timestamp: submittedAt,
      remainingSec
    });
    team.currentAnswer = {
      optionIndex: Number(optionIndex),
      timestamp: submittedAt,
      remainingSec,
      submissionHistory
    };

    return { success: true, answer: team.currentAnswer };
  }

  clearCurrentAnswers() {
    for (const team of this.teams.values()) {
      team.currentAnswer = null;
    }
  }

  resetAllScores() {
    this.removedTeams.clear();
    for (const team of this.teams.values()) {
      team.score = 0;
      team.totalCorrect = 0;
      team.totalWrong = 0;
      team.eligible = true;
      team.ineligibleReason = null;
      team.currentAnswer = null;
    }
  }

  resetAll() {
    this.teams.clear();
    this.removedTeams.clear();
    this.tokenToTeamId.clear();
    this.socketToTeamId.clear();
    this.nextTeamIndex = 1;
    this.registrationLocked = false;
  }

  getAllTeamsSummary() {
    const list = [];
    for (const team of this.teams.values()) {
      list.push({
        id: team.id,
        name: team.name,
        connected: team.connected,
        score: team.score,
        totalCorrect: team.totalCorrect,
        totalWrong: team.totalWrong,
        eligible: team.eligible !== false,
        ineligibleReason: team.ineligibleReason || null,
        hasAnswered: team.currentAnswer !== null,
        answeredOption: team.currentAnswer ? team.currentAnswer.optionIndex : null
      });
    }

    // Sort by score descending, then by name
    list.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

    // Assign rank
    let rank = 1;
    for (let i = 0; i < list.length; i++) {
      if (i > 0 && list[i].score < list[i - 1].score) {
        rank = i + 1;
      }
      list[i].rank = rank;
    }

    return list;
  }

  getRemovedTeamsSummary() {
    return [...this.removedTeams.values()].map((team) => ({ ...team }));
  }

  getAnsweredCount() {
    let count = 0;
    for (const team of this.teams.values()) {
      if (team.currentAnswer !== null) count++;
    }
    return count;
  }

  getTotalConnectedCount() {
    let count = 0;
    for (const team of this.teams.values()) {
      if (team.connected) count++;
    }
    return count;
  }
}

export default TeamManager;
