// web_search must degrade gracefully: when a Brave API key is configured but
// Brave fails (bad/expired key, rate limit, HTTP 422, network error), the tool
// falls back to DuckDuckGo instead of dead-ending on the provider error.

const fs = require('fs');
const { EventEmitter } = require('events');

const CONN_FILE = '/tmp/pre-web-search-fallback-conn.json';
fs.writeFileSync(CONN_FILE, JSON.stringify({ brave_search_key: 'test-brave-key' }));

jest.mock('../src/constants', () => ({
  CONNECTIONS_FILE: '/tmp/pre-web-search-fallback-conn.json',
  ARTIFACTS_DIR: '/tmp/pre-web-search-fallback-artifacts',
}));

jest.mock('https');
const https = require('https');

const { webSearch } = require('../src/tools/web');

const DDG_HTML = `<html><body>
  <a class="result__a" href="https://example.com/found">DuckDuckGo Found It</a>
  <a class="result__snippet">A snippet from the fallback provider.</a>
</body></html>`;

const BRAVE_JSON = JSON.stringify({
  web: { results: [{ title: 'Brave Result', url: 'https://example.com/brave', description: 'from brave' }] },
});

let route; // (url) => { statusCode, body } | { error: Error }

function fakeRes(statusCode, body) {
  const res = new EventEmitter();
  res.statusCode = statusCode;
  res.headers = {};
  res.resume = () => {};
  process.nextTick(() => { res.emit('data', Buffer.from(body)); res.emit('end'); });
  return res;
}

beforeAll(() => {
  https.get.mockImplementation((url, _opts, cb) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    const r = route(url);
    if (r.error) process.nextTick(() => req.emit('error', r.error));
    else process.nextTick(() => cb(fakeRes(r.statusCode, r.body)));
    return req;
  });
});

const isBrave = (url) => url.includes('api.search.brave.com');
const isDDG = (url) => url.includes('duckduckgo.com');

describe('web_search Brave → DuckDuckGo fallback', () => {
  test('Brave HTTP 422 falls back to DuckDuckGo results', async () => {
    route = (url) => {
      if (isBrave(url)) return { statusCode: 422, body: 'Unprocessable' };
      if (isDDG(url)) return { statusCode: 200, body: DDG_HTML };
      return { statusCode: 404, body: '' };
    };
    const out = await webSearch({ query: 'anything' });
    expect(out).toContain('DuckDuckGo Found It');
    expect(out).not.toMatch(/HTTP 422/);
  });

  test('Brave network error falls back to DuckDuckGo', async () => {
    route = (url) => {
      if (isBrave(url)) return { error: new Error('ECONNRESET') };
      if (isDDG(url)) return { statusCode: 200, body: DDG_HTML };
      return { statusCode: 404, body: '' };
    };
    const out = await webSearch({ query: 'anything' });
    expect(out).toContain('DuckDuckGo Found It');
  });

  test('Brave success is used directly (no DuckDuckGo fallback)', async () => {
    let ddgCalled = false;
    route = (url) => {
      if (isBrave(url)) return { statusCode: 200, body: BRAVE_JSON };
      if (isDDG(url)) { ddgCalled = true; return { statusCode: 200, body: DDG_HTML }; }
      return { statusCode: 404, body: '' };
    };
    const out = await webSearch({ query: 'anything' });
    expect(out).toContain('Brave Result');
    expect(ddgCalled).toBe(false);
  });
});
