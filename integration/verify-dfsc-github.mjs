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
const packageFiles = ['LICENSE', 'README.md', 'dfsc.plugin.json', 'icon.png', 'step.plugin.json'];
const { DFSC_DESKTOP_ROOT: desktop, DFSC_VERIFY_EXE: executable, DFSC_VERIFY_REVISION: revision,
  DFSC_VERIFY_MARKET_HTTPS_SHA: httpsRevision } = process.env;
assert.ok(desktop && executable && /^[a-f0-9]{40}$/u.test(revision ?? ''),
  'Set DFSC_DESKTOP_ROOT to Desktop/, DFSC_VERIFY_EXE to the packaged executable, and DFSC_VERIFY_REVISION to its full source SHA');
assert.ok(httpsRevision === undefined || /^[a-f0-9]{40}$/u.test(httpsRevision),
  'DFSC_VERIFY_MARKET_HTTPS_SHA must be the full reviewed market commit SHA');
const desktopRoot = await realpath(desktop);
const executablePath = await realpath(executable);
const { _electron: electron } = createRequire(join(desktopRoot, 'package.json'))('playwright');
const desktopHelper = name => import(pathToFileURL(join(desktopRoot, 'scripts', name)).href);
const { launchDesktopAcceptance } = await desktopHelper('desktop-acceptance.mjs');
const { mkdtemp, removeTestProfile } = await desktopHelper('test-profile.mjs');
const { closeDesktopFixtureAndWait } = await desktopHelper('close-desktop-fixture.mjs');
const output = resolve(process.env.DFSC_VERIFY_OUTPUT ?? join(root, 'test-results', 'dfsc-github'));
await mkdir(output, { recursive: true });
const evidence = await makeEvidenceDirectory(join(output, 'market-install-'));
const fixture = await realpath(await mkdtemp(join(tmpdir(), 'dfsc-github-market-')));
const profile = join(fixture, 'profile');
const localMarket = join(fixture, 'fixture-market');
const gitConfig = join(fixture, 'gitconfig');
const netrc = join(fixture, '.netrc');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:STEP|OPENAI|ANTHROPIC|OPENROUTER|HERMES_|DESKTOP_|DFSC_|GH_|GITHUB_|GIT_|GCM_|SSH_|CURL_|NETRC$|ELECTRON_|NODE_OPTIONS$|NODE_PATH$)/iu.test(key)
  && !/^(?:http|https|all|no)_proxy$/iu.test(key)
  && !/(?:^|_)(?:TOKEN|API_KEY|SECRET|PASSWORD|COOKIE)(?:_|$)/iu.test(key)));
Object.assign(env, { DESKTOP_TEST_USER_DATA: profile, DESKTOP_TEST_NO_FOCUS: '1',
  GIT_ALLOW_PROTOCOL: httpsRevision ? 'https' : 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitConfig,
  GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', NETRC: netrc });
// Only the fixture's Git subprocess gets this temporary home. The app gives its
// own management worker the disposable profile as home before starting Git.
const gitEnv = { ...env, HOME: fixture, USERPROFILE: fixture, XDG_CONFIG_HOME: fixture };
const git = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', cwd, ...args],
  { encoding: 'utf8', env: gitEnv, timeout: 120000 }).trim();

let application;
let page;
let result;
const pageErrors = [];
const screenshots = { pluginInstalled: false, githubSettings: false };

async function captureScreenshot(name) {
  if (!page || page.isClosed()) return false;
  try {
    const window = await application.browserWindow(page);
    try {
      const png = await window.evaluate(async win =>
        (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64'));
      await writeFile(join(evidence, name), Buffer.from(png, 'base64'));
    } finally { await window.dispose(); }
    return true;
  } catch (error) {
    console.warn(`Supplemental screenshot ${name} was unavailable (${error?.name ?? 'Error'}).`);
    return false;
  }
}

async function launch() {
  page = undefined;
  application = await launchDesktopAcceptance(electron, { executablePath, env, timeout: 60000 });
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
  await writeFile(gitConfig, '[credential]\n\thelper =\n[http]\n\tsslVerify = true\n\tfollowRedirects = false\n\temptyAuth = false\n');
  await writeFile(netrc, '');
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ language: 'zh', theme: 'dark', workspaces: [] }));
  await writeFile(join(profile, 'step-runtime', 'config.toml'), 'defaultProvider = "fixture"\ndefaultModel = "fixture"\n[telemetry]\nenabled = false\n');
  await writeFile(join(profile, 'step-runtime', 'models.json'), JSON.stringify({ providers: { fixture: {
    api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only',
    models: [{ id: 'fixture', name: 'Offline fixture', contextWindow: 32768, maxTokens: 1024 }],
  } } }));

  const marketMetadata = ['.step-plugin/marketplace.json', 'registry.json', 'registry.lock.json'];
  git(root, 'diff', '--quiet', 'HEAD', '--', ...marketMetadata, `plugins/${id}`);
  const marketRevision = git(root, 'rev-parse', 'HEAD');
  if (httpsRevision) assert.equal(marketRevision, httpsRevision, 'Check out the reviewed market commit before HTTPS acceptance');
  const marketplace = JSON.parse(await readFile(join(root, '.step-plugin', 'marketplace.json'), 'utf8'));
  const entry = marketplace.plugins.find(plugin => plugin.name === id);
  const lock = JSON.parse(await readFile(join(root, 'registry.lock.json'), 'utf8')).plugins.find(plugin => plugin.id === id);
  assert.ok(entry && lock, 'Run the verifier against a marketplace revision containing the reviewed package');
  const files = await readdir(source, { withFileTypes: true });
  assert.deepEqual(files.map(file => file.name).sort(), packageFiles);
  assert.ok(files.every(file => file.isFile()));
  if (!httpsRevision) {
    await mkdir(join(localMarket, '.step-plugin'), { recursive: true });
    await mkdir(join(localMarket, 'plugins'));
    await cp(source, join(localMarket, 'plugins', id), { recursive: true });
    await writeFile(join(localMarket, '.step-plugin', 'marketplace.json'), JSON.stringify({ name: marketplace.name, plugins: [entry] }));
    git(localMarket, 'init', '--initial-branch=main');
    git(localMarket, 'add', '--all');
    git(localMarket, '-c', 'user.name=GitHub Marketplace Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--quiet', '-m', 'Stage reviewed plugin bytes for local installation');
  }

  const identity = await launch();
  const catalog = () => page.evaluate(() => window.desktop.capabilityCatalog());
  const status = () => page.evaluate(() => window.desktop.githubStatus());
  const pluginCenter = () => page.getByRole('region', { name: '插件中心', exact: true });
  const center = pluginCenter();
  const openMarketplace = () => page.getByRole('button', { name: '插件市场', exact: true }).click();
  const initiate = await page.evaluate(() => window.desktop.newIndependentSession());
  await page.evaluate(runtimeId => window.desktop.command('get_commands', undefined, runtimeId), initiate.runtimeId);
  const baseline = (await catalog()).plugins.map(plugin => plugin.id).sort();
  const assertWorkspace = async (enabled, message) => {
    const current = await status();
    assert.equal(current.installed, true, message);
    assert.equal(current.enabled, enabled, message);
  };
  assert.ok(!baseline.includes(id), 'Expected a clean profile without the marketplace package');
  await assertWorkspace(false, 'The built-in workspace starts disabled without the marketplace package');

  const origin = httpsRevision ? canonicalOrigin : pathToFileURL(localMarket).href;
  if (httpsRevision) {
    await openMarketplace();
    await center.getByRole('tab', { name: '市场来源', exact: true }).click();
    await center.getByRole('button', { name: '添加社区市场', exact: true }).click();
    await center.locator('.pc-community-source').getByText('已添加', { exact: true }).waitFor({ timeout: 150000 });
  } else {
    const added = await page.evaluate(input => window.desktop.capabilityMutate(input), { action: 'marketplace-add', source: origin });
    assert.deepEqual(added.warnings, []);
  }
  const market = (await catalog()).marketplaces.find(item => item.kind === 'git' && item.origin === origin);
  assert.equal(market?.name, httpsRevision ? 'dfsc-community-plugins' : 'fixture-market', 'Native Git marketplace checkout was not found');
  const checkout = join(profile, 'step-runtime', 'marketplaces', market.name);
  assert.equal(git(checkout, 'remote', 'get-url', 'origin'), origin);
  let downloadedRevision;
  let defaultCloneRevision;
  if (httpsRevision) {
    defaultCloneRevision = git(checkout, 'rev-parse', 'HEAD');
    await center.getByRole('button', { name: '返回会话', exact: true }).click();
    if (defaultCloneRevision !== httpsRevision) {
      git(checkout, 'fetch', '--depth=1', '--no-tags', '--no-recurse-submodules', '--', canonicalOrigin, httpsRevision);
      assert.equal(git(checkout, 'rev-parse', 'FETCH_HEAD'), httpsRevision);
      git(checkout, 'checkout', '--detach', httpsRevision);
    }
    downloadedRevision = git(checkout, 'rev-parse', 'HEAD');
    assert.equal(downloadedRevision, httpsRevision);
    const resourcePaths = packageFiles.map(file => `plugins/${id}/${file}`);
    for (const path of [...marketMetadata, ...resourcePaths]) {
      assert.deepEqual(await readFile(join(checkout, path)), await readFile(join(root, path)), path);
    }
    assert.deepEqual((await readdir(join(checkout, 'plugins', id))).sort(), packageFiles);
  }

  const iconUrl = `data:image/png;base64,${(await readFile(join(source, 'icon.png'))).toString('base64')}`;
  const verifyIcon = async container => {
    const image = container.locator('.cap-plugin-icon img');
    await image.waitFor({ state: 'visible' });
    assert.ok(await image.evaluate(async (img, url) => {
      await img.decode();
      return img.src === url && img.naturalWidth > 0 && img.naturalHeight > 0;
    }, iconUrl), 'Expected the decoded GitHub package icon');
  };
  const install = async () => {
    await center.getByRole('tab', { name: /^发现/u }).click();
    await center.getByRole('searchbox', { name: '搜索插件', exact: true }).fill(id);
    const row = center.locator('.pc-plugin-row').filter({ has: page.getByRole('button', { name: '查看 GitHub 使用说明', exact: true }) });
    await verifyIcon(row);
    await row.getByRole('button', { name: '安装', exact: true }).click();
    await page.getByRole('dialog', { name: '安装 GitHub？', exact: true }).getByRole('button', { name: '安装插件', exact: true }).click();
    await center.getByRole('heading', { name: 'GitHub', exact: true, level: 2 }).waitFor();
    await verifyIcon(center.locator('.pc-plugin-header'));
    await center.getByRole('tab', { name: '使用说明', exact: true }).click();
    await center.getByText('安装和连接', { exact: true }).waitFor();
    const current = await catalog();
    const plugin = current.plugins.find(item => item.id === id);
    assert.equal(plugin?.marketplace, marketplace.name);
    assert.equal(plugin?.package?.provenance, 'recorded');
    assert.deepEqual(plugin.mcpServers, []);
    assert.equal(current.mcp.some(item => item.pluginId === id), false);
    const installed = join(profile, 'step-runtime', 'plugins', id);
    assert.deepEqual((await readdir(installed)).sort(), packageFiles);
    for (const file of packageFiles) {
      assert.deepEqual(await readFile(join(installed, file)), await readFile(join(source, file)), file);
    }
  };
  const uninstall = async () => {
    const center = pluginCenter();
    await center.getByRole('button', { name: '卸载插件', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: '卸载插件', exact: true });
    await confirmation.getByRole('button', { name: '卸载插件', exact: true }).click();
    await confirmation.getByText('插件已卸载', { exact: true }).waitFor();
    await confirmation.getByRole('button', { name: '关闭', exact: true }).click();
    await page.waitForFunction(async pluginId => !(await window.desktop.capabilityCatalog()).plugins.some(plugin => plugin.id === pluginId), id);
  };
  await openMarketplace();
  if (!httpsRevision) {
    await install();
    await assertWorkspace(false, 'Installing from an unrecognized market does not enable the built-in workspace');
    await uninstall();

    // Continue with the canonical origin while using a local clone in fixture mode.
    git(checkout, 'remote', 'set-url', 'origin', canonicalOrigin);
    const changedOrigin = (await catalog()).marketplaces.find(item => item.name === market.name)?.origin;
    assert.equal(changedOrigin, canonicalOrigin);
    await center.getByRole('button', { name: '返回会话', exact: true }).click();
    await openMarketplace();
    await center.getByRole('tab', { name: '市场来源', exact: true }).click();
    await center.locator('.pc-community-source').getByText('已添加', { exact: true }).waitFor();
  }
  await install();
  await assertWorkspace(false, 'Installing the reviewed package does not enable the built-in workspace');
  screenshots.pluginInstalled = await captureScreenshot('plugin-installed.png');
  const openWorkspaceToggle = async checked => {
    await pluginCenter().getByRole('button', { name: '返回会话', exact: true }).click();
    await page.getByRole('button', { name: '设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '集成', exact: true }).click();
    const toggle = settings.getByRole('switch', { name: '启用 GitHub 工作区', exact: true, checked });
    await toggle.waitFor();
    return toggle;
  };
  const toggle = await openWorkspaceToggle(false);
  await toggle.click();
  await page.getByRole('switch', { name: '启用 GitHub 工作区', exact: true, checked: true, disabled: false }).waitFor();
  screenshots.githubSettings = await captureScreenshot('github-settings.png');
  await closeDesktopFixtureAndWait(application);
  application = undefined;
  assert.deepEqual(await launch(), identity);
  await assertWorkspace(true, 'The built-in opt-in persists across restart');
  await openMarketplace();
  await pluginCenter().getByRole('tab', { name: /^已安装/u }).click();
  await pluginCenter().getByRole('searchbox', { name: '搜索插件', exact: true }).fill(id);
  await verifyIcon(pluginCenter().locator('.pc-plugin-row').filter({ has: page.getByRole('button', { name: '查看 GitHub 使用说明', exact: true }) }));
  await pluginCenter().getByRole('button', { name: '查看 GitHub 使用说明' }).click();
  await uninstall();
  await assertWorkspace(true, 'Uninstalling the market package does not disable the built-in workspace');
  assert.deepEqual((await catalog()).plugins.map(plugin => plugin.id).sort(), baseline);
  const enabledToggle = await openWorkspaceToggle(true);
  await enabledToggle.click();
  await page.getByRole('switch', { name: '启用 GitHub 工作区', exact: true, checked: false, disabled: false }).waitFor();
  await assertWorkspace(false, 'The built-in workspace can be disabled after uninstalling the market package');
  assert.deepEqual(pageErrors, []);
  if (httpsRevision) {
    assert.equal(git(checkout, 'remote', 'get-url', 'origin'), canonicalOrigin);
    assert.equal(git(checkout, 'rev-parse', 'HEAD'), downloadedRevision);
  }
  result = { passed: true, platform: identity.platform, arch: identity.arch, appVersion: identity.version,
    executablePath, executableSha256: await sha256(identity.executable), appArchiveSha256: await sha256(identity.application),
    revision, marketRevision, resourceSource: lock.source, nativeDiscovery: true,
    nativeUiInstallAndUninstall: true, installedBytesMatched: true, packageIconDecoded: true,
    nativeSettingsToggle: true, settingsPersistedAcrossRestart: true, realGitHubAccount: false,
    builtInDisabledWithoutPackage: true, marketInstallDidNotEnableWorkspace: true,
    marketUninstallPreservedWorkspace: true, nativeDisableAfterUninstall: true,
    screenshots,
    ...(httpsRevision ? { gitTransport: 'https-canonical', origin, defaultCloneRevision, downloadedRevision }
      : { gitTransport: 'local-file-fixture', canonicalReceiptRequired: true }),
  };
} catch (error) {
  await captureScreenshot('failure.png');
  throw error;
} finally {
  if (application) await closeDesktopFixtureAndWait(application);
  await removeTestProfile(fixture);
}
await writeFile(join(evidence, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(`Packaged GitHub marketplace validation passed. Evidence: ${evidence}`);
