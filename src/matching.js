'use strict';

/**
 * SkillSwap matching engine.
 *
 * Pure, dependency-free functions so the algorithm can be unit-tested
 * in isolation and reused by any transport layer (REST, CLI, worker).
 *
 * Scoring model (0–100, explainable):
 *   - They teach a skill I want to learn ....... up to 40 points
 *   - I teach a skill they want to learn ....... up to 40 points
 *   - Perfect two-way swap bonus ............... 10 points
 *   - Same location (easier in-person sessions)  5 points
 *   - Community rating (trust signal) .......... up to 5 points
 *
 * Every score ships with a `breakdown` and human-readable `reasons`
 * so the UI can explain *why* two people were matched, instead of
 * showing an opaque number.
 */

const SYNONYMS = {
  js: 'javascript',
  'java script': 'javascript',
  ts: 'typescript',
  py: 'python',
  'python programming': 'python',
  'ui/ux': 'ui ux design',
  'ui ux': 'ui ux design',
  ux: 'ui ux design',
  ui: 'ui ux design',
  'graphic designing': 'graphic design',
  graphics: 'graphic design',
  'photo editing': 'photography',
  ml: 'machine learning',
  'data science basics': 'data science',
  'public speaking skills': 'public speaking',
  'spoken english': 'english speaking',
  'english communication': 'english speaking',
  guitar: 'guitar',
  'web development': 'web development',
  'web dev': 'web development',
  frontend: 'web development',
  'front end': 'web development',
};

/** Normalise a free-text skill so "JS", "JavaScript " and "java script" match. */
function normalizeSkill(skill) {
  if (typeof skill !== 'string') return '';
  const cleaned = skill.trim().toLowerCase().replace(/\s+/g, ' ');
  return SYNONYMS[cleaned] || cleaned;
}

/** Accept skills as strings or { skill, level } objects; return normalised objects. */
function normalizeSkillList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Map();
  for (const item of list) {
    const raw = typeof item === 'string' ? item : item && item.skill;
    const skill = normalizeSkill(raw || '');
    if (!skill || seen.has(skill)) continue;
    const level = (item && typeof item === 'object' && item.level) || 'intermediate';
    seen.set(skill, { skill, level: String(level).toLowerCase() });
  }
  return [...seen.values()];
}

function intersection(a, b) {
  const setB = new Set(b.map((s) => s.skill));
  return a.filter((s) => setB.has(s.skill)).map((s) => s.skill);
}

function titleCase(skill) {
  return skill.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Score how good `other` is as a swap partner for `me`.
 * Both users: { teach: [...], learn: [...], location?, rating? }
 * Returns { score, breakdown, reasons, theyTeachMe, iTeachThem, isMutual }.
 */
function computeMatch(me, other) {
  const myTeach = normalizeSkillList(me.teach);
  const myLearn = normalizeSkillList(me.learn);
  const theirTeach = normalizeSkillList(other.teach);
  const theirLearn = normalizeSkillList(other.learn);

  const theyTeachMe = intersection(theirTeach, myLearn);
  const iTeachThem = intersection(myTeach, theirLearn);
  const isMutual = theyTeachMe.length > 0 && iTeachThem.length > 0;

  // Proportional credit: covering more of a person's wishlist scores
  // higher, capped so one direction can never dominate the total.
  const learnCoverage = myLearn.length ? theyTeachMe.length / myLearn.length : 0;
  const teachCoverage = theirLearn.length ? iTeachThem.length / theirLearn.length : 0;

  const breakdown = {
    theyTeachMe: Math.round(40 * Math.min(1, learnCoverage)),
    iTeachThem: Math.round(40 * Math.min(1, teachCoverage)),
    mutualBonus: isMutual ? 10 : 0,
    location: 0,
    rating: 0,
  };

  if (
    me.location && other.location &&
    String(me.location).trim().toLowerCase() === String(other.location).trim().toLowerCase()
  ) {
    breakdown.location = 5;
  }

  if (typeof other.rating === 'number' && other.rating > 0) {
    breakdown.rating = Math.round((Math.min(5, other.rating) / 5) * 5);
  }

  const score = Math.min(
    100,
    breakdown.theyTeachMe + breakdown.iTeachThem + breakdown.mutualBonus +
      breakdown.location + breakdown.rating
  );

  const reasons = [];
  if (isMutual) reasons.push('Perfect two-way swap — you can teach each other');
  for (const skill of theyTeachMe) reasons.push(`Can teach you ${titleCase(skill)}`);
  for (const skill of iTeachThem) reasons.push(`Wants to learn ${titleCase(skill)} from you`);
  if (breakdown.location) reasons.push(`Also based in ${other.location}`);
  if (typeof other.rating === 'number' && other.rating >= 4.5) {
    reasons.push(`Highly rated by the community (${other.rating.toFixed(1)}★)`);
  }
  if (reasons.length === 0) reasons.push('No direct skill overlap yet');

  return { score, breakdown, reasons, theyTeachMe, iTeachThem, isMutual };
}

/** Rank candidate users for `me`, best match first. Self is excluded. */
function rankMatches(me, candidates) {
  return candidates
    .filter((c) => c.id !== me.id)
    .map((candidate) => ({ user: candidate, match: computeMatch(me, candidate) }))
    .sort((a, b) =>
      b.match.score - a.match.score ||
      Number(b.match.isMutual) - Number(a.match.isMutual) ||
      (b.user.rating || 0) - (a.user.rating || 0)
    );
}

module.exports = { normalizeSkill, normalizeSkillList, computeMatch, rankMatches, SYNONYMS };
