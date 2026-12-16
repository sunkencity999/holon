// Tests for src/router.js classify() tier routing.
// Regression guard: current-events / "as of today" / "update me on" queries
// must route to a TOOL-CAPABLE tier (standard), not the toolless fast tier —
// otherwise the small model fabricates an "I lack real-time access" refusal
// instead of calling web_search. Isolate state via a temp HOME.

const path = require('path');
const realOs = jest.requireActual('os');
const fs = require('fs');

const mockHome = path.join(realOs.tmpdir(), `pre-test-router-classify-${process.pid}`);
fs.mkdirSync(path.join(mockHome, '.pre'), { recursive: true });

jest.mock('os', () => {
  const actual = jest.requireActual('os');
  return { ...actual, homedir: () => mockHome };
});
jest.mock('../src/calibration', () => ({
  loadProfile: () => ({ categories: {} }),
  confidence: () => null,
  categorize: () => [],
  CATEGORIES: {},
  recordToolOutcome: () => {},
}));

const router = require('../src/router');

afterAll(() => {
  try { fs.rmSync(mockHome, { recursive: true, force: true }); } catch {}
});

beforeEach(() => {
  router.resetConfig(); // defaults: enabled, fast_model set, frontier off
});

describe('router.classify — current-events queries need tools (standard tier)', () => {
  const currentEvents = [
    'Update me on the Iran war situation as of today please.',
    'What is the latest on the Iran conflict?',
    'Catch me up on the news',
    'current situation in Gaza',
    "what's the latest with the election",
    'as of today, who is winning?',
    'recent developments in the ceasefire talks',
  ];

  for (const msg of currentEvents) {
    test(`routes to standard: "${msg}"`, () => {
      const r = router.classify(msg, { hasHistory: false });
      expect(r.tier).toBe('standard');
    });
  }
});

describe('router.classify — machine-awareness (Mechanic/Drift) needs tools', () => {
  const machineAware = [
    'is 95% CPU normal right now?',
    'is my memory usage normal?',
    'what changed on this box since last week',
    'what drifted on the server since Tuesday',
    'why is my machine so slow today',
    'should I be worried about this VRAM usage?',
    "what's my baseline for disk usage",
  ];

  for (const msg of machineAware) {
    test(`routes to standard: "${msg}"`, () => {
      const r = router.classify(msg, { hasHistory: false });
      expect(r.tier).toBe('standard');
    });
  }

  // Guard against over-firing: these superficially resemble the patterns but
  // are NOT machine-awareness queries and should stay fast.
  const notMachine = ['is this a good idea', 'define normal distribution'];
  for (const msg of notMachine) {
    test(`does NOT over-match: "${msg}" stays fast`, () => {
      const r = router.classify(msg, { hasHistory: false });
      expect(r.tier).toBe('fast');
    });
  }
});

describe('router.classify — simple queries still go fast (no regression)', () => {
  const simple = [
    'what is 2 + 2',
    'hello',
    'thanks',
    'what is the capital of France',
    'define entropy',
  ];

  for (const msg of simple) {
    test(`routes to fast: "${msg}"`, () => {
      const r = router.classify(msg, { hasHistory: false });
      expect(r.tier).toBe('fast');
    });
  }
});
