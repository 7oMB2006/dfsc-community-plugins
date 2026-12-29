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

test('catalyst market resource exposes the bundled preview.6 DFSC integration', async () => {
  const manifest = JSON.parse(await fs.readFile(join(plugin, 'step.plugin.json'), 'utf8'));
  const presentation = JSON.parse(await fs.readFile(join(plugin, 'dfsc.plugin.json'), 'utf8'));
  const settings = JSON.parse(await fs.readFile(join(plugin, 'dfsc.settings.json'), 'utf8'));
  const host = JSON.parse(await fs.readFile(join(plugin, 'dfsc.host.json'), 'utf8'));
  const runtime = JSON.parse(await fs.readFile(join(plugin, 'runtime', 'package.json'), 'utf8'));
  assert.equal(manifest.id, 'catalyst');
  assert.equal(manifest.version, '0.1.0-preview.6');
  assert.equal(runtime.version, manifest.version);
  const workbench = await fs.readFile(join(plugin, 'runtime/web/setup/app.js'), 'utf8');
  assert.match(workbench, /model-mode-panel/);
  assert.match(workbench, /Catalyst 原生配置/);
  const hostWorkbench = await fs.readFile(join(plugin, 'runtime/web/setup/dfsc-host.js'), 'utf8');
  assert.match(hostWorkbench, /row\.candidates\.includes\("stepaudio-3-asr"\)/);
  assert.match(hostWorkbench, /value\.mode === null/);
  assert.match(hostWorkbench, /value\.capabilities\.every\(item => item\.source === "off" && !item\.model\)/);
  assert.equal(manifest.mcpServers.research.command, 'node');
  assert.deepEqual(manifest.mcpServers.research.args, ['server/start.mjs']);
  assert.equal(manifest.mcpServers.research.startup_timeout_sec, 120);
  assert.equal(manifest.mcpServers.research.tool_timeout_sec, 1900);
  assert.equal(manifest.mcpServers.research.env.STEPFUN_API_KEY, 'DFSC_INDEPENDENT_PLUGIN');
  assert.equal(presentation.schemaVersion, 1);
  assert.deepEqual(presentation.categories, ['research', 'audio-video']);
  assert.equal(presentation.requirements.dfsc, '>=1.0.0 <1.1.0');
  assert.equal(presentation.webui.auth, 'local-ticket-v1');
  assert.equal(presentation.webui.settingsFields, undefined);
  assert.deepEqual(presentation.webui.host, { version: 1, bindings: true, permissions: ['account.models', 'agent.frontend', 'agent.task'] });
  assert.equal(presentation.webui.managedEntry, 'dist/catalyst-webui.mjs');
  assert.equal(settings.modelConnection, undefined);
  assert.deepEqual(settings.consumer, { kind: 'json-file-v1', server: 'research' });
  assert.deepEqual(host.capabilities, ['model.text', 'model.image', 'model.video', 'model.asr']);
  assert.deepEqual(host.independentCapabilities, host.capabilities);
  assert.deepEqual(host.routing.groups[0].required, host.capabilities);
  assert.equal(settings.groups.find((group) => group.id === 'provider').title, 'Catalyst 原生配置 / Catalyst Native MCP Settings');
  await fs.access(join(plugin, presentation.webui.managedEntry));
  await fs.access(join(plugin, presentation.webui.guide));
  await fs.access(join(plugin, 'runtime', 'dist', 'index.js'));
  await fs.access(join(plugin, 'runtime', 'node_modules', 'playwright-core', 'package.json'));
  await fs.access(join(plugin, 'runtime', 'web', 'setup', 'dfsc-frontend.mjs'));
  await fs.access(join(plugin, 'runtime', 'web', 'setup', 'dfsc-host.js'));
  for (const name of ['bilibili', 'catalyst', 'dfsc', 'xiaohongshu']) {
    await fs.access(join(plugin, 'runtime', 'web', 'setup', 'icons', `${name}.png`));
  }
  const launcher = await fs.readFile(join(plugin, presentation.webui.managedEntry), 'utf8');
  assert.ok(launcher.includes('.installation()'));
  assert.ok(launcher.includes('independent-settings-v1'));
  assert.ok(launcher.includes('catalyst-settings-v1'));
  assert.ok(launcher.includes('dfscReaderConfiguration'));
  assert.ok(!launcher.includes('init.settings !== protocol'));
  await fs.access(join(plugin, 'skills', 'catalyst-research', 'SKILL.md'));
  await fs.access(join(plugin, 'commands', 'catalyst.md'));
  await fs.access(join(plugin, 'server', 'host-client', 'protocol.mjs'));
});

test('catalyst market resource stays within market limits and excludes private files', async () => {
  const files = await filesBelow(plugin);
  assert.ok(files.length > 0 && files.length < 1000);
  let total = 0;
  for (const path of files) {
    const info = await fs.stat(path);
    total += info.size;
    assert.ok(info.size <= 8 * 1024 * 1024, `${path} exceeds the per-file market limit`);
    assert.equal(/(?:^|[/\\])(?:\.git|\.env|test-results)(?:[/\\]|$)/u.test(path), false, path);
    assert.equal(/(?:^|[/\\])web(?:[/\\]|$)/u.test(path) && !/[\\/]runtime[\\/]web[\\/]setup[\\/]/u.test(path), false, path);
    assert.equal(/(?:^|[/\\])node_modules(?:[/\\]|$)/u.test(path) && !/[\\/]runtime[\\/]node_modules[\\/]playwright-core[\\/]/u.test(path), false, path);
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
    commit: 'fc7e9df5e9c1f0aa8bf7d150bd44a6f0679ac34a',
    path: 'plugins/catalyst',
  });
  assert.equal(entry.license, 'MIT');
  assert.equal(entry.readme, 'docs/plugins/catalyst.md');
  await fs.access(join(root, entry.readme));
});
