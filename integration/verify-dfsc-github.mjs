import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp as makeEvidenceDirectory, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const id = 'dfsc-github';
const canonicalOrigin = 'https://github.com/7oMB2006/dfsc-community-plugins.git';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'plugins', id);
const { DFSC_DESKTOP_ROOT: desktop, DFSC_VERIFY_EXE: executable, DFSC_VERIFY_REVISION: revision } = process.env;
assert.ok(desktop && executable && /^[a-f0-9]{40}$/u.test(revision ?? ''),
  'Set DFSC_DESKTOP_ROOT to Desktop/, DFSC_VERIFY_EXE to the packaged executable, and DFSC_VERIFY_REVISION to its full source SHA');
const desktopRoot = await realpath(desktop);
const executablePath = await realpath(executable);
const { _electron: electron } = createRequire(join(desktopRoot, 'package.json'))('playwright');
const desktopHelper = name => import(pathToFileURL(join(desktopRoot, 'scripts', name)).href);
const { mkdtemp, removeTestProfile } = await desktopHelper('test-profile.mjs');
const { closeDesktopFixtureAndWait } = await desktopHelper('close-desktop-fixture.mjs');
const output = resolve(process.env.DFSC_VERIFY_OUTPUT ?? join(root, 'test-results', 'dfsc-github'));
await mkdir(output, { recursive: true });
const evidence = await makeEvidenceDirectory(join(output, 'market-install-'));
const fixture = await realpath(await mkdtemp(join(tmpdir(), 'dfsc-github-market-')));
const profile = join(fixture, 'profile');
const localMarket = join(fixture, 'fixture-market');
const gitConfig = join(fixture, 'gitconfig');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:STEP|STEPCODE|STEPFUN|OPENAI|ANTHROPIC|OPENROUTER|HERMES_|DESKTOP_|DFSC_|GH_|GITHUB_|GIT_|SSH_AUTH_SOCK$|ELECTRON_RUN_AS_NODE$)/iu.test(key)
  && !/(?:^|_)(?:TOKEN|API_KEY|SECRET|PASSWORD|COOKIE)(?:_|$)/iu.test(key)));
Object.assign(env, { DESKTOP_TEST_USER_DATA: profile, DESKTOP_TEST_NO_FOCUS: '1',
  GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitConfig,
  GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, timeout: 10000 }).trim();

let application;
let page;
let result;
const pageErrors = [];
async function launch() {
  page = undefined;
  application = await electron.launch({ executablePath, env, timeout: 60000 });
  const identity = await application.evaluate(({ app }) => ({
    executable: process.execPath, application: app.getAppPath(), userData: app.getPath('userData'), packaged: app.isPackaged,
    platform: process.platform, arch: process.arch, version: app.getVersion(),
  }));
  assert.equal(await realpath(identity.executable), executablePath);
  assert.equal(await realpath(identity.userData), await realpath(profile));
  assert.equal(identity.packaged, true);

  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && !page) {
    for (const window of application.windows()) {
      if (await window.evaluate(() => typeof window.desktop?.capabilityCatalog === 'function').catch(() => false)) {
        page = window; break;
      }
    }
    if (!page) await delay(100);
  }
  assert.ok(page, 'The packaged main window did not load');
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.waitForFunction(() => typeof window.desktop.githubStatus === 'function' && document.querySelector('.new-chat')?.disabled === false,
    undefined, { timeout: 90000 });
  return identity;
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

try {
  await mkdir(join(profile, 'step-runtime'), { recursive: true });
  await writeFile(gitConfig, '');
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ language: 'zh', theme: 'dark', workspaces: [] }));
  await writeFile(join(profile, 'step-runtime', 'config.toml'), 'defaultProvider = "fixture"\ndefaultModel = "fixture"\n[telemetry]\nenabled = false\n');
  await writeFile(join(profile, 'step-runtime', 'models.json'), JSON.stringify({ providers: { fixture: {
    api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only',
    models: [{ id: 'fixture', name: 'Offline fixture', contextWindow: 32768, maxTokens: 1024 }],
  } } }));

  git(root, 'diff', '--quiet', 'HEAD', '--', '.step-plugin/marketplace.json', 'registry.lock.json', `plugins/${id}`);
  const marketRevision = git(root, 'rev-parse', 'HEAD');
  const marketplace = JSON.parse(await readFile(join(root, '.step-plugin', 'marketplace.json'), 'utf8'));
  const entry = marketplace.plugins.find(plugin => plugin.name === id);
  const lock = JSON.parse(await readFile(join(root, 'registry.lock.json'), 'utf8')).plugins.find(plugin => plugin.id === id);
  assert.ok(entry && lock, 'Run the verifier against a marketplace revision containing the reviewed package');
  await mkdir(join(localMarket, '.step-plugin'), { recursive: true });
  await mkdir(join(localMarket, 'plugins'));
  await cp(source, join(localMarket, 'plugins', id), { recursive: true });
  await writeFile(join(localMarket, '.step-plugin', 'marketplace.json'), JSON.stringify({ name: marketplace.name, plugins: [entry] }));
  git(localMarket, 'init', '--initial-branch=main');
  git(localMarket, 'add', '--all');
  git(localMarket, '-c', 'user.name=GitHub Marketplace Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--quiet', '-m', 'Stage reviewed plugin bytes for local installation');

  const identity = await launch();
  const catalog = () => page.evaluate(() => window.desktop.capabilityCatalog());
  const status = () => page.evaluate(() => window.desktop.githubStatus());
  const pluginCenter = () => page.getByRole('region', { name: '插件中心', exact: true });
  const center = pluginCenter();
  const openMarketplace = () => page.getByRole('button', { name: '插件市场', exact: true }).click();
  const initiate = await page.evaluate(() => window.desktop.newIndependentSession());
  await page.evaluate(runtimeId => window.desktop.command('get_commands', undefined, runtimeId), initiate.runtimeId);
  const baseline = (await catalog()).plugins.map(plugin => plugin.id).sort();
  assert.equal((await status()).installed, false);

  const origin = pathToFileURL(localMarket).href;
  const added = await page.evaluate(input => window.desktop.capabilityMutate(input), { action: 'marketplace-add', source: origin });
  assert.deepEqual(added.warnings, []);
  const market = (await catalog()).marketplaces.find(item => item.kind === 'git' && item.origin === origin);
  assert.ok(market, 'Local Git fixture marketplace did not appear in the native catalog');

  const install = async () => {
    await center.getByRole('tab', { name: /^发现/u }).click();
    await center.getByRole('textbox', { name: '搜索插件' }).fill(id);
    const row = center.locator('.pc-plugin-row').filter({ has: center.getByRole('button', { name: '查看 GitHub 使用说明' }) });
    await row.getByRole('button', { name: '安装', exact: true }).click();
    await page.getByRole('dialog', { name: '安装 GitHub？', exact: true }).getByRole('button', { name: '安装插件', exact: true }).click();
    await center.getByRole('heading', { name: 'GitHub', exact: true, level: 2 }).waitFor();
    await center.getByRole('tab', { name: '使用说明', exact: true }).click();
    await center.getByText('安装和连接', { exact: true }).waitFor();
    const current = await catalog();
    const plugin = current.plugins.find(item => item.id === id);
    assert.equal(plugin?.marketplace, marketplace.name);
    assert.equal(plugin?.package?.provenance, 'recorded');
    assert.deepEqual(plugin.mcpServers, []);
    assert.equal(current.mcp.some(item => item.pluginId === id), false);
    const installed = join(profile, 'step-runtime', 'plugins', id);
    assert.deepEqual((await readdir(installed)).sort(), (await readdir(source)).sort());
    for (const file of await readdir(source)) {
      assert.deepEqual(await readFile(join(installed, file)), await readFile(join(source, file)), file);
    }
  };
  const uninstall = async () => {
    const center = pluginCenter();
    await center.getByRole('button', { name: '卸载插件', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: '卸载插件', exact: true });
    await confirmation.getByRole('button', { name: '卸载插件', exact: true }).click();
    await confirmation.getByRole('button', { name: '关闭', exact: true }).click();
    await page.waitForFunction(async pluginId => !(await window.desktop.capabilityCatalog()).plugins.some(plugin => plugin.id === pluginId), id);
    assert.equal((await status()).installed, false);
  };
  await openMarketplace();
  await install();
  assert.equal((await status()).installed, false, 'Identical package bytes from an unrecognized market do not grant the host capability');
  await uninstall();

  // Give this isolated checkout the canonical provenance label while keeping all transport local.
  // Its package contents still come from the reviewed Git checkout above.
  const checkout = join(profile, 'step-runtime', 'marketplaces', market.name);
  git(checkout, 'remote', 'set-url', 'origin', canonicalOrigin);
  const changedOrigin = (await catalog()).marketplaces.find(item => item.name === market.name)?.origin;
  assert.equal(changedOrigin, canonicalOrigin);
  await center.getByRole('button', { name: '返回会话', exact: true }).click();
  await openMarketplace();
  await center.getByRole('tab', { name: '市场来源', exact: true }).click();
  await center.locator('.pc-community-source').getByText('已添加', { exact: true }).waitFor();
  await install();
  assert.equal((await status()).installed, true);
  await page.screenshot({ path: join(evidence, 'plugin-installed.png') });
  await center.getByRole('button', { name: '返回会话', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: 'GitHub', exact: true }).click();
  const toggle = settings.getByRole('checkbox', { name: '启用 GitHub 工作区', exact: true });
  await toggle.waitFor();
  if (await toggle.isChecked()) await toggle.click();
  await page.waitForFunction(async () => !(await window.desktop.githubStatus()).enabled);
  await toggle.click();
  await page.waitForFunction(async () => (await window.desktop.githubStatus()).enabled);
  await page.screenshot({ path: join(evidence, 'github-settings.png') });
  await closeDesktopFixtureAndWait(application);
  application = undefined;
  assert.deepEqual(await launch(), identity);
  assert.equal((await status()).installed, true);
  assert.equal((await status()).enabled, true);
  await openMarketplace();
  await pluginCenter().getByRole('tab', { name: /^已安装/u }).click();
  await pluginCenter().getByRole('textbox', { name: '搜索插件' }).fill(id);
  await pluginCenter().getByRole('button', { name: '查看 GitHub 使用说明' }).click();
  await uninstall();
  assert.equal((await status()).enabled, false);
  assert.deepEqual((await catalog()).plugins.map(plugin => plugin.id).sort(), baseline);
  assert.deepEqual(pageErrors, []);
  result = { passed: true, platform: identity.platform, arch: identity.arch, appVersion: identity.version,
    executablePath, executableSha256: await sha256(identity.executable), appArchiveSha256: await sha256(identity.application),
    revision, marketRevision, resourceSource: lock.source, nativeDiscovery: true,
    nativeUiInstallAndUninstall: true, canonicalReceiptRequired: true, installedBytesMatched: true,
    nativeSettingsToggle: true, settingsPersistedAcrossRestart: true, realGitHubAccount: false, gitTransport: 'local-file-fixture' };
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (application) await closeDesktopFixtureAndWait(application);
  await removeTestProfile(fixture);
}
await writeFile(join(evidence, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(`Packaged GitHub marketplace validation passed. Evidence: ${evidence}`);
