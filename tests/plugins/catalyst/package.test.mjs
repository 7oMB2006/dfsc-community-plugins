import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const plugin = join(root, 'plugins', 'catalyst');

async function filesBelow(directory) {
  const output = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await filesBelow(path));
    else output.push(path);
  }
  return output;
}

test('catalyst market resource has the standard independent-plugin shape', async () => {
  const manifest = JSON.parse(await fs.readFile(join(plugin, 'step.plugin.json'), 'utf8'));
  const presentation = JSON.parse(await fs.readFile(join(plugin, 'dfsc.plugin.json'), 'utf8'));
  const settings = JSON.parse(await fs.readFile(join(plugin, 'dfsc.settings.json'), 'utf8'));
  assert.equal(manifest.id, 'catalyst');
  assert.equal(manifest.version, '0.1.0-preview.1');
  assert.equal(manifest.mcpServers.research.command, 'node');
  assert.deepEqual(manifest.mcpServers.research.args, ['server/start.mjs']);
  assert.equal(manifest.mcpServers.research.startup_timeout_sec, 120);
  assert.equal(manifest.mcpServers.research.tool_timeout_sec, 1900);
  assert.equal(manifest.mcpServers.research.env.STEPFUN_API_KEY, 'DFSC_INDEPENDENT_PLUGIN');
  assert.equal(presentation.schemaVersion, 1);
  assert.deepEqual(presentation.categories, ['research', 'audio-video']);
  assert.equal(presentation.requirements.dfsc, '^1.0.0');
  assert.equal(settings.modelConnection, 'independent');
  assert.deepEqual(settings.consumer, { kind: 'json-file-v1', server: 'research' });
  await fs.access(join(plugin, 'skills', 'catalyst-research', 'SKILL.md'));
  await fs.access(join(plugin, 'commands', 'catalyst.md'));
  await fs.access(join(plugin, 'docs', 'DFSC.md'));
  await fs.access(join(plugin, 'docs', 'DFSC.en.md'));
  await fs.access(join(plugin, 'server', 'start.mjs'));
  await fs.access(join(plugin, 'server', 'configuration.mjs'));
  await fs.access(join(plugin, 'server', 'DFSC-LICENSE'));
  await assert.rejects(fs.access(join(plugin, 'dfsc.host.json')), { code: 'ENOENT' });
});

test('catalyst market resource stays small and excludes development or private files', async () => {
  const files = await filesBelow(plugin);
  assert.ok(files.length > 0 && files.length < 1000);
  let total = 0;
  for (const path of files) {
    const info = await fs.stat(path);
    total += info.size;
    assert.ok(info.size <= 8 * 1024 * 1024, `${path} exceeds the per-file market limit`);
    assert.equal(/(?:^|[/\\])(?:node_modules|\.git|\.env|web|test-results)(?:[/\\]|$)/u.test(path), false, path);
  }
  assert.ok(total <= 32 * 1024 * 1024);
  const icon = await fs.readFile(join(plugin, 'icon.png'));
  assert.equal(icon.subarray(1, 4).toString(), 'PNG');
  assert.equal(icon.readUInt32BE(16), 512);
  assert.equal(icon.readUInt32BE(20), 512);
  assert.ok(icon.length <= 128 * 1024);
});

test('catalyst registry entry is pinned to the reviewed upstream resource', async () => {
  const registry = JSON.parse(await fs.readFile(join(root, 'registry.json'), 'utf8'));
  const entry = registry.plugins.find((item) => item.id === 'catalyst');
  assert.ok(entry);
  assert.deepEqual(entry.source, {
    repository: '7oMB2006/Catalyst',
    commit: '8dca799f945ddab396e627715564ab961a17b47f',
    path: 'plugins/catalyst',
  });
  assert.equal(entry.license, 'MIT');
  assert.equal(entry.readme, 'docs/plugins/catalyst.md');
  await fs.access(join(root, entry.readme));
});
