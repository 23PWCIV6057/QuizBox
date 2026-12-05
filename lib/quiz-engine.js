'use strict';

const crypto = require('crypto');
const {
  generateId,
  generateJoinCode,
  generateToken,
  sanitizeText,
  normalizeRollNo,
  escapeCsvCell
} = require('./security');

const TIMER_GRACE_MS = 1500; // 1.5s grace for LAN/mobile latency

function cryptoShuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function validateQuizPayload(body) {
  const title = sanitizeText(body.title, 120);
  const className = sanitizeText(body.className, 80);
  const scheduledAt = sanitizeText(body.scheduledAt, 40);

  if (!title) return { error: 'Quiz title is required.' };
  if (!className) return { error: 'Class / section name is required.' };
  if (!Array.isArray(body.questions) || body.questions.length === 0) {
    return { error: 'Add at least one question.' };
  }
  if (body.questions.length > 100) {
    return { error: 'Maximum 100 questions per quiz.' };
  }

  const questions = [];
  for (let i = 0; i < body.questions.length; i++) {
    const raw = body.questions[i] || {};
    const type = raw.type === 'short' ? 'short' : 'mcq';
    const prompt = sanitizeText(raw.prompt, 600);
    const timeLimitSec = Math.max(5, Math.min(600, Math.round(Number(raw.timeLimitSec) || 30)));

    if (!prompt) {
      return { error: `Question ${i + 1} text is required.` };
    }

    if (type === 'mcq') {
      const options = Array.isArray(raw.options)
        ? raw.options.map((o) => sanitizeText(o, 240)).filter(Boolean)
        : [];
      if (options.length < 2 || options.length > 6) {
        return { error: `Question ${i + 1} (MCQ) needs 2 to 6 non-empty options.` };
      }
      const correctIndex = Number(raw.correctIndex);
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
        return { error: `Question ${i + 1} (MCQ) needs a valid correct option.` };
      }
      questions.push({
        id: sanitizeText(raw.id, 32) || generateId('q_'),
        type: 'mcq',
        prompt,
        timeLimitSec,
        options,
        correctIndex
      });
    } else {
      const acceptedKeywords = Array.isArray(raw.acceptedKeywords)
        ? raw.acceptedKeywords.map((k) => sanitizeText(k, 120)).filter(Boolean)
        : typeof raw.acceptedKeywords === 'string'
        ? raw.acceptedKeywords
            .split(',')
            .map((k) => sanitizeText(k, 120))
            .filter(Boolean)
        : [];
      questions.push({
        id: sanitizeText(raw.id, 32) || generateId('q_'),
        type: 'short',
        prompt,
        timeLimitSec,
        acceptedKeywords
      });
    }
  }

  return {
    quiz: {
      title,
      className,
      scheduledAt,
      questions
    }
  };
}

function createQuiz(state, payload) {
  const validated = validateQuizPayload(payload);
  if (validated.error) return validated;

  const now = new Date().toISOString();
  const quiz = {
    id: generateId('quiz_'),
    ...validated.quiz,
    createdAt: now,
    updatedAt: now
  };
  state.quizzes.unshift(quiz);
  return { quiz };
}

function updateQuiz(state, quizId, payload) {
  const idx = state.quizzes.findIndex((q) => q.id === quizId);
  if (idx === -1) return { error: 'Quiz not found.', status: 404 };
  const validated = validateQuizPayload(payload);
  if (validated.error) return validated;

  const existing = state.quizzes[idx];
  const updated = {
    ...existing,
    ...validated.quiz,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString()
  };
  state.quizzes[idx] = updated;
  return { quiz: updated };
}

function hostQuizSession(state, quizId) {
  const quiz = state.quizzes.find((q) => q.id === quizId);
  if (!quiz) return { error: 'Quiz not found.', status: 404 };

  // End any previous active/lobby sessions cleanly so there is one unambiguous live room
  const endedSessionIds = [];
  for (const s of Object.values(state.sessions)) {
    if (s.status === 'lobby' || s.status === 'active') {
      s.status = 'finished';
      s.finishedAt = s.finishedAt || Date.now();
      endedSessionIds.push(s.id);
    }
  }

  let joinCode = generateJoinCode();
  const existingCodes = new Set(Object.values(state.sessions).map((s) => s.joinCode));
  while (existingCodes.has(joinCode)) {
    joinCode = generateJoinCode();
  }

  const session = {
    id: generateId('sess_'),
    joinCode,
    quizId: quiz.id,
    teacherName: state.teacherName || '',
    quizSnapshot: JSON.parse(JSON.stringify(quiz)),
    status: 'lobby', // 'lobby' | 'active' | 'finished'
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    students: {} // rollNo -> student record
  };

  state.sessions[session.id] = session;
  return { session, endedSessionIds };
}

function findSessionByCode(state, code) {
  const clean = sanitizeText(code, 16).toUpperCase();
  if (!clean) return null;
  const matches = Object.values(state.sessions).filter((s) => s.joinCode === clean);
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.createdAt - a.createdAt);
  return matches[0];
}

function findActiveSession(state) {
  const list = Object.values(state.sessions).filter(
    (s) => s.status === 'lobby' || s.status === 'active'
  );
  if (list.length === 0) return null;
  list.sort((a, b) => b.createdAt - a.createdAt);
  return list[0];
}

function joinSession(session, fullNameRaw, rollNoRaw, existingToken) {
  const fullName = sanitizeText(fullNameRaw, 80);
  const rollNo = normalizeRollNo(rollNoRaw);

  if (!fullName || fullName.length < 2) {
    return { error: 'Please enter your full name.' };
  }
  if (!rollNo || rollNo.length < 2) {
    return { error: 'Please enter your Roll No / Reg No.' };
  }

  const existing = session.students[rollNo];
  if (existing) {
    // Allow seamless reconnect ONLY if the student holds the matching secret token
    if (existingToken && existing.token === existingToken) {
      return { student: existing, reconnected: true };
    }
    return {
      error: 'This Roll No / Reg No has already joined. Ask your teacher if you need to rejoin.'
    };
  }

  if (session.status === 'finished') {
    return { error: 'This quiz has already ended.' };
  }

  const questions = session.quizSnapshot.questions;
  const questionOrder = cryptoShuffle(questions.map((q) => q.id));
  const optionOrders = {};
  for (const q of questions) {
    if (q.type === 'mcq') {
      optionOrders[q.id] = cryptoShuffle(q.options.map((_, idx) => idx));
    }
  }

  const now = Date.now();
  const student = {
    rollNo,
    fullName,
    token: generateToken(24),
    joinedAt: now,
    questionOrder,
    optionOrders,
    currentIndex: 0,
    questionStartedAt: session.status === 'active' ? now : null,
    finishedAt: null,
    answers: {}, // questionId -> { rawAnswer, displayOptionIndex, originalOptionIndex, isCorrect, autoGraded, timedOut, submittedAt }
    tabSwitches: 0
  };

  session.students[rollNo] = student;
  return { student, reconnected: false };
}

function startSession(session) {
  if (session.status !== 'lobby') {
    return { error: 'Quiz can only be started from the waiting room.' };
  }
  const now = Date.now();
  session.status = 'active';
  session.startedAt = now;
  for (const student of Object.values(session.students)) {
    if (!student.finishedAt && student.questionStartedAt === null) {
      student.questionStartedAt = now;
    }
  }
  return { session };
}

function getQuestionMap(session) {
  const map = new Map();
  for (const q of session.quizSnapshot.questions) {
    map.set(q.id, q);
  }
  return map;
}

// Server-authoritative timer advancement: if a student's current question timed out,
// record a timeout and advance cleanly until they reach a live question or finish.
function advanceExpiredQuestions(session, student, now = Date.now()) {
  if (session.status !== 'active' || student.finishedAt) return false;

  const qMap = getQuestionMap(session);
  let changed = false;

  while (student.currentIndex < student.questionOrder.length) {
    const qId = student.questionOrder[student.currentIndex];
    const q = qMap.get(qId);
    if (!q) {
      student.currentIndex += 1;
      changed = true;
      continue;
    }
    if (student.questionStartedAt === null) {
      student.questionStartedAt = now;
      changed = true;
      break;
    }
    const deadline = student.questionStartedAt + q.timeLimitSec * 1000 + TIMER_GRACE_MS;
    if (now > deadline) {
      if (!student.answers[qId]) {
        student.answers[qId] = {
          rawAnswer: null,
          isCorrect: false,
          autoGraded: true,
          timedOut: true,
          submittedAt: deadline
        };
      }
      student.currentIndex += 1;
      student.questionStartedAt = deadline;
      changed = true;
    } else {
      break;
    }
  }

  if (student.currentIndex >= student.questionOrder.length && !student.finishedAt) {
    student.finishedAt = now;
    changed = true;
  }

  checkAutoFinishSession(session, now);
  return changed;
}

function checkAutoFinishSession(session, now = Date.now()) {
  if (session.status !== 'active') return false;
  const students = Object.values(session.students);
  if (students.length === 0) return false;
  const allDone = students.every((s) => Boolean(s.finishedAt));
  if (allDone) {
    session.status = 'finished';
    session.finishedAt = now;
    return true;
  }
  return false;
}

function gradeShortAnswer(question, text) {
  const clean = sanitizeText(text, 500).toLowerCase();
  if (!clean) return { isCorrect: false, autoGraded: true };
  const keywords = question.acceptedKeywords || [];
  if (keywords.length === 0) {
    // Needs teacher review; defaults to false until reviewed
    return { isCorrect: false, autoGraded: false };
  }
  const matched = keywords.some((kw) => clean.includes(kw.toLowerCase()));
  return { isCorrect: matched, autoGraded: true };
}

function submitStudentAnswer(session, student, questionId, payload, now = Date.now()) {
  if (session.status !== 'active') {
    return { error: 'Quiz is not currently accepting answers.' };
  }

  advanceExpiredQuestions(session, student, now);
  if (student.finishedAt) {
    return { alreadyFinished: true };
  }

  const currentQId = student.questionOrder[student.currentIndex];
  if (questionId !== currentQId) {
    return { error: 'Question already submitted or expired.', stale: true };
  }

  const qMap = getQuestionMap(session);
  const question = qMap.get(currentQId);
  if (!question) {
    return { error: 'Question not found.' };
  }

  if (question.type === 'mcq') {
    const displayIdx = Number(payload.optionIndex);
    const optOrder = student.optionOrders[currentQId] || question.options.map((_, i) => i);
    if (!Number.isInteger(displayIdx) || displayIdx < 0 || displayIdx >= optOrder.length) {
      return { error: 'Invalid option selected.' };
    }
    const originalIdx = optOrder[displayIdx];
    const isCorrect = originalIdx === question.correctIndex;
    student.answers[currentQId] = {
      rawAnswer: question.options[originalIdx],
      displayOptionIndex: displayIdx,
      originalOptionIndex: originalIdx,
      isCorrect,
      autoGraded: true,
      timedOut: false,
      submittedAt: now
    };
  } else {
    const text = sanitizeText(payload.text, 500);
    const graded = gradeShortAnswer(question, text);
    student.answers[currentQId] = {
      rawAnswer: text,
      isCorrect: graded.isCorrect,
      autoGraded: graded.autoGraded,
      timedOut: false,
      submittedAt: now
    };
  }

  student.currentIndex += 1;
  if (student.currentIndex >= student.questionOrder.length) {
    student.finishedAt = now;
  } else {
    student.questionStartedAt = now;
  }

  checkAutoFinishSession(session, now);
  return { ok: true };
}

function computeStudentScore(session, student) {
  const total = session.quizSnapshot.questions.length;
  let score = 0;
  let needsReview = 0;
  for (const q of session.quizSnapshot.questions) {
    const ans = student.answers[q.id];
    if (ans && ans.isCorrect) score += 1;
    if (q.type === 'short' && ans && !ans.autoGraded && !ans.timedOut && ans.rawAnswer) {
      needsReview += 1;
    }
  }
  return {
    score,
    total,
    percentage: total > 0 ? Math.round((score / total) * 100) : 0,
    needsReview
  };
}

// Top 5 Leaderboard — strictly accuracy-based (no speed bonus!), never exposes answers
function computeLeaderboard(session, limit = 5) {
  const rows = Object.values(session.students).map((student) => {
    const stats = computeStudentScore(session, student);
    return {
      fullName: student.fullName,
      rollNo: student.rollNo,
      score: stats.score,
      total: stats.total,
      percentage: stats.percentage
    };
  });

  rows.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.rollNo.localeCompare(b.rollNo);
  });

  let currentRank = 1;
  const ranked = rows.map((row, idx) => {
    if (idx > 0 && row.score < rows[idx - 1].score) {
      currentRank = idx + 1;
    }
    return { rank: currentRank, ...row };
  });

  return ranked.slice(0, limit);
}

// STRICT ISOLATION: Only returns this student's own state and at most ONE active question (no answer key!)
function getStudentView(session, student, now = Date.now(), metaOut = null) {
  const changed = advanceExpiredQuestions(session, student, now);
  if (metaOut) metaOut.changed = changed;

  const totalQuestions = session.quizSnapshot.questions.length;
  const base = {
    sessionId: session.id,
    joinCode: session.joinCode,
    quizTitle: session.quizSnapshot.title,
    className: session.quizSnapshot.className,
    teacherName: session.teacherName || '',
    status: session.status,
    student: {
      fullName: student.fullName,
      rollNo: student.rollNo,
      currentIndex: student.currentIndex,
      totalQuestions,
      finished: Boolean(student.finishedAt)
    }
  };

  if (session.status === 'lobby') {
    return {
      ...base,
      state: 'waiting',
      joinedCount: Object.keys(session.students).length
    };
  }

  if (session.status === 'active' && !student.finishedAt) {
    const qMap = getQuestionMap(session);
    const qId = student.questionOrder[student.currentIndex];
    const q = qMap.get(qId);
    const elapsedMs = student.questionStartedAt ? Math.max(0, now - student.questionStartedAt) : 0;
    const remainingMs = Math.max(0, q.timeLimitSec * 1000 - elapsedMs);

    const questionPayload = {
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      timeLimitSec: q.timeLimitSec,
      remainingMs
    };

    if (q.type === 'mcq') {
      const order = student.optionOrders[q.id] || q.options.map((_, i) => i);
      // Only send shuffled option texts; NEVER send correctIndex or original indices!
      questionPayload.options = order.map((origIdx) => q.options[origIdx]);
    }

    return {
      ...base,
      state: 'question',
      questionNumber: student.currentIndex + 1,
      question: questionPayload
    };
  }

  // Student finished OR teacher ended quiz
  const myScore = computeStudentScore(session, student);
  const leaderboardReady = session.status === 'finished';

  return {
    ...base,
    state: leaderboardReady ? 'results' : 'submitted',
    myScore: leaderboardReady ? myScore : null,
    leaderboard: leaderboardReady ? computeLeaderboard(session, 5) : null
  };
}

function getAdminSessionView(session, now = Date.now(), metaOut = null) {
  const dirtyStudents = [];
  const prevStatus = session.status;
  for (const s of Object.values(session.students)) {
    if (advanceExpiredQuestions(session, s, now)) {
      dirtyStudents.push(s.rollNo);
    }
  }
  if (metaOut) {
    metaOut.dirtyStudents = dirtyStudents;
    metaOut.statusChanged = session.status !== prevStatus;
  }

  const questions = session.quizSnapshot.questions;
  const students = Object.values(session.students)
    .map((s) => {
      const stats = computeStudentScore(session, s);
      const shortAnswers = questions
        .filter((q) => q.type === 'short')
        .map((q) => {
          const ans = s.answers[q.id] || null;
          return {
            questionId: q.id,
            prompt: q.prompt,
            rawAnswer: ans ? ans.rawAnswer : null,
            isCorrect: ans ? Boolean(ans.isCorrect) : false,
            autoGraded: ans ? Boolean(ans.autoGraded) : true,
            timedOut: ans ? Boolean(ans.timedOut) : false
          };
        });
      return {
        rollNo: s.rollNo,
        fullName: s.fullName,
        joinedAt: s.joinedAt,
        currentIndex: s.currentIndex,
        totalQuestions: questions.length,
        finished: Boolean(s.finishedAt),
        tabSwitches: s.tabSwitches || 0,
        score: stats.score,
        percentage: stats.percentage,
        needsReview: stats.needsReview,
        shortAnswers
      };
    })
    .sort((a, b) => b.score - a.score || a.rollNo.localeCompare(b.rollNo));

  return {
    id: session.id,
    joinCode: session.joinCode,
    quizId: session.quizId,
    quizTitle: session.quizSnapshot.title,
    className: session.quizSnapshot.className,
    scheduledAt: session.quizSnapshot.scheduledAt,
    status: session.status,
    createdAt: session.createdAt,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt,
    totalQuestions: questions.length,
    studentCount: students.length,
    finishedCount: students.filter((s) => s.finished).length,
    students,
    leaderboard: computeLeaderboard(session, 5)
  };
}

function exportSessionCsv(session) {
  const questions = session.quizSnapshot.questions;
  const rows = Object.values(session.students)
    .map((s) => ({
      student: s,
      stats: computeStudentScore(session, s)
    }))
    .sort((a, b) => b.stats.score - a.stats.score || a.student.rollNo.localeCompare(b.student.rollNo));

  const headers = [
    'Rank',
    'Roll No',
    'Full Name',
    'Score',
    'Total Questions',
    'Percentage (%)',
    'Status',
    'Tab Switches',
    ...questions.map((q, idx) => `Q${idx + 1} (${q.type.toUpperCase()})`),
    ...questions.map((_, idx) => `Q${idx + 1} Correct`)
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  let rank = 1;
  rows.forEach((entry, idx) => {
    if (idx > 0 && entry.stats.score < rows[idx - 1].stats.score) {
      rank = idx + 1;
    }
    const s = entry.student;
    const answersCols = questions.map((q) => {
      const a = s.answers[q.id];
      if (!a) return '(No answer)';
      if (a.timedOut) return '(Timed out)';
      return a.rawAnswer || '(Blank)';
    });
    const correctCols = questions.map((q) => {
      const a = s.answers[q.id];
      return a && a.isCorrect ? 'YES' : 'NO';
    });

    const row = [
      rank,
      s.rollNo,
      s.fullName,
      entry.stats.score,
      entry.stats.total,
      entry.stats.percentage,
      s.finishedAt ? 'Finished' : 'Incomplete',
      s.tabSwitches || 0,
      ...answersCols,
      ...correctCols
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  });

  // UTF-8 BOM ensures Microsoft Excel opens names/text cleanly without garbling
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

module.exports = {
  createQuiz,
  updateQuiz,
  hostQuizSession,
  findSessionByCode,
  findActiveSession,
  joinSession,
  startSession,
  advanceExpiredQuestions,
  submitStudentAnswer,
  computeLeaderboard,
  getStudentView,
  getAdminSessionView,
  exportSessionCsv
};
