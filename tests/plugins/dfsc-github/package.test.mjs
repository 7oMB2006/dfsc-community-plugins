import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const directory = new URL('../../../plugins/dfsc-github/', import.meta.url);
const readJson = async (name) => JSON.parse(await readFile(new URL(name, directory), 'utf8'));

test('the vendored GitHub package only declares static marketplace resources', async () => {
  const resources = await readdir(directory, { withFileTypes: true });
  assert.deepEqual(resources.map(({ name }) => name).sort(), ['LICENSE', 'README.md', 'dfsc.plugin.json', 'icon.png', 'step.plugin.json']);
  assert.ok(resources.every((entry) => entry.isFile()));

  const native = await readJson('step.plugin.json');
  assert.deepEqual(Object.keys(native).sort(), ['agents', 'commands', 'description', 'icon', 'id', 'name', 'skills', 'version']);
  assert.equal(native.id, 'dfsc-github');
  assert.equal(native.icon, 'icon.png');
  const png = await readFile(new URL(native.icon, directory));
  assert.ok(png.length >= 33 && png.length <= 128 * 1024);
  assert.equal(png.subarray(0, 16).toString('hex'), '89504e470d0a1a0a0000000d49484452');
  const width = png.readUInt32BE(16);
  assert.ok(width > 0 && width <= 512);
  assert.equal(png.readUInt32BE(20), width);
  for (const type of ['agents', 'commands', 'skills']) assert.deepEqual(native[type], []);

  const presentation = await readJson('dfsc.plugin.json');
  assert.deepEqual(Object.keys(presentation).sort(),
    ['authors', 'categories', 'documentation', 'keywords', 'license', 'requirements', 'schemaVersion']);
  assert.equal(presentation.documentation.readme, 'README.md');
});
