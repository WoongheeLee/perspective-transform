'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { buildOffline } = require('./build-offline.cjs');

test('the offline page contains the application in dependency order with no remote code', () => {
    const html = buildOffline();
    assert.match(html, /Content-Security-Policy.+default-src 'none'/);
    assert.doesNotMatch(html, /<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=|docs\.opencv\.org/i);
    let offset = 0;
    for (const file of ['styles.css', 'paper-curl.js', 'dewarp.js', 'script.js', 'curl-editor.js']) {
        const code = readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
        const start = html.indexOf(code, offset);
        assert.ok(start >= offset, file);
        offset = start + code.length;
    }
});

test('the header trial runs after the editor only when explicitly requested', () => {
    assert.doesNotMatch(buildOffline(), /HeaderRule|ruleBtn/);
    const trial = buildOffline({ headerRule: true });
    assert.ok(trial.indexOf('const HeaderRule =') > trial.indexOf('function paint()'));
    assert.ok(trial.indexOf('HeaderRule.refine(flat, lines)') > trial.indexOf('const HeaderRule ='));
    assert.doesNotMatch(trial, /<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=|docs\.opencv\.org/i);
});
