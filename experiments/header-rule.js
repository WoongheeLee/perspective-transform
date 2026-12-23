'use strict';

// Optional experiment for a thin, isolated rule near the top of the page.
const HeaderRule = (() => {
    const D = typeof module === 'undefined' ? Dewarp : require('../dewarp.js');
    // Match a long thin printed rule. Work on the raw perspective-adjusted preview.
    function ruleCandidates({ w, h, pixels }) {
        const step = Math.max(5, Math.round(w / 105)),
            end = Math.round(0.11 * h);
        const dy = Math.max(4, Math.round(w * 0.0045));
        if (end + dy + 2 > pixels.length / w || end <= dy + 1) return null;
        const runs = [];
        let last = [];
        for (let x = step; x < w - step; x += step) {
            const half = Math.floor(step / 2),
                gray = new Float32Array(end + dy + 2);
            for (let y = 0; y < gray.length; y++) {
                for (let j = x - half; j <= x + half; j++) gray[y] += pixels[y * w + j];
                gray[y] /= 2 * half + 1;
            }
            const options = [];
            for (let y = Math.max(dy + 1, Math.round(h * 0.019)); y < end; y++) {
                if (gray[y] > gray[y + 1] || gray[y] >= gray[y - 1]) continue;
                const light = Math.min(
                    (gray[y - dy] + gray[y - dy - 1]) / 2,
                    (gray[y + dy] + gray[y + dy + 1]) / 2
                );
                const depth = light - gray[y];
                if (depth < Math.max(16, light * 0.19)) continue;
                let m = 0,
                    sy = 0;
                for (let j = 1 - dy; j < dy; j++) {
                    const d = Math.max(0, light - gray[y + j] - 0.1 * depth);
                    m += d;
                    sy += d * j;
                }
                if (m / depth > dy * 0.82) continue;
                const yy = y + sy / m;
                let best = null;
                for (const prev of last) {
                    if (Math.abs(prev.y - yy) > 0.19 * step + 1.5) continue;
                    if (!best || prev.n > best.n) best = prev;
                }
                const item = { x, y: yy, n: best ? best.n + 1 : 1, prev: best };
                options.push(item);
                if (item.n * step > w * 0.4) runs.push(item);
            }
            last = options;
        }
        if (!runs.length) return null;
        const run = [];
        let cursor = runs.reduce((best, item) => (item.n > best.n ? item : best));
        for (; cursor; cursor = cursor.prev) run.push({ x: cursor.x, y: cursor.y });
        return run.reverse();
    }
    function refineRule(d) {
        const { w, h, lines } = d;
        const path = ruleCandidates(d);
        if (!path) return { lines, why: 'no candidate' };
        const map = D.columnMap(lines, w, h, w, h);
        const z = path.map((p) => {
            const arr = map(p.x);
            if (!arr) return p.y;
            let y = 0;
            while (y < h - 2 && arr[y + 1] < p.y) y++;
            return y + (p.y - arr[y]) / (arr[y + 1] - arr[y]);
        });
        const range = Math.max(...z) - Math.min(...z);
        if (range < w * 0.0038) return { lines, why: 'already horizontal' };
        // 중앙부를 가로지르는 다른 획이 보이면 이 선이 페이지 전체의 기울기를 나타낸다고 보기 어렵다.
        let overlaps = 0;
        const inset = Math.ceil(path.length * 0.13);
        for (const p of path.slice(inset, -inset)) {
            const radius = Math.max(2, Math.round(w / 260));
            let hits = 0;
            for (let x = p.x - radius; x < p.x + radius; x++)
                for (const sign of [-1, 1]) {
                    const idx = Math.round(p.y) * w + x;
                    const a = d.pixels[idx + sign * radius * w],
                        b = d.pixels[idx + sign * Math.round(radius * 1.5) * w],
                        c = d.pixels[idx + sign * 2 * radius * w];
                    if (Math.min(a, b, c) < 0.79 * Math.max(a, b, c)) hits++;
                }
            if (hits >= radius * 0.6) overlaps++;
        }
        if (overlaps >= 2) return { lines, why: 'overlap' };
        const nonlinear = [];
        for (let i = 1; i < path.length - 1; i++)
            nonlinear.push(Math.abs(path[i - 1].y - 2 * path[i].y + path[i + 1].y));
        if (nonlinear.some((d) => d > 2.2)) return { lines, why: 'unstable' };
        const points = path.map((p, i) =>
            i === 0 || i === path.length - 1
                ? p
                : { x: p.x, y: 0.22 * path[i - 1].y + 0.56 * p.y + 0.22 * path[i + 1].y }
        );
        const ridge = D.guide(points, true);
        const next = [ridge, ...lines];
        if (!D.valid(next, w, h, 6)) return { lines, why: 'blocked' };
        return { lines: next, why: 'refine', ridge };
    }
    function refine({ width: w, height: h, data }, lines) {
        if (w < 64 || h < 64) return { lines, why: 'no candidate' };
        const margin = Math.max(16, Math.ceil(w * 0.009) + 3);
        const pixels = new Uint8Array(w * Math.min(h, Math.ceil(0.11 * h) + margin));
        for (let i = 0; i < pixels.length; i++)
            pixels[i] = (77 * data[4 * i] + 150 * data[4 * i + 1] + 29 * data[4 * i + 2]) >> 8;
        return refineRule({ w, h, pixels, lines });
    }
    return { refine };
})();
if (typeof module !== 'undefined') module.exports = HeaderRule;
