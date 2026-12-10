import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { json5Language } from 'codemirror-json5';
import { geoAssets, geoTags } from '../app/geo-assets.mjs';
import { regexpErrors } from '../app/xray-regexp.mjs';
import { inspectConfig } from '../app/config.mjs';
import { suggestXrayValues, xrayRegexps, xrayValues } from '../src/xray-assist.mjs';
import { xrayCompletion, xrayLinter } from '../src/xray-editor.mjs';

const outTag = ['routing', 'rules', 0, 'outboundTag'];
const domain = ['routing', 'rules', 0, 'domain', 0];

test('Xray values depend on the field, its settings and tags in the current draft', () => {
  const config = { outbounds: [{ tag: 'direct' }, { tag: 'proxy' }], routing: { balancers: [{ tag: 'pool' }] } };
  assert.deepEqual(xrayValues(outTag, config), ['direct', 'proxy']);
  config.outbounds[0].tag = 'renamed';
  assert.deepEqual(xrayValues(outTag, config), ['renamed', 'proxy']);
  assert.deepEqual(xrayValues(['routing', 'rules', 1, 'balancerTag'], config), ['pool']);
  assert.deepEqual(xrayValues(['routing', 'domainStrategy'], config), ['AsIs', 'IPIfNonMatch', 'IPOnDemand']);
  assert.deepEqual(xrayValues(['outbounds', 1, 'streamSettings', 'sockopt', 'domainStrategy'], config).includes('UseIPv6'), true);
  assert.deepEqual(xrayValues(['unrelated', 'domainStrategy'], config), []);
});

test('editor completes a JSON5 value in context and keeps the surrounding comment', async () => {
  const complete = xrayCompletion('json5', () => ({}));
  const doc = "{outbounds: [{tag: 'direct'}], routing: {rules: [{outboundTag: 'di' /* keep */}]}}";
  const state = EditorState.create({ doc, extensions: [json5Language] });
  const pos = doc.indexOf("'di'") + 3;
  const result = await complete(new CompletionContext(state, pos, false));
  assert.deepEqual(result.options.map(option => option.label), ['direct']);
  const option = result.options[0];
  const view = { dispatch(spec) { this.state = state.update(spec).state; } };
  option.apply(view, option, result.from, result.to);
  assert.match(view.state.doc.toString(), /outboundTag: "direct" \/\* keep \*\//);
  const inComment = new CompletionContext(state, doc.indexOf('keep') + 1, true);
  assert.equal(await complete(inComment), null);
});

test('GeoSite, inverted GeoIP and external assets complete from the requested index', async () => {
  const requests = [];
  const geo = { async load(file) {
    requests.push(file);
    return file ? ['custom', 'ru'] : ['custom.dat'];
  } };
  assert.deepEqual(await suggestXrayValues(domain, {}, geo, 'geosite:c'), ['geosite:custom']);
  assert.deepEqual(await suggestXrayValues(domain, {}, geo, 'ext:cus'), ['ext:custom.dat:']);
  assert.deepEqual(await suggestXrayValues(domain, {}, geo, 'ext:custom.dat:r'), ['ext:custom.dat:ru']);
  assert.deepEqual(await suggestXrayValues(['dns', 'servers', 0, 'expectedIPs', 0], {}, geo, 'geoip:!r'), ['geoip:!ru']);
  assert.deepEqual(requests, ['geosite.dat', undefined, 'custom.dat', 'geoip.dat']);
});

test('regex diagnostics follow Xray semantics and point at the relevant JSON5 and YAML values', async () => {
  const doc = `{
    remark: 'regexp:(?=literal)',
    outbounds: [{tag: 'direct'}],
    routing: {rules: [/* example */ {domain: ['regexp:(?i)ok', 'regexp:(?=bad)'], attrs: { ':path': '(' }}]},
    dns: { hosts: {'regexp:[': '1.2.3.4'} },
  }`;
  const patterns = xrayRegexps(inspectConfig('json5', doc));
  assert.deepEqual(patterns.map(item => item.pattern), ['(?i)ok', '(?=bad)', '(', '[']);
  assert.deepEqual(regexpErrors(['(?<name>valid)', '\\p{Greek}', '\\Q\\C\\E']), ['', '', '']);
  assert.ok(regexpErrors(['\\C', '\\u1234', '(x)\\1']).every(Boolean));
  const previous = globalThis.window;
  globalThis.window = { panel: { regexpErrors } };
  try {
    const state = EditorState.create({ doc, extensions: [json5Language] });
    const errors = await xrayLinter('json5', () => ({}))({ state });
    assert.deepEqual(errors.map(({ from, to }) => state.sliceDoc(from, to)),
      ["'regexp:(?=bad)'", "'('", "'regexp:['"]);
    const yaml = 'routing:\n  rules:\n    - domain:\n        - "regexp:[" # kept';
    const yamlState = EditorState.create({ doc: yaml });
    const yamlErrors = await xrayLinter('yaml', () => ({}))({ state: yamlState });
    assert.deepEqual(yamlErrors.map(({ from, to }) => yamlState.sliceDoc(from, to)), ['"regexp:["']);
  } finally { globalThis.window = previous; }
});

const entry = tag => {
  const value = Buffer.from(tag);
  return Buffer.concat([Buffer.from([10, value.length + 4, 10, value.length]), value, Buffer.from([18, 0])]);
};

test('geodata index handles binary transport, cache refresh, and separation between servers', async () => {
  assert.deepEqual(geoTags(Buffer.concat([entry('Ru'), entry('PRIVATE'), entry('RU')])), ['private', 'ru']);
  assert.throws(() => geoTags(Buffer.from([10, 4, 10, 4, 1])));
  const directory = await mkdtemp(join(tmpdir(), 'xvei-geo-test-'));
  // Unknown length-delimited protobuf field with a 65 MiB payload.
  const padding = Buffer.alloc(65 * 1024 * 1024 + 5);
  padding.set([26, 128, 128, 192, 32]);
  let contents = Buffer.concat([entry('First'), padding]);
  let downloads = 0;
  const session = { observed: 'fixture-key', client: { exec(command, callback) {
    const stream = new EventEmitter();
    stream.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
    stream.end = () => queueMicrotask(() => {
      if (command.includes("'hash' 'custom.dat'")) {
        stream.emit('data', Buffer.from(createHash('sha256').update(contents).digest('hex') + '\n'));
      } else {
        assert.match(command, /'read' 'custom.dat'/);
        downloads++;
        stream.emit('data', contents);
      }
      stream.emit('close', 0);
    });
    callback(null, stream);
  } } };
  const service = { kind: 'xray', runtime: 'systemd', bin: '/usr/bin/xray', workingDir: '/', target: 'xray.service', id: 'unit:xray.service' };
  try {
    const request = profile => geoAssets(session, service, directory, profile, 'custom.dat');
    assert.deepEqual(await request('server-a'), ['first']);
    assert.deepEqual(await request('server-a'), ['first']);
    assert.equal(downloads, 1);
    contents = entry('Second');
    assert.deepEqual(await request('server-a'), ['second']);
    assert.deepEqual(await request('server-b'), ['second']);
    assert.equal(downloads, 3);
    assert.deepEqual(await geoAssets(session, service, directory, 'server-a', '../escape.dat'), []);
    assert.equal((await readdir(directory)).length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
