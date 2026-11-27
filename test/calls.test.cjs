// App-wide calls of a wait gate (lib/calls.cjs, docs/PROFILES.md "calls"), stamps (lib/stamps.cjs, `hub stamp` /
// `hub whose`) and a live Blender as a resource: each case runs the hook as Claude Code does, in a throwaway home and
// a throwaway Unreal project with an overlay.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempHome, rm } = require('./helpers.cjs');
const C = require('../lib/config.cjs');
const S = require('../lib/stamps.cjs');
const hook = require('../lib/hook.cjs');
const client = require('../lib/lock-client.cjs');
const { Store } = require('../lib/store.cjs');
const { say } = require('../lib/i18n.cjs');

function setup() {
  const home = tempHome({ id: 'm1', lang: 'en' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uah-calls-'));
  fs.writeFileSync(path.join(dir, 'Game.uproject'), '{}');
  fs.writeFileSync(path.join(dir, '.unreal-agent-hub.json'), JSON.stringify({
    project: 'Game', profile: 'unreal',
    resources: [{ id: 'editor', ttlMin: 30 }, { id: 'blender', ttlMin: 30 }],
    gates: [
      { tools: '^mcp__unreal-mcp__', resource: 'editor', mode: 'wait', calls: { tools: ['reload_project_toolsets'] } },
      { tools: '^mcp__blender__', resource: 'blender', mode: 'wait' },
    ],
    watch: false, // no editor runs here: the app watch (test/watch.test.cjs) stays out of the way
  }));
  const load = () => { const c = C.load({ env: { UAH_HOME: home }, cwd: dir }); c.gateWaitSec = 0.3; return c; };
  const cfg = load();
  return { home, dir, cfg, load, store: new Store(cfg.stateDir, { machine: 'm1' }) };
}
const clean = t => { rm(t.home); rm(t.dir); };

async function call(t, sid, tool, args, opts) {
  opts = opts || {};
  let out = '';
  const input = { session_id: sid, hook_event_name: opts.event || 'PreToolUse', cwd: t.dir,
    tool_name: opts.mcp || 'mcp__unreal-mcp__call_tool',
    tool_input: opts.mcp ? (args || {}) : { toolset_name: opts.toolset || 'editor_toolset.toolsets.scene.SceneTools', tool_name: tool, arguments: args || {} } };
  await hook.run('claude', { cfg: opts.cfg || t.cfg, env: {}, stdout: { write: s => { out += s; } }, input });
  const h = out ? JSON.parse(out).hookSpecificOutput || {} : {};
  return { denied: h.permissionDecision === 'deny', reason: h.permissionDecisionReason || '', context: h.additionalContext || '' };
}
const post = (t, sid, tool, args, opts) => call(t, sid, tool, args, Object.assign({ event: 'PostToolUse' }, opts || {}));
const editor = t => t.store.readLock('Game~editor');

test('an ordinary editor call takes nothing; a level load holds the editor for the call and stamps the level', async () => {
  const t = setup();
  assert.ok(!(await call(t, 'A', 'get_current_level')).denied);
  assert.equal(editor(t), null);
  await call(t, 'A', 'load_level', { level_path: '/Game/L_Test' });
  const l = editor(t);
  assert.equal(l.by, 'hook-call');
  assert.equal(l.mode, 'hold');
  assert.equal(l.calls, 1);
  assert.equal(l.ttlMin, 5);
  await post(t, 'A', 'load_level', { level_path: '/Game/L_Test' });
  assert.equal(editor(t), null);
  const st = S.read(t.cfg, 'level');
  assert.equal(st.value, '/Game/L_Test');
  assert.equal(st.session, 'A');
  clean(t);
});

test('while chat A\'s call holds the editor, chat B waits - any call - and goes once it is done', async () => {
  const t = setup();
  await call(t, 'A', 'load_level', { level_path: '/Game/L' });
  const d = await call(t, 'B', 'get_current_level');
  assert.ok(d.denied, 'B is held behind A (denied after the short test wait)');
  assert.match(d.reason, /Game~editor/);
  const cfgB = t.load();
  cfgB.gateWaitSec = 20;
  const b = call(t, 'B', 'StartPIE', {}, { cfg: cfgB });
  await new Promise(r => setTimeout(r, 700));
  assert.ok(t.store.readWaiters('Game~editor').length, 'B queues as a waiter');
  await post(t, 'A', 'load_level', { level_path: '/Game/L' });
  assert.ok(!(await b).denied);
  assert.equal(editor(t).session, 'B', 'B now holds it for its PIE');
  clean(t);
});

test('a chat\'s own hold lets its calls through and is not dropped by them', async () => {
  const t = setup();
  const r = await client.acquire(t.cfg, t.store, 'editor', { mode: 'hold', session: 'A', chat: 'chat A', ownerPid: 0, env: {}, extra: { by: 'cli' } });
  assert.ok(r.ok);
  assert.ok(!(await call(t, 'A', 'load_level', { level_path: '/Game/L' })).denied);
  await post(t, 'A', 'load_level', { level_path: '/Game/L' });
  assert.equal(editor(t).by, 'cli', 'the real hold stays');
  const d = await call(t, 'B', 'save_assets', { asset_paths: [] });
  assert.ok(d.denied);
  assert.match(d.reason, /chat A/);
  clean(t);
});

test('save_assets with a list is not app-wide; with none it is', async () => {
  const t = setup();
  await call(t, 'A', 'save_assets', { asset_paths: ['/Game/A'] });
  assert.equal(editor(t), null);
  await call(t, 'A', 'save_assets', { asset_paths: [] });
  assert.equal(editor(t).by, 'hook-call');
  clean(t);
});

test('StartPIE keeps the call hold until StopPIE; a failed StartPIE frees it; calls are counted', async () => {
  const t = setup();
  await call(t, 'A', 'StartPIE');
  await post(t, 'A', 'StartPIE');
  assert.equal(editor(t).until, 'StopPIE');
  assert.equal(editor(t).ttlMin, 15);
  assert.ok((await call(t, 'B', 'get_current_level')).denied, 'mid-PIE another chat waits');
  await call(t, 'A', 'StopPIE');
  await post(t, 'A', 'StopPIE');
  assert.equal(editor(t), null);
  await call(t, 'A', 'StartPIE');
  await call(t, 'A', 'StartPIE', {}, { event: 'PostToolUseFailure' });
  assert.equal(editor(t), null);
  await call(t, 'A', 'load_level', { level_path: '/Game/A' });
  await call(t, 'A', 'reload_project_toolsets');
  assert.equal(editor(t).calls, 2, 'the overlay adds its own tools to the profile\'s');
  await post(t, 'A', 'load_level', { level_path: '/Game/A' });
  assert.equal(editor(t).calls, 1);
  await post(t, 'A', 'reload_project_toolsets');
  assert.equal(editor(t), null);
  clean(t);
});

test('a tool script that loads a level takes the call hold; Stop frees a forgotten one', async () => {
  const t = setup();
  await call(t, 'A', 'execute_tool_script', { script: 'def run():\n  execute_tool("x.SceneTools.get_current_level", "{}")\n  return {}' });
  assert.equal(editor(t), null);
  await call(t, 'A', 'execute_tool_script', { script: 'def run():\n  execute_tool("x.SceneTools.load_level", "{}")\n  return {}' });
  assert.equal(editor(t).by, 'hook-call');
  await hook.run('claude', { cfg: t.cfg, env: {}, stdout: { write() {} }, input: { session_id: 'A', hook_event_name: 'Stop', cwd: t.dir } });
  assert.equal(editor(t), null);
  clean(t);
});

test('before an app-wide call the model hears, once, that the build or the open level is another chat\'s', async () => {
  const t = setup();
  S.write(t.cfg, 'build', { session: 'B', chat: 'chat B' }, { cwd: t.dir });
  assert.equal((await call(t, 'A', 'get_current_level')).context, '', 'ordinary calls say nothing');
  const r = await call(t, 'A', 'StartPIE');
  assert.match(r.context, /Unreal Agent Hub, before this call: "build" is from chat B, \d\d:\d\d, not yours/);
  await call(t, 'A', 'StopPIE');
  await post(t, 'A', 'StopPIE');
  assert.equal((await call(t, 'A', 'StartPIE')).context, '', 'not repeated');
  clean(t);
});

// UE 5.9 renamed the toolsets (C++, PascalCase tools, camelCase arguments); the profile lists both generations.
const LEVEL59 = 'EditorToolset.LevelToolset';
const APP59 = 'EditorToolset.EditorAppToolset';
const PY59 = 'editor_toolset.toolsets.python_scripting.PythonScriptingTools';

test('UE 5.9: LoadLevel holds the editor for the call and stamps levelPath; ordinary 5.9 calls and SaveAsset take nothing', async () => {
  const t = setup();
  for (const [ts, tool, args] of [[LEVEL59, 'GetCurrentLevel', {}], ['EditorToolset.AssetToolset', 'SaveAsset', { assetPath: '/Game/A' }],
    [LEVEL59, 'SaveActor', { actor: { refPath: '/Game/L.L:PersistentLevel.A' } }], [APP59, 'IsPIERunning', {}]]) {
    assert.ok(!(await call(t, 'A', tool, args, { toolset: ts })).denied);
    assert.equal(editor(t), null, `${tool} is not app-wide`);
  }
  for (const meta of ['describe_toolsets', 'describe_tools', 'list_toolsets']) {
    assert.ok(!(await call(t, 'A', null, { toolset_names: ['EditorToolset.LevelToolset'] }, { mcp: `mcp__unreal-mcp__${meta}` })).denied);
    assert.equal(editor(t), null, `${meta} takes nothing`);
  }
  await call(t, 'A', 'LoadLevel', { levelPath: '/Game/L59', unsavedChangesPolicy: 'Fail' }, { toolset: LEVEL59 });
  assert.equal(editor(t).by, 'hook-call');
  assert.equal(editor(t).calls, 1);
  assert.ok((await call(t, 'B', 'GetCurrentLevel', {}, { toolset: LEVEL59 })).denied, 'another chat waits');
  await post(t, 'A', 'LoadLevel', { levelPath: '/Game/L59', unsavedChangesPolicy: 'Fail' }, { toolset: LEVEL59 });
  assert.equal(editor(t), null);
  assert.equal(S.read(t.cfg, 'level').value, '/Game/L59');
  await call(t, 'A', 'CreateLevel', { levelPath: '/Game/New59', bWorldPartition: false }, { toolset: LEVEL59 });
  assert.equal(editor(t).by, 'hook-call');
  await post(t, 'A', 'CreateLevel', { levelPath: '/Game/New59', bWorldPartition: false }, { toolset: LEVEL59 });
  assert.equal(editor(t), null);
  assert.equal(S.read(t.cfg, 'level').value, '/Game/New59', 'CreateLevel opens the new level');
  clean(t);
});

test('UE 5.9: StartPIE (Simulate too) holds until StopPIE; execute_python always holds for the call', async () => {
  const t = setup();
  await call(t, 'A', 'StartPIE', { options: { bSimulate: true } }, { toolset: APP59 });
  await post(t, 'A', 'StartPIE', { options: { bSimulate: true } }, { toolset: APP59 });
  assert.equal(editor(t).until, 'StopPIE');
  assert.ok((await call(t, 'B', 'GetCurrentLevel', {}, { toolset: LEVEL59 })).denied, 'mid-PIE another chat waits');
  await call(t, 'A', 'StopPIE', {}, { toolset: APP59 });
  await post(t, 'A', 'StopPIE', {}, { toolset: APP59 });
  assert.equal(editor(t), null);
  const py = { script: { content: 'import unreal\nreturn unreal.SystemLibrary.get_engine_version()' } };
  await call(t, 'A', 'execute_python', py, { toolset: PY59 });
  assert.equal(editor(t).by, 'hook-call', 'any Python script: it can do anything');
  assert.ok((await call(t, 'B', 'execute_python', py, { toolset: PY59 })).denied, 'another chat\'s script waits');
  await post(t, 'A', 'execute_python', py, { toolset: PY59 });
  assert.equal(editor(t), null);
  await call(t, 'A', 'execute_python', py, { toolset: PY59 });
  await call(t, 'A', 'execute_python', py, { toolset: PY59, event: 'PostToolUseFailure' });
  assert.equal(editor(t), null, 'a failed script frees it too');
  clean(t);
});

test('UE 5.9: quitting, level instance edits and source control that reloads the open level are app-wide', async () => {
  const t = setup();
  const li = { levelInstance: { refPath: '/Game/L.L:PersistentLevel.LI' } };
  for (const [ts, tool, args] of [[APP59, 'ExitEditor', { bDiscardUnsavedChanges: false }], [LEVEL59, 'EditLevelInstance', li],
    [LEVEL59, 'CommitLevelInstance', Object.assign({ bDiscard: false }, li)],
    ['SourceControl.SourceControlHelpers', 'Sync', {}], ['SourceControl.SourceControlHelpers', 'SwitchBranch', { branch: 'b' }],
    ['SourceControl.SourceControlHelpers', 'MergeBranch', { branch: 'b' }], ['SourceControl.SourceControlHelpers', 'Revert', { files: ['/Game/A'] }]]) {
    await call(t, 'A', tool, args, { toolset: ts });
    assert.equal((editor(t) || {}).by, 'hook-call', `${tool} takes the call hold`);
    await post(t, 'A', tool, args, { toolset: ts });
    assert.equal(editor(t), null, `${tool} done frees it`);
  }
  clean(t);
});

test('a held Blender holds the other chat\'s Blender calls; the editor is not involved', async () => {
  const t = setup();
  const opts = { mcp: 'mcp__blender__get_scene_info' };
  assert.ok(!(await call(t, 'B', null, {}, opts)).denied);
  const r = await client.acquire(t.cfg, t.store, 'blender', { mode: 'hold', session: 'A', chat: 'chat A', ownerPid: 0, env: {}, extra: { by: 'cli' } });
  assert.ok(!(await call(t, 'A', null, {}, opts)).denied, 'the holder passes');
  const d = await call(t, 'B', null, {}, opts);
  assert.ok(d.denied);
  assert.match(d.reason, /Game~blender.*chat A/);
  client.release(t.cfg, t.store, r.key, r.token, 'test');
  assert.ok(!(await call(t, 'B', null, {}, opts)).denied);
  assert.equal(editor(t), null);
  clean(t);
});

test('a call hold is not "a restart under way" for the app watch', async () => {
  const t = setup();
  const W = require('../lib/watch.cjs');
  await call(t, 'A', 'load_level', { level_path: '/Game/L' });
  const w = { busyKeys: ['Game~editor'], project: 'Game' };
  assert.equal(W.restartPending(t.cfg, t.store, w), null);
  await post(t, 'A', 'load_level', { level_path: '/Game/L' });
  await client.acquire(t.cfg, t.store, 'editor', { mode: 'hold', session: 'A', ownerPid: 0, env: {}, extra: { by: 'cli' } });
  assert.match(W.restartPending(t.cfg, t.store, w) || '', /editor/, 'the same chat\'s real hold still is');
  clean(t);
});

test('stamps: none, mine, another chat\'s, changed files; `hub whose --require` exits 3', () => {
  const t = setup();
  const bin = path.join(t.dir, 'Binaries');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'Game-a.dll'), 'one');
  assert.equal(S.check(t.cfg, 'build', { session: 'A' }).known, false);
  const rec = S.write(t.cfg, 'build', { session: 'A', chat: 'chat A' }, { files: ['Binaries/Game-*.dll'], cwd: t.dir, note: 'Development' });
  assert.deepEqual(rec.files.map(f => f.path), ['Binaries/Game-a.dll']);
  assert.equal(rec.key, 'Game~build');
  assert.equal(S.check(t.cfg, 'build', { session: 'A' }).mine, true);
  const other = S.check(t.cfg, 'build', { session: 'B' });
  assert.equal(other.mine, false);
  assert.match(say(other.m), /"build" is from chat A, \d\d:\d\d, not yours/);
  fs.writeFileSync(path.join(bin, 'Game-a.dll'), 'a longer build');
  const ch = S.check(t.cfg, 'build', { session: 'A' });
  assert.equal(ch.changed, true, 'made outside the stamping step');
  assert.match(say(ch.m), /changed after chat A stamped it/);

  const env = Object.assign({}, process.env, { UAH_HOME: t.home, UAH_LANG: 'en', CLAUDE_CODE_SESSION_ID: 'B', UAH_CHAT: 'chat B' });
  const hub = args => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'hub.cjs'), ...args], { cwd: t.dir, env, encoding: 'utf8' });
  const st = hub(['stamp', 'build', '--files', 'Binaries/Game-*.dll']);
  assert.equal(st.status, 0, st.stderr);
  assert.match(st.stdout, /stamped "build": 1 files/);
  assert.equal(hub(['whose', 'build', '--require']).status, 0, 'B stamped it: its own');
  const env2 = Object.assign({}, env, { CLAUDE_CODE_SESSION_ID: 'A' });
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'hub.cjs'), 'whose', 'build', '--require'], { cwd: t.dir, env: env2, encoding: 'utf8' });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /from chat B.*not yours.*--require/);
  assert.equal(spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'hub.cjs'), 'whose', 'build'], { cwd: t.dir, env: env2, encoding: 'utf8' }).status, 0, 'without --require only a line');
  clean(t);
});

// `calls.only` (docs/PROFILES.md "calls"): a gate for its listed calls alone. A Live Coding compile takes `cpp` like a
// build; the editor's other calls do not wait for someone else's build.
function setupOnly(only) {
  const home = tempHome({ id: 'm1', lang: 'en' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uah-calls-only-'));
  fs.writeFileSync(path.join(dir, 'Game.uproject'), '{}');
  fs.writeFileSync(path.join(dir, '.unreal-agent-hub.json'), JSON.stringify({
    project: 'Game', profile: 'unreal',
    resources: [{ id: 'editor', ttlMin: 30 }, { id: 'cpp', ttlMin: 60 }],
    gates: [
      { tools: '^mcp__unreal-mcp__', resource: 'editor', mode: 'wait', calls: true },
      { tools: '^mcp__unreal-mcp__', resource: 'cpp', mode: 'wait',
        calls: Object.assign({ inherit: false, ttlMin: 30, tools: ['CompileLiveCoding'] }, only ? { only: true } : {}) },
    ],
    watch: false,
  }));
  const load = () => { const c = C.load({ env: { UAH_HOME: home }, cwd: dir }); c.gateWaitSec = 0.3; return c; };
  const cfg = load();
  return { home, dir, cfg, load, store: new Store(cfg.stateDir, { machine: 'm1' }) };
}
const cpp = t => t.store.readLock('Game~cpp');
const LC = { toolset: 'LiveCodingToolset' };

test('calls.only: under another chat\'s cpp hold the editor\'s other calls pass; CompileLiveCoding waits, then takes cpp', async () => {
  const t = setupOnly(true);
  const r = await client.acquire(t.cfg, t.store, 'cpp', { mode: 'hold', session: 'B', chat: 'chat B', ownerPid: 0, env: {}, extra: { by: 'cli' } });
  assert.ok(r.ok);
  const t0 = Date.now();
  assert.ok(!(await call(t, 'A', null, {}, { mcp: 'mcp__unreal-mcp__list_toolsets' })).denied, 'list_toolsets passes');
  assert.ok(!(await call(t, 'A', 'GetProperties', { objectPath: '/Game/X' }, { toolset: 'ObjectToolset' })).denied, 'an ordinary call_tool passes');
  assert.ok(Date.now() - t0 < 250, 'and neither waited for the cpp hold');
  assert.equal(cpp(t).by, 'cli', 'nothing took or touched cpp');
  const d = await call(t, 'A', 'CompileLiveCoding', {}, LC);
  assert.ok(d.denied, 'Live Coding waits for chat B\'s build');
  assert.match(d.reason, /Game~cpp/);
  client.release(t.cfg, t.store, 'Game~cpp', r.lock.token, 'test');
  assert.ok(!(await call(t, 'A', 'CompileLiveCoding', {}, LC)).denied);
  assert.equal(cpp(t).by, 'hook-call');
  assert.equal(cpp(t).session, 'A');
  assert.equal(cpp(t).ttlMin, 30);
  assert.ok(!(await call(t, 'B', null, {}, { mcp: 'mcp__unreal-mcp__list_toolsets' })).denied, 'B\'s ordinary calls pass A\'s compile');
  assert.ok((await call(t, 'B', 'CompileLiveCoding', {}, LC)).denied, 'B\'s compile waits for A\'s');
  assert.equal(t.store.readLock('Game~editor'), null, 'the editor is not held by a compile');
  await post(t, 'A', 'CompileLiveCoding', {}, LC);
  assert.equal(cpp(t), null);
  clean(t);
});

test('without calls.only every call of the gate still waits for a held cpp (the old behaviour)', async () => {
  const t = setupOnly(false);
  const r = await client.acquire(t.cfg, t.store, 'cpp', { mode: 'hold', session: 'B', chat: 'chat B', ownerPid: 0, env: {}, extra: { by: 'cli' } });
  assert.ok(r.ok);
  const d = await call(t, 'A', null, {}, { mcp: 'mcp__unreal-mcp__list_toolsets' });
  assert.ok(d.denied);
  assert.match(d.reason, /Game~cpp/);
  clean(t);
});

test('calls.only: under a held cpp other chats\' IsLiveCodingReady and describe_tools pass; nobody queues on cpp', async () => {
  const t = setupOnly(true);
  t.cfg.gateWaitSec = 20; // a call that waited would hang here: the build below is never released
  const r = await client.acquire(t.cfg, t.store, 'cpp', { mode: 'hold', session: 'B', chat: 'chat B', ownerPid: 0, env: {}, extra: { by: 'cli' } });
  assert.ok(r.ok);
  const t0 = Date.now();
  assert.ok(!(await call(t, 'A', 'IsLiveCodingReady', {}, LC)).denied, 'IsLiveCodingReady passes');
  assert.ok(!(await call(t, 'A', null, { toolset_names: ['LiveCodingToolset'] }, { mcp: 'mcp__unreal-mcp__describe_tools' })).denied, 'describe_tools passes');
  assert.ok(Date.now() - t0 < 5000, 'neither waited');
  assert.equal(t.store.readWaiters('Game~cpp').length, 0, 'the cpp queue is empty');
  assert.equal(cpp(t).by, 'cli', 'the build hold is untouched');
  clean(t);
});

test('calls.only is the gate\'s own: never inherited from the profile\'s calls', () => {
  const calls = require('../lib/calls.cjs');
  const profile = { calls: { only: true, tools: ['LoadLevel'] } };
  assert.equal(calls.defOf({ calls: true }, profile).only, false, 'calls: true');
  assert.equal(calls.defOf({ calls: { tools: ['StartPIE'] } }, profile).only, false, 'an object that inherits');
  const own = calls.defOf({ calls: { only: true, tools: ['CompileLiveCoding'] } }, profile);
  assert.equal(own.only, true, 'its own only');
  assert.deepEqual(own.tools.map(e => e.tool), ['LoadLevel', 'CompileLiveCoding']);
  assert.equal(calls.onlyMisses(calls.defOf({ calls: true }, profile), { tail: 'GetCurrentLevel', args: {} }), false,
    'a gate without its own only lets nothing by');
  assert.equal(calls.onlyMisses(own, { tail: 'GetCurrentLevel', args: {} }), true);
  assert.equal(calls.onlyMisses(own, { tail: 'CompileLiveCoding', args: {} }), false);
});

test('calls.only on a node: only the listed calls take the machine through the hub', async () => {
  const tc = require('../lib/transport/client.cjs');
  const nodeAgent = require('../lib/node-agent.cjs');
  const home = tempHome({ id: 'n1', lang: 'en' });
  const cfg = { id: 'n1', gateWaitSec: 1, stateDir: path.join(home, 'state'), share: {} };
  fs.mkdirSync(cfg.stateDir, { recursive: true });
  const gate = { tools: '^mcp__unreal-mcp__', resource: '@machine', mode: 'wait',
    calls: { inherit: false, only: true, tools: ['CompileLiveCoding'] } };
  const out = { allow: () => 'allow', deny: () => 'deny', context: () => '' };
  const posted = [];
  const orig = tc.post;
  tc.post = async (c, url) => { posted.push(url); return { ok: true }; };
  try {
    const ev = tool => ({ event: 'PreToolUse', session: 'A', tool: 'mcp__unreal-mcp__call_tool',
      toolInput: { toolset_name: 'LiveCodingToolset', tool_name: tool, arguments: {} } });
    assert.equal(await nodeAgent.onHook(cfg, { gates: [gate] }, ev('IsLiveCodingReady'), {}, out, x => x), 'allow');
    assert.deepEqual(posted, ['/api/node/event'], 'another call only reports the chat');
    posted.length = 0;
    assert.equal(await nodeAgent.onHook(cfg, { gates: [gate] }, ev('CompileLiveCoding'), {}, out, x => x), 'allow');
    assert.deepEqual(posted, ['/api/node/hold'], 'the compile takes the machine');
    posted.length = 0;
    const plain = Object.assign({}, gate, { calls: { inherit: false, tools: ['CompileLiveCoding'] } });
    await nodeAgent.onHook(cfg, { gates: [plain] }, ev('IsLiveCodingReady'), {}, out, x => x);
    assert.deepEqual(posted, ['/api/node/hold'], 'without only every call does, as before');
  } finally { tc.post = orig; rm(home); }
});
