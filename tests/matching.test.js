'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSkill, computeMatch, rankMatches } = require('../src/matching');

test('normalizeSkill handles case, spacing and synonyms', () => {
  assert.equal(normalizeSkill('  Python '), 'python');
  assert.equal(normalizeSkill('JS'), 'javascript');
  assert.equal(normalizeSkill('java   script'), 'javascript');
  assert.equal(normalizeSkill('UI/UX'), 'ui ux design');
  assert.equal(normalizeSkill(''), '');
  assert.equal(normalizeSkill(null), '');
});

test('perfect two-way swap scores highest and is explained', () => {
  const aarav = { id: 1, location: 'Mumbai', teach: ['Python'], learn: ['Graphic Design'] };
  const priya = { id: 2, location: 'Mumbai', rating: 5, teach: ['Graphic Design'], learn: ['Python'] };
  const match = computeMatch(aarav, priya);
  assert.equal(match.isMutual, true);
  assert.deepEqual(match.theyTeachMe, ['graphic design']);
  assert.deepEqual(match.iTeachThem, ['python']);
  assert.equal(match.score, 100); // 40 + 40 + 10 mutual + 5 location + 5 rating
  assert.ok(match.reasons.some((r) => r.includes('two-way swap')));
  assert.ok(match.reasons.some((r) => r.includes('Graphic Design')));
});

test('one-way match scores lower than a mutual match and gets no bonus', () => {
  const me = { id: 1, teach: ['Python'], learn: ['Graphic Design'] };
  const oneWay = { id: 2, teach: ['Graphic Design'], learn: ['Guitar'] };
  const match = computeMatch(me, oneWay);
  assert.equal(match.isMutual, false);
  assert.equal(match.breakdown.mutualBonus, 0);
  assert.equal(match.score, 40);
});

test('no overlap scores only trust/location signals and explains itself', () => {
  const me = { id: 1, location: 'Pune', teach: ['Python'], learn: ['Guitar'] };
  const stranger = { id: 2, location: 'Delhi', teach: ['Excel'], learn: ['Photography'] };
  const match = computeMatch(me, stranger);
  assert.equal(match.score, 0);
  assert.deepEqual(match.reasons, ['No direct skill overlap yet']);
});

test('synonyms match across profiles (JS vs JavaScript)', () => {
  const me = { id: 1, teach: ['JS'], learn: ['UI/UX'] };
  const other = { id: 2, teach: ['UI UX Design'], learn: ['JavaScript'] };
  const match = computeMatch(me, other);
  assert.equal(match.isMutual, true);
});

test('partial wishlist coverage scores proportionally', () => {
  const me = { id: 1, teach: [], learn: ['Python', 'Guitar', 'Excel', 'Photography'] };
  const other = { id: 2, teach: ['Python'], learn: [] };
  const match = computeMatch(me, other);
  assert.equal(match.breakdown.theyTeachMe, 10); // 1 of 4 skills -> 40 * 0.25
});

test('rankMatches sorts best first and excludes self', () => {
  const me = { id: 1, teach: ['Python'], learn: ['Graphic Design'] };
  const candidates = [
    me,
    { id: 2, teach: ['Excel'], learn: ['Guitar'] },
    { id: 3, teach: ['Graphic Design'], learn: ['Python'] },
    { id: 4, teach: ['Graphic Design'], learn: ['Guitar'] },
  ];
  const ranked = rankMatches(me, candidates);
  assert.deepEqual(ranked.map((r) => r.user.id), [3, 4, 2]);
});
