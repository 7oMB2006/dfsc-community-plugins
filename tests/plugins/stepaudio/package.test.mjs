import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const plugin = join(root, 'plugins', 'dfsc-stepaudio');

async function filesBelow(directory) {
  const output = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await filesBelow(path));
    else output.push(path);
  }
  return output;
}

test('stepaudio market resource exposes the 0.5.0 MCP and managed WebUI artifacts', async () => {
  const manifest = JSON.parse(await fs.readFile(join(plugin, 'step.plugin.json'), 'utf8'));
  const presentation = JSON.parse(await fs.readFile(join(plugin, 'dfsc.plugin.json'), 'utf8'));
  const settings = JSON.parse(await fs.readFile(join(plugin, 'dfsc.settings.json'), 'utf8'));
  assert.equal(manifest.id, 'dfsc-stepaudio');
  assert.equal(manifest.version, '0.5.0');
  assert.equal(manifest.mcpServers.stepaudio.command, 'node');
  assert.deepEqual(manifest.mcpServers.stepaudio.args, ['dist/index.mjs']);
  assert.equal(manifest.mcpServers.stepaudio.env.STEPFUN_API_KEY, 'DFSC_INDEPENDENT_PLUGIN');
  assert.equal(presentation.schemaVersion, 1);
  assert.ok(presentation.categories.includes('audio-video'));
  assert.equal(presentation.requirements.dfsc, '>=2.0.0-preview.6');
  const host = JSON.parse(await fs.readFile(join(plugin, 'dfsc.host.json'), 'utf8'));
  assert.deepEqual(host.capabilities, ['model.tts', 'model.audio', 'model.music']);
  assert.deepEqual(host.independentCapabilities, host.capabilities);
  assert.equal(host.independentTools, true);
  assert.equal(Object.hasOwn(presentation, 'desktop'), false);
  assert.deepEqual(presentation.webui, {
    port: 8871,
    guide: 'docs/webui.md',
    auth: 'local-ticket-v1',
    managedEntry: 'dist/webui-server.mjs',
    host: { version: 1, permissions: ['account.voices', 'model.tts', 'model.audio', 'model.music', 'model.text'] },
  });
  assert.deepEqual(settings.consumer, { kind: 'json-file-v1', server: 'stepaudio' });
  await fs.access(join(plugin, 'dist', 'index.mjs'));
  await fs.access(join(plugin, 'dist', 'webui-server.mjs'));
  assert.equal(
    (await fs.readFile(join(plugin, 'dist', 'webui-settings-v1.txt'), 'utf8')).trim(),
    'stepaudio-settings-v1',
  );
  await fs.access(join(plugin, 'webui', 'index.html'));
  await fs.access(join(plugin, 'webui', 'app.js'));
  await fs.access(join(plugin, 'webui', 'host-voices.js'));
  await fs.access(join(plugin, 'webui', 'style.css'));
  await fs.access(join(plugin, 'docs', 'webui.md'));
});

test('stepaudio market WebUI starts without a package manifest or npm', async () => {
  await assert.rejects(fs.stat(join(plugin, 'package.json')), { code: 'ENOENT' });
  const profile = await fs.mkdtemp(join(tmpdir(), 'dfsc-stepaudio-market-'));
  try {
    const child = spawn(process.execPath, ['dist/webui-server.mjs', '--port', '0', '--no-open', '--profile', profile], {
      cwd: plugin,
      env: { HOME: profile, USERPROFILE: profile, ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000,
    });
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    try {
      const [line] = await Promise.race([
        once(lines, 'line'),
        closed.then(([code, signal]) => assert.fail(`Packaged WebUI exited before startup (${code ?? signal}): ${stderr.trim()}`)),
      ]);
      const match = /^StepAudio WebUI: (http:\/\/127\.0\.0\.1:\d+\/\?token=([A-Za-z0-9_-]+))$/u.exec(line);
      assert.ok(match, 'entry prints a tokenized loopback URL');
      const get = (path, headers) => fetch(new URL(path, match[1]), { headers, signal: AbortSignal.timeout(5000) });
      const page = await get('/');
      assert.equal(page.status, 200);
      assert.match(await page.text(), /StepAudio/u);
      for (const name of ['assistant', 'creation', 'icons', 'interactions', 'player', 'studio']) {
        const asset = await get(`/${name}.js`);
        assert.equal(asset.status, 200, name);
        assert.match(asset.headers.get('content-type'), /javascript/u);
        assert.ok((await asset.text()).length > 0);
      }
      const denied = await get('/api/status');
      assert.equal(denied.status, 401);
      await denied.text();
      const status = await get('/api/status', { 'x-stepaudio-token': match[2] });
      assert.equal(status.status, 200);
      assert.equal((await status.json()).configured, false);
    } finally {
      lines.close();
      child.kill();
      await closed;
    }
  } finally {
    await fs.rm(profile, { recursive: true, force: true });
  }
});

test('stepaudio market resource excludes development and private files', async () => {
  const files = await filesBelow(plugin);
  assert.ok(files.length > 0 && files.length < 1000);
  let total = 0;
  for (const path of files) {
    const info = await fs.stat(path);
    total += info.size;
    assert.ok(info.size <= 8 * 1024 * 1024, `${path} exceeds the per-file market limit`);
    assert.equal(/(?:^|[/\\])(?:node_modules|\.git|\.env|test-results|tests)(?:[/\\]|$)/u.test(path), false, path);
  }
  assert.ok(total <= 32 * 1024 * 1024);
  const icon = await fs.readFile(join(plugin, 'icon.png'));
  assert.equal(icon.subarray(1, 4).toString(), 'PNG');
  assert.equal(icon.readUInt32BE(16), 512);
  assert.equal(icon.readUInt32BE(20), 512);
});

test('stepaudio registry entry is pinned to the 0.5.0 source commit', async () => {
  const registry = JSON.parse(await fs.readFile(join(root, 'registry.json'), 'utf8'));
  const lock = JSON.parse(await fs.readFile(join(root, 'registry.lock.json'), 'utf8'));
  const entry = registry.plugins.find((item) => item.id === 'dfsc-stepaudio');
  const locked = lock.plugins.find((item) => item.id === 'dfsc-stepaudio');
  assert.ok(entry && locked);
  assert.deepEqual(entry.source, {
    repository: '7oMB2006/dfsc-stepaudio',
    commit: 'cfdfb6079ef6f68e8b9b84ff3cbc01c46e0d9f1f',
    path: 'plugins/dfsc-stepaudio',
  });
  assert.deepEqual(locked.source, entry.source);
  assert.equal(locked.files.length, 42);
  assert.equal(entry.license, 'MIT');
  assert.equal(entry.readme, 'docs/plugins/dfsc-stepaudio.md');
  await fs.access(join(root, entry.readme));
});
