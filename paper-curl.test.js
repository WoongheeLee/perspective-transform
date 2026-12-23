'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Curl = require('./paper-curl');
const Dewarp = require('./dewarp');

function sheet(paint, width = 600, height = 800) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const i = 4 * (x + width * y);
            data[i] = data[i + 1] = data[i + 2] = paint(x, y);
            data[i + 3] = 255;
        }
    return { width, height, data };
}

// A blank page with one corner curled under a second sheet, without printed ink.
const curled = () =>
    sheet((x, y) => {
        const s = x - y;
        const top = 42 + 0.00077 * Math.max(0, 225 - s) ** 2;
        const side = 76 + 0.00067 * Math.max(0, 230 + s) ** 2;
        const p = s < -45 ? side - s : s > 99 ? top + s : 168 - 0.11 * s;
        if (x + y > p) return 202;
        return s > -45 && s < 99 && x + y < p - 1 ? 106 : 7;
    });

test('flat or featureless paper does not imply curl', () => {
    assert.equal(Curl.detect(sheet(() => 211)), null);
    assert.equal(Curl.detect(sheet((x, y) => (x >= 64 && y >= 40 ? 224 : 8))), null);
});

test('visible page edges alone support a non-folding correction', () => {
    const image = curled(),
        fit = Curl.detect(image);
    assert.ok(fit);
    assert.equal(fit.missing, false);
    assert.ok(fit.minJacobian > 0);
    const before = structuredClone(image);
    Curl.apply(image, fit, 0, true);
    assert.deepEqual(image.data, before.data);
    Curl.apply(image, fit, 0.85, false);
    assert.ok(image.data.some((x, i) => x !== before.data[i]));
    assert.deepEqual(image.data.slice(-600 * 300 * 4), before.data.slice(-600 * 300 * 4));
    assert.equal(Curl.detect(image, fit.anchors.slice().reverse()), null);
});

test('curl stays on the chosen corner through quarter turns', () => {
    function rotate({ data, width: w, height: h }) {
        return sheet((x, y) => data[4 * ((h - 1 - x) * w + y)], h, w);
    }
    let source = curled();
    const fit = Curl.detect(source);
    assert.ok(fit);
    let expected = Curl.apply(structuredClone(source), fit, 0.9);
    for (let n = 1; n < 4; n++) {
        expected = rotate(expected);
        source = rotate(source);
        const result = Curl.apply(structuredClone(source), fit, 0.9, true, n);
        assert.deepEqual(result.data, expected.data);
    }
});

test('whitened outside region does not create a black band in shadowed paper', () => {
    const photo = sheet((x, y) => (x < 110 ? 255 : x === 118 ? 20 : 104), 260, 166);
    Dewarp.scan(photo, true);
    assert.ok(photo.data[4 * (111 + 260 * 50)] > 245);
    assert.ok(photo.data[4 * (118 + 260 * 50)] < 70);
});
