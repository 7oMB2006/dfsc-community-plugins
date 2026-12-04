import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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

test('stepaudio market resource exposes the 0.4.0 MCP and WebUI artifacts', async () => {
  const manifest = JSON.parse(await fs.readFile(join(plugin, 'step.plugin.json'), 'utf8'));
  const presentation = JSON.parse(await fs.readFile(join(plugin, 'dfsc.plugin.json'), 'utf8'));
  const settings = JSON.parse(await fs.readFile(join(plugin, 'dfsc.settings.json'), 'utf8'));
  assert.equal(manifest.id, 'dfsc-stepaudio');
  assert.equal(manifest.version, '0.4.0');
  assert.equal(manifest.mcpServers.stepaudio.command, 'node');
  assert.deepEqual(manifest.mcpServers.stepaudio.args, ['dist/index.mjs']);
  assert.equal(manifest.mcpServers.stepaudio.env.STEPFUN_API_KEY, 'DFSC_INDEPENDENT_PLUGIN');
  assert.equal(presentation.schemaVersion, 1);
  assert.ok(presentation.categories.includes('audio-video'));
  assert.equal(presentation.requirements.dfsc, '>=1.0.0 <1.1.0');
  assert.equal(Object.hasOwn(presentation, 'desktop'), false);
  assert.deepEqual(settings.consumer, { kind: 'json-file-v1', server: 'stepaudio' });
  await fs.access(join(plugin, 'dist', 'index.mjs'));
  await fs.access(join(plugin, 'dist', 'webui-server.mjs'));
  await fs.access(join(plugin, 'webui', 'index.html'));
  await fs.access(join(plugin, 'webui', 'app.js'));
  await fs.access(join(plugin, 'webui', 'style.css'));
  await fs.access(join(plugin, 'docs', 'webui.md'));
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

test('stepaudio registry entry is pinned to the reviewed 0.4.0 resource', async () => {
  const registry = JSON.parse(await fs.readFile(join(root, 'registry.json'), 'utf8'));
  const lock = JSON.parse(await fs.readFile(join(root, 'registry.lock.json'), 'utf8'));
  const entry = registry.plugins.find((item) => item.id === 'dfsc-stepaudio');
  const locked = lock.plugins.find((item) => item.id === 'dfsc-stepaudio');
  assert.ok(entry && locked);
  assert.deepEqual(entry.source, {
    repository: '7oMB2006/dfsc-stepaudio',
    commit: '8187b9d10b333a30d461a9f4f4a8cfbc6c912d39',
    path: 'plugins/dfsc-stepaudio',
  });
  assert.deepEqual(locked.source, entry.source);
  assert.equal(locked.files.length, 34);
  assert.equal(entry.license, 'MIT');
  assert.equal(entry.readme, 'docs/plugins/dfsc-stepaudio.md');
  await fs.access(join(root, entry.readme));
});
