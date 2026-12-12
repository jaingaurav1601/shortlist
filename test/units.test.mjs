import test from 'node:test';
import assert from 'node:assert/strict';

import { stripHtml, keywords, containsPhrase, hashId, normKey } from '../lib/text.mjs';
import { heuristicScreen, heuristicEligibility, templateNote } from '../lib/heuristic.mjs';
import { dedupe } from '../lib/filter.mjs';

test('stripHtml turns a job description into readable text', () => {
  const html = '<p>We need a <b>Python</b> engineer.</p><ul><li>Remote</li><li>Visa: no</li></ul>';
  const out = stripHtml(html);
  assert.match(out, /Python engineer/);
  assert.match(out, /Visa: no/);
  assert.ok(!out.includes('<'));
});

test('stripHtml decodes the entities that show up in job feeds', () => {
  assert.equal(stripHtml('R&amp;D &lt;team&gt;'), 'R&D <team>');
});

test('keywords drops filler and keeps the words that matter', () => {
  const k = keywords('Experience with Python and PyTorch on production ML systems, 3 years of experience');
  assert.ok(k.includes('python'));
  assert.ok(k.includes('pytorch'));
  assert.ok(!k.includes('experience'));
});

test('containsPhrase accepts a real quote and rejects an invented one', () => {
  const cv = 'Credit risk associate at Goldman Sachs. Owned tail-risk models on a $100B portfolio.';
  assert.ok(containsPhrase(cv, 'tail-risk models'));
  assert.ok(!containsPhrase(cv, 'led a team of 20 engineers'));
});

test('hashId is stable and differs across inputs', () => {
  assert.equal(hashId('remotive:123'), hashId('remotive:123'));
  assert.notEqual(hashId('remotive:123'), hashId('remotive:124'));
});

test('normKey flattens punctuation and case', () => {
  assert.equal(normKey('Senior  ML-Engineer (Remote)'), 'senior ml engineer remote');
});

test('eligibility rejects a posting outside the places asked for', () => {
  const job = { title: 'ML Engineer', location: 'Berlin, Germany', description: 'Python', tags: [] };
  const res = heuristicEligibility(job, { locations: ['bengaluru', 'india'] }, 'python');
  assert.equal(res.pass, false);
  assert.match(res.reason, /location/);
});

test('eligibility rejects a staff role for someone with 3 years', () => {
  const job = { title: 'Staff ML Engineer', location: 'Remote India', description: 'Python', tags: [] };
  const res = heuristicEligibility(job, { locations: ['remote'], yearsExperience: 3 }, 'python');
  assert.equal(res.pass, false);
});

test('eligibility lets a plain matching role through', () => {
  const job = { title: 'ML Engineer', location: 'Bengaluru, India', description: 'Python, PyTorch', tags: [] };
  const res = heuristicEligibility(job, { locations: ['bengaluru'], yearsExperience: 3 }, 'python pytorch');
  assert.equal(res.pass, true);
});

test('fallback screen never returns a verdict outside the three allowed values', () => {
  const jobs = [{ id: 'a', title: 'ML Engineer', location: 'Bengaluru', description: 'Python', tags: [], company: 'X', url: 'u' }];
  const out = heuristicScreen(jobs, 'python pytorch', { locations: ['bengaluru'] });
  assert.equal(out.length, 1);
  assert.ok(['apply', 'skip', 'ask'].includes(out[0].verdict));
});

test('template note is built only from the profile', () => {
  const job = { title: 'ML Engineer', company: 'Acme' };
  const note = templateNote(job, 'I built extraction pipelines in Python for accounting data.');
  assert.match(note.note, /Acme/);
  assert.equal(note.drafted_by, 'template');
});

test('dedupe drops the same role posted twice under one company', () => {
  const jobs = [
    { id: '1', company: 'Acme', title: 'ML Engineer', url: 'a' },
    { id: '2', company: 'ACME', title: 'ML  Engineer', url: 'b' },
    { id: '3', company: 'Other', title: 'ML Engineer', url: 'c' },
  ];
  const out = dedupe(jobs);
  assert.equal(out.length, 2);
});

test('location guard blocks a posting limited to a place outside the list', async () => {
  const { locationBlock } = await import('../lib/agent.mjs');
  const prefs = { locations: ['bengaluru', 'india', 'remote'] };
  assert.match(locationBlock({ location: 'Remote (Poland)' }, prefs) || '', /Poland/);
  assert.match(locationBlock({ location: 'Remote (Boston HQ)' }, prefs) || '', /Boston/);
  assert.equal(locationBlock({ location: 'Remote (Worldwide)' }, prefs), null);
  assert.equal(locationBlock({ location: 'Bengaluru, India' }, prefs), null);
  assert.equal(locationBlock({ location: 'Remote' }, prefs), null);
});
