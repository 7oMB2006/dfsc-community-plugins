import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const directory = new URL('../../../plugins/dfsc-github/', import.meta.url);
const readJson = async (name) => JSON.parse(await readFile(new URL(name, directory), 'utf8'));

test('the installed GitHub package only declares static marketplace resources', async () => {
  const resources = await readdir(directory, { withFileTypes: true });
  assert.deepEqual(resources.map(({ name }) => name).sort(), ['LICENSE', 'README.md', 'dfsc.plugin.json', 'step.plugin.json']);
  assert.ok(resources.every((entry) => entry.isFile()));

  const native = await readJson('step.plugin.json');
  assert.deepEqual(Object.keys(native).sort(), ['agents', 'commands', 'description', 'id', 'name', 'skills', 'version']);
  assert.equal(native.id, 'dfsc-github');
  for (const type of ['agents', 'commands', 'skills']) assert.deepEqual(native[type], []);

  const presentation = await readJson('dfsc.plugin.json');
  assert.deepEqual(Object.keys(presentation).sort(),
    ['authors', 'categories', 'documentation', 'keywords', 'license', 'requirements', 'schemaVersion']);
  assert.equal(presentation.documentation.readme, 'README.md');
});
