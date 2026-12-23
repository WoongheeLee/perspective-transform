'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const HeaderRule = require('./header-rule');
const Dewarp = require('../dewarp');

function sheet(yAt) {
    const width = 640,
        height = 870;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let x = 40; x < 600; x++) {
        const y = yAt(x);
        if (y == null) continue;
        const start = 4 * (Math.round(y) * width + x);
        data.fill(20, start, start + 8);
    }
    return { width, height, data };
}

const curved = () => sheet((x) => 55 + 14 * Math.sin((x - 40) / 175));

test('only a long, bent header adds a guide and a second pass is stable', () => {
    const page = curved();
    const original = [];
    const trial = HeaderRule.refine(page, original);
    assert.equal(trial.why, 'refine');
    assert.equal(trial.lines.length, 1);
    assert.equal(original.length, 0);
    assert.ok(Dewarp.valid(trial.lines, page.width, page.height));
    const next = HeaderRule.refine(page, trial.lines);
    assert.equal(next.lines, trial.lines);
});

test('missing, short, straight or low rules preserve the existing guides', () => {
    const lines = [];
    for (const yAt of [() => null, (x) => (x < 200 ? 47 + x / 15 : null), () => 55, (x) => 225 + x / 10]) {
        assert.equal(HeaderRule.refine(sheet(yAt), lines).lines, lines);
    }
});

test('a rule that crosses a manual guide cannot move that guide', () => {
    const lines = [
        Dewarp.guide([
            { x: 40, y: 62 },
            { x: 320, y: 62 },
            { x: 600, y: 62 },
        ]),
    ];
    const trial = HeaderRule.refine(curved(), lines);
    assert.equal(trial.why, 'blocked');
    assert.equal(trial.lines, lines);
});
