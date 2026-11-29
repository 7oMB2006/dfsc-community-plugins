/**
 * 状态文件必须落在安装包之外。
 *
 * 复审在无影上的 DFSC 候选版实测发现：首次 agent_done 回报会在插件安装目录里
 * 生成 state/teams.json，宿主随后的完整性校验因此失败。默认路径必须改到包外：
 * 优先宿主启动上下文的 dataDirectory，否则退到用户级目录。
 *
 * 覆盖：
 *   1. 无任何环境变量时，默认路径不在插件目录内
 *   2. DFSC_LAUNCH_CONTEXT 提供 dataDirectory 时用它
 *   3. 上下文是坏 JSON / 相对路径时安全回退，仍不在插件目录内
 *   4. 真实起 MCP server 跑一次回报，插件目录里不得出现 state/
 *
 * 运行：node tests/plugins/agent-team/state-path-outside-install.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = resolve(here, '../../../plugins/agent-team');
const entry = join(pluginDir, 'server', 'team-gate.mjs');
const stateModule = pathToFileURL(join(pluginDir, 'server', 'state.mjs')).href;

const report = { cases: [] };
let failure;

/** 路径是否落在插件安装目录内（等于或在其下）。 */
function insidePluginDir(target) {
  const rel = relative(pluginDir, resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function withCleanEnv(fn) {
  const saved = {
    TEAM_GATE_STATE_FILE: process.env.TEAM_GATE_STATE_FILE,
    TEAM_GATE_STATE_DIR: process.env.TEAM_GATE_STATE_DIR,
    DFSC_LAUNCH_CONTEXT: process.env.DFSC_LAUNCH_CONTEXT,
  };
  for (const key of Object.keys(saved)) delete process.env[key];
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

try {
  const { resolveStatePath } = await import(stateModule);

  // 1. 没有上下文时也要在包外。
  await withCleanEnv(async () => {
    const fallback = resolveStatePath();
    assert.ok(!insidePluginDir(fallback), `默认路径不得落在插件目录内：${fallback}`);
    report.cases.push({ case: '无上下文时在包外', ok: true, path: fallback });
  });

  // 2. 宿主给了 dataDirectory 就用它。
  await withCleanEnv(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'team-gate-host-data-'));
    try {
      process.env.DFSC_LAUNCH_CONTEXT = JSON.stringify({ mode: 'independent', dataDirectory: dir });
      const resolved = resolveStatePath();
      assert.equal(resolve(resolved), resolve(join(dir, 'teams.json')), '应使用宿主分配的包外目录');
      report.cases.push({ case: '优先宿主 dataDirectory', ok: true, path: resolved });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // 3. 坏上下文与相对路径都要安全回退。
  await withCleanEnv(async () => {
    for (const context of ('not json', JSON.stringify({ dataDirectory: 'relative/dir' }))) {
      process.env.DFSC_LAUNCH_CONTEXT = context;
      const resolved = resolveStatePath();
      assert.ok(!insidePluginDir(resolved), `回退后仍不得落在插件目录内：${resolved}`);
    }
    report.cases.push({ case: '坏上下文安全回退', ok: true });
  });

  // 4. 真起一次服务：回报之后插件目录里不能出现 state/。
  const dataDir = await mkdtemp(join(tmpdir(), 'team-gate-run-data-'));
  const before = new Set(await readdir(pluginDir));
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      DFSC_LAUNCH_CONTEXT: JSON.stringify({ dataDirectory: dataDir }),
      TEAM_GATE_STATE_FILE: '',
      TEAM_GATE_STATE_DIR: '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.resume();

  let nextId = 1;
  const pending = new Map();
  createInterface({ input: child.stdout, terminal: false }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
  });

  const request = (method, params) => new Promise((resolvePromise, rejectPromise) => {
    const id = nextId++;
    pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const call = async (name, args) =>
    JSON.parse((await request('tools/call', { name, arguments: args })).content[0].text);

  try {
    await request('initialize', { protocolVersion: '2024-11-05' });
    await call('agent_report', { team: 'pkg', label: 'w', role: 'scout', task: 't' });
    await call('agent_done', { team: 'pkg', label: 'w', status: 'success', summary: 's' });
  } finally {
    child.kill();
  }

  const after = new Set(await readdir(pluginDir));
  const created = [...after].filter((name) => !before.has(name));
  assert.deepEqual(created, [], `回报后插件目录不应新增任何文件：${created.join(', ')}`);
  assert.ok(existsSync(join(dataDir, 'teams.json')), '状态应写在宿主给的包外目录里');
  report.cases.push({ case: '回报后安装目录不变', ok: true, stateFile: join(dataDir, 'teams.json') });
  await rm(dataDir, { recursive: true, force: true });

  report.ok = true;
} catch (err) {
  failure = err;
  report.ok = false;
  report.error = String(err?.message ?? err);
}

console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error(failure?.stack ?? '');
  process.exit(1);
}
