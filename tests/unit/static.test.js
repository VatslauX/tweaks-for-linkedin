// Guards the rules in .claude/rules/extension-security.md.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '../../extension');
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const sources = fs.readdirSync(EXT).filter(f => /\.(js|html)$/.test(f))
  .map(f => [f, fs.readFileSync(path.join(EXT, f), 'utf8')]);

test('manifest: only the storage permission and only LinkedIn', () => {
  assert.strictEqual(manifest.manifest_version, 3);
  assert.deepStrictEqual(manifest.permissions, ['storage']);
  for (const k of ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'web_accessible_resources', 'externally_connectable']) {
    assert.strictEqual(manifest[k], undefined, k);
  }
  assert.deepStrictEqual(manifest.background, { service_worker: 'background.js' });
  assert.strictEqual(manifest.content_scripts.length, 1);
  const cs = manifest.content_scripts[0];
  assert.deepStrictEqual(cs.matches, ['https://www.linkedin.com/*']);
  assert.ok(!cs.all_frames, 'top frame only');
  assert.strictEqual(cs.world, undefined, 'isolated world only');
});

test('manifest: every listed file exists', () => {
  const cs = manifest.content_scripts[0];
  const icons = [...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)];
  for (const f of [...cs.js, ...cs.css, manifest.action.default_popup, manifest.background.service_worker, ...icons]) {
    assert.ok(fs.existsSync(path.join(EXT, f)), f);
  }
});

test('manifest: each blue and grey icon is a PNG of its listed size', () => {
  for (const [set, prefix] of [[manifest.icons, 'icon'], [manifest.action.default_icon, 'grey']]) {
    assert.deepStrictEqual(Object.keys(set), ['16', '32', '48', '128']);
    for (const [size, f] of Object.entries(set)) {
      assert.strictEqual(f, `icons/${prefix}${size}.png`);
      const png = fs.readFileSync(path.join(EXT, f));
      assert.strictEqual(png.toString('latin1', 1, 4), 'PNG', f);
      assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], f);
    }
  }
});

test('background: uses only the messaging and toolbar APIs, and reads no page or stored data', () => {
  const text = fs.readFileSync(path.join(EXT, 'background.js'), 'utf8');
  const apis = new Set(text.match(/chrome\.\w+(?:\.\w+)?/g));
  assert.deepStrictEqual([...apis].sort(), ['chrome.action.setIcon', 'chrome.action.setTitle', 'chrome.runtime.id', 'chrome.runtime.onMessage']);
  assert.ok(!/document|textContent|sender\.url|sender\.tab\.url/.test(text));
  const flags = fs.readFileSync(path.join(EXT, 'flags.js'), 'utf8');
  assert.strictEqual(text.match(/ACTIVE_MESSAGE = '([^']+)'/)[1], flags.match(/LIO_ACTIVE_MESSAGE = '([^']+)'/)[1]);
});

test('release: the manifest, package, lockfile and changelog share one version', () => {
  const root = path.join(__dirname, '../..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.strictEqual(pkg.version, manifest.version);
  assert.strictEqual(lock.version, manifest.version);
  assert.strictEqual(lock.packages[''].version, manifest.version);
  assert.strictEqual(changelog.match(/^## (\d+\.\d+\.\d+)/m)?.[1], manifest.version);
});

test('release: the package carries the same LICENSE and NOTICE as the repository', () => {
  for (const f of ['LICENSE', 'NOTICE']) {
    assert.strictEqual(fs.readFileSync(path.join(EXT, f), 'utf8'), fs.readFileSync(path.join(__dirname, '../..', f), 'utf8'), f);
  }
});

test('source: no remote code, network calls, unsafe HTML or page actions', () => {
  const banned = [/\beval\s*\(/, /new Function/, /\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /postMessage/,
    /console\.(log|info|debug)/, /innerHTML/, /insertAdjacentHTML/, /setHTMLUnsafe/, /document\.write/,
    /\.click\s*\(/, /\.submit\s*\(/, /requestSubmit/, /<script[^>]+src=["']https?:/];
  for (const [file, text] of sources) for (const re of banned) assert.ok(!re.test(text), `${file}: ${re}`);
});

test('source: only promoted.js and the degree and company POCs read page text', () => {
  for (const f of manifest.content_scripts[0].js.filter(name => !['promoted.js', 'degree.js', 'company.js'].includes(name))) {
    const text = fs.readFileSync(path.join(EXT, f), 'utf8').replace(/\b(bar|frame)Style\.textContent/g, ''); // the extension's own <style> elements
    assert.ok(!/textContent|innerText|outerText|outerHTML|nodeValue/.test(text), f);
  }
});

test('source: only the popup uses chrome.tabs', () => {
  for (const [file, text] of sources) if (file !== 'options.js') assert.ok(!/chrome\.tabs/.test(text), file);
});

test('css: no hashed LinkedIn class names', () => {
  for (const f of manifest.content_scripts[0].css) {
    const css = fs.readFileSync(path.join(EXT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/\.[a-z][\w-]*\s*[,{>:\s]/i.test(css.replace(/"[^"]*"/g, '""')), `class selector in ${f}`);
  }
});
