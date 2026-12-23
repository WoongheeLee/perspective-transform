// 왼쪽 위가 말린 종이의 국소 보정. 기준 좌표는 사진 폭을 3000으로 정규화한다.
// t=x-y 방향으로 전진하면서 p=x+y 축에서 밝기가 뛰는 경계를 추적한다.
const PaperCurl = (() => {
    const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
    function sample(buf, u, v, w, h, out) {
        if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) return out;
        const x = Math.floor(u),
            y = Math.floor(v),
            k = x + w * y,
            a = u - x,
            b = v - y;
        return (1 - b) * ((1 - a) * buf[k] + a * buf[k + 1]) + b * ((1 - a) * buf[k + w] + a * buf[k + w + 1]);
    }
    function lerp(knots, u) {
        let i = 1;
        while (i < knots.length - 1 && knots[i][0] < u) i++;
        const [x0, y0] = knots[i - 1],
            [x1, y1] = knots[i];
        return y0 + ((u - x0) * (y1 - y0)) / (x1 - x0);
    }
    function uv(x, y) {
        return [x - y, x + y];
    }
    function xy(t, p) {
        return [(p + t) / 2, (p - t) / 2];
    }
    function outline(gray, w, h, anchors) {
        const scale = w / 3000;
        const broad = !anchors;
        const knots = anchors?.map(([x, y]) => uv(x, y));
        const [S, dp, span] = broad ? [10, 4, 610] : [8, 2, 160];
        const t0 = broad ? -Math.min(1650, Math.round((h / scale) * 0.61)) : knots[0][0];
        const t1 = broad ? 1650 : knots.at(-1)[0],
            m = Math.round((t1 - t0) / S) + 1;
        const values = [],
            starts = [],
            score = [],
            prev = [];
        let cost = [];
        for (let i = 0; i < m; i++) {
            const t = t0 + ((t1 - t0) * i) / (m - 1),
                est = broad ? span + Math.abs(t) : lerp(knots, t);
            const start = Math.round(est / dp) * dp - span;
            starts.push(start);
            const boundary = broad ? 0 : Math.min(...knots.map(([q]) => Math.abs(t - q)));
            const sigma = Math.min(98, 24 + 0.21 * boundary);
            const next = [],
                back = [],
                power = [];
            for (let j = 0; j <= (2 * span) / dp; j++) {
                const p = start + j * dp,
                    [x, y] = xy(t, p);
                const get = (r, k = 0) => sample(gray, (x + r + k) * scale, (y + r - k) * scale, w, h, 0);
                const a = (get(-2.1) + get(-3, -1.5) + get(-2, 1.5)) / 3;
                const b = (get(2.1) + get(3, -1.5) + get(2, 1.5)) / 3;
                const before = (get(-10) + get(-8, -3) + get(-8, 3)) / 3;
                const after = (get(10) + get(8, -3) + get(8, 3)) / 3;
                const inner = clamp((b - a) / (Math.max(25, b) + 10), 0, 1);
                const outer = clamp((after - before) / (Math.max(35, after) + 10), -0.4, 1);
                const quality = 1.5 * inner + 0.75 * outer;
                power.push(quality);
                let best = 0,
                    index = 0;
                if (i) {
                    best = -1e10;
                    const center = Math.round((p - starts[i - 1]) / dp),
                        r = broad ? 3 : 5;
                    for (let k = Math.max(0, center - r); k <= Math.min(cost.length - 1, center + r); k++) {
                        const delta = (k - center) * dp;
                        const val = cost[k] - 0.16 * (delta / S) ** 2;
                        if (val > best) {
                            best = val;
                            index = k;
                        }
                    }
                }
                const penalty = broad
                    ? 0.12 * ((p - Math.abs(t)) / (span * 2))
                    : 0.34 * ((p - est) / sigma) ** 2;
                next.push(best + (x <= 3 || y <= 3 ? -4 : quality) - penalty);
                back.push(index);
            }
            cost = next;
            prev.push(back);
            score.push(power);
        }
        let index = cost.indexOf(Math.max(...cost));
        for (let i = m - 1; i >= 0; i--) {
            const t = t0 + ((t1 - t0) * i) / (m - 1),
                p = starts[i] + index * dp;
            values.push([t, p, score[i][index]]);
            index = prev[i][index];
        }
        return values.reverse();
    }

    // 바깥쪽이 어두운 두 변 사이에서 다른 종이가 겹쳐진 구간을 찾는다.
    function detectCorner(gray, w, h) {
        const scale = w / 3000;
        const raw = outline(gray, w, h),
            side = raw.map(([t, p, v]) => {
                const [x, y] = xy(t, p);
                let outer = 0;
                for (let dx of [12, 20, 32])
                    outer += sample(gray, (x - dx) * scale, (y - dx) * scale, w, h, 0) / 3;
                return [t, p, v, outer];
            });
        const groups = [];
        let group = null;
        for (const row of side) {
            if (row[3] > 48) {
                if (!group || row[0] - group.at(-1)[0] > 105) {
                    group = [];
                    groups.push(group);
                }
                group.push(row);
            }
        }
        const g = groups
            .filter((g) => g.length >= 16 && g[0][0] < 150 && g.at(-1)[0] > -150)
            .sort((a, b) => b.length - a.length)[0];
        if (!g) return null;
        const start = side.find((p) => p[2] > 1.15 && p[3] < 48 && p[0] < -450 && p[0] + p[1] > 49);
        if (!start) return null;
        const good = side.filter((p) => p[2] > 1.15 && p[3] < 48 && p[0] > g.at(-1)[0] + 45);
        const missing = good.length < 30;
        const end = missing ? g.at(-1) : good.at(-1);
        const turnL = g[0][0] - 22,
            turnT = missing ? Math.min(end[0] - 80, kernel(raw, 0, 35) - 240) : g.at(-1)[0] - 28;
        const anchors = [start[0], turnL, turnT, end[0]].map((t) => xy(t, kernel(raw, t, 36)));
        if (missing) {
            const q = Math.max(180, Math.min(585, turnT)),
                p = kernel(raw, q, 32);
            anchors[2] = xy(q, p);
            anchors[3] = [p - 6, 8];
        }
        return { anchors, missing };
    }
    function smoothPath(points, anchors, missing) {
        const l = anchors[1][0] - anchors[1][1],
            r = anchors[2][0] - anchors[2][1];
        const q = points.map(([t, p, wt]) => [t, kernel(points, t, t >= l && t < r ? 35 : 22), wt]);
        // 잘린 윗변 부근에서는 진한 글자 획을 바깥 윤곽으로 오인하기 쉽다.
        // 마지막 두 점은 직선으로 연결하고 가림 경계에 작은 여유를 둔다.
        const end = anchors[3][0] - anchors[3][1],
            last = anchors[3][0] + anchors[3][1];
        const upper = kernel(q, r, 39);
        return q.map(([t, p, wt]) => {
            if (missing && t > r) return [t, upper + ((last - upper) * (t - r)) / (end - r) - 9, wt];
            const edge = t < l || t > r ? kernel(points, t, 22) : kernel(q, t, 39);
            const buffer = missing ? 9 * clamp((t - l) / (r - l), 0, 1) : 0;
            return [t, edge - buffer, wt];
        });
    }
    function linefit(points) {
        const mean = (arr) => arr.reduce((a, b) => a + b) / arr.length;
        const midx = mean(points.map((p) => p[0])),
            midy = mean(points.map((p) => p[1]));
        const slope =
            mean(points.map(([x, y]) => (x - midx) * (y - midy))) / mean(points.map(([x]) => (x - midx) ** 2));
        return [slope, midy - midx * slope];
    }
    function kernel(table, t, r) {
        let a = 0,
            b = 0,
            c = 0,
            e = 0,
            f = 0;
        for (const [u, v] of table) {
            const x = (u - t) / r;
            if (Math.abs(x) > 3.5) continue;
            const w = Math.exp(-x * x * 0.5);
            a += w;
            b += w * x;
            c += w * x * x;
            e += w * v;
            f += w * x * v;
        }
        return a * c - b * b > 1e-7 ? (e * c - b * f) / (a * c - b * b) : lerp(table, t);
    }
    // 말림이 한 축을 따라 이어진다고 근사한다. x+mu*y=z인 단면 위에서
    // 왼쪽 변과 윗변의 간격을 구한 뒤, 평평한 두 변의 연장선에서 같은 폭을 찾는다.
    // 윗변이 프레임 밖일 때는 왼쪽 변의 변위로 두 방향을 근사한다.
    function model(path, anchors, missing) {
        const [start, L, T, end] = anchors.map(([x, y]) => x - y);
        const lpath = path.filter((p) => p[0] <= L),
            tpath = path.filter((p) => p[0] >= T);
        const linFit = (p, rev) =>
            linefit(
                p.map(([t, v]) => {
                    const [x, y] = xy(t, v);
                    return rev ? [y, x] : [x, y];
                })
            );
        const [b, xx] = linFit(lpath.slice(0, Math.ceil(lpath.length * 0.29)), true);
        const [a, yy] = missing ? [0, 0] : linFit(tpath.slice(-Math.ceil(tpath.length * 0.35)), false);
        const x0 = (xx + b * yy) / (1 - b * a),
            y0 = (yy + a * xx) / (1 - b * a);
        const edgeL = xy(L, kernel(path, L, 28)),
            edgeT = xy(T, kernel(path, T, 28));
        const mu = clamp((edgeT[0] - edgeL[0]) / (edgeL[1] - edgeT[1]), 0.68, 1.36);
        const z0 = x0 + mu * y0,
            kl = b / (mu + b),
            kt = 1 / (1 + mu * a);
        const zlim = edgeL[0] + mu * edgeL[1];
        const table = (points) =>
            points
                .map(([t, p]) => {
                    const [x, y] = xy(t, p);
                    return [x + mu * y, x];
                })
                .sort((a, b) => a[0] - b[0]);
        const LL = table(lpath),
            TT = table(tpath);
        const maxZ = Math.max(LL.at(-1)[0], missing ? 0 : TT.at(-1)[0]);
        if (
            !Number.isFinite(z0 + mu + kl + kt + zlim) ||
            Math.abs(a) > 0.45 ||
            Math.abs(b) > 0.48 ||
            maxZ - zlim < 160 ||
            kt - kl < 0.5
        )
            return null;
        function sampleSide(arr, z, k) {
            const expected = x0 + k * (z - z0);
            if (z > arr.at(-1)[0]) return expected;
            return kernel(arr, z, Math.max(11, Math.min(56, (z - zlim) * 0.28 + 9)));
        }
        const knots = [];
        for (let z = zlim; z <= maxZ + 160; z += 5) {
            let l = sampleSide(LL, z, kl),
                t = missing ? 0 : sampleSide(TT, z, kt);
            let s, dx, dy;
            if (!missing) {
                s = (t - l) / (kt - kl);
                dx = l - (x0 + kl * s);
                dy = (z - z0 - s - dx) / mu;
            } else {
                const ratio = 0.95;
                dx = (l - x0 - kl * (z - z0)) / (1 - kl * (1 + ratio * mu));
                dy = dx * ratio;
                s = z - z0 - dx - mu * dy;
            }
            if (!knots.length || s > knots.at(-1)[0] + 0.01) knots.push([s, dx, dy, z]);
        }
        if (knots.length < 8 || knots.at(-1)[0] > 6500 || knots[0][0] < 0) return null;
        const minS = knots[0][0],
            maxS = knots.at(-1)[0];
        const dxs = knots.map(([s, x]) => [s, x]),
            dys = knots.map(([s, x, y]) => [s, y]);
        const map = [];
        const smooth = 35;
        for (let k = 0; k <= Math.ceil(maxS); k++) {
            const s = Math.max(minS, k);
            let dx = kernel(dxs, s, smooth),
                dy = kernel(dys, s, smooth);
            if (k < minS) {
                dx += (minS - k) * 0.38;
                dy += ((minS - k) * 0.38) / mu;
            }
            map.push([dx, dy]);
        }
        // 평행한 단면이 역전되지 않아야 원본 픽셀을 겹치지 않게 읽을 수 있다.
        let minJacobian = 1;
        for (let k = 1; k < map.length; k++) {
            const jac = 1 + map[k][0] - map[k - 1][0] + mu * (map[k][1] - map[k - 1][1]);
            if (!Number.isFinite(jac) || jac < 0.08) return null;
            minJacobian = Math.min(minJacobian, jac);
        }
        return {
            x0,
            y0,
            mu,
            z0,
            map,
            path,
            anchors,
            missing,
            minJacobian,
            depth: Math.hypot(knots[0][1], knots[0][2])
        };
    }

    // 보정 범위 밖까지 이어지는 어두운 배경은 같은 경계가 보이는 동안만 따라간다.
    function continueEdge(gray, w, h, path, missing) {
        const scale = w / 3000,
            step = path[1][0] - path[0][0];
        for (const sign of [-1, 1]) {
            if (missing && sign > 0) continue;
            let [t, p] = sign < 0 ? path[0] : path.at(-1);
            const limit = sign < 0 ? h / scale : 3000;
            for (t += sign * step; Math.abs(t) < limit; t += sign * step) {
                let peak = 0.5,
                    next = null;
                for (let v = p - 6; v <= p + step + 10; v += 2) {
                    const [x, y] = xy(t, v);
                    if (Math.min(x, y) < 3 || x * scale >= w || y * scale >= h) continue;
                    const before = sample(gray, (x - 4) * scale, (y - 4) * scale, w, h, 0);
                    const after = sample(gray, (x + 4) * scale, (y + 4) * scale, w, h, 0);
                    if (before > 52 || after < 49) continue;
                    const score = 1 - before / after - 0.008 * Math.abs(v - p - step);
                    if (score > peak) {
                        peak = score;
                        next = v;
                    }
                }
                if (next === null) break;
                p = next;
                if (sign < 0) path.unshift([t, p, peak]);
                else path.push([t, p, peak]);
            }
        }
    }

    function detect(img, anchors = null, missing = false) {
        const { width: w, height: h, data } = img;
        if (Math.min(w, h) < 130) return null;
        const gray = new Uint8Array(w * h);
        for (let i = 0; i < gray.length; i++)
            gray[i] = (77 * data[4 * i] + 150 * data[4 * i + 1] + 29 * data[4 * i + 2]) >> 8;
        if (!anchors) {
            const found = detectCorner(gray, w, h);
            if (!found) return null;
            ({ anchors, missing } = found);
        }
        if (
            anchors.length !== 4 ||
            anchors.some(
                ([x, y]) => !Number.isFinite(x + y) || x < 0 || x >= 3000 || y < 0 || y >= (3000 * h) / w
            )
        )
            return null;
        const axis = anchors.map(([x, y]) => x - y);
        if (axis[1] - axis[0] < 290 || axis[2] - axis[1] < 150 || axis[3] - axis[2] < (missing ? 50 : 290))
            return null;
        const path = smoothPath(outline(gray, w, h, anchors), anchors, missing);
        if (path.filter((p) => p[2] > 0.52).length < path.length * 0.48) return null;
        const fitted = model(path, anchors, missing);
        if (!fitted || fitted.depth < 20 || fitted.depth > 650) return null;
        continueEdge(gray, w, h, path, missing);
        return fitted;
    }

    // 새 사진에서 왼쪽 위만 다시 샘플링한다. 회전 후에도 원래 선택한 모서리를 쓴다.
    // 가려진 부분은 합성하지 않는다. 선택한 경우에만 경계 밖을 흰색으로 채운다.
    function apply(image, fit, strength = 0.88, white = true, turns = 0) {
        if (!fit || strength <= 0) return image;
        const { data, width, height } = image,
            { map, mu, z0, path } = fit;
        const r = ((turns % 4) + 4) % 4,
            w = r % 2 ? height : width,
            h = r % 2 ? width : height;
        const dx = [1, width, -1, -width][r],
            dy = [width, -1, -width, 1][r];
        const base = [0, width - 1, width * height - 1, (height - 1) * width][r];
        const scale = w / 3000,
            amount = clamp(strength, 0, 1),
            src = data.slice();
        const left = path[0][0],
            last = path.length - 1,
            right = path[last][0];
        const stop = white ? Math.max(z0 + map.length - 1, right + 850, -mu * left + 850) : z0 + map.length - 1;
        for (let y = 0; y < h && (mu * y) / scale < stop; y++) {
            const limit = Math.min(w, Math.ceil(stop * scale - mu * y));
            for (let x = 0; x < limit; x++) {
                const s = (x + mu * y) / scale - z0;
                const fixed = s >= map.length - 1;
                if (fixed && (!white || Math.min(x, y) > 600 * scale)) continue;
                const j = fixed ? 0 : Math.max(0, Math.floor(s)),
                    a = Math.max(0, s - j);
                const u = fixed ? x : x + scale * amount * ((1 - a) * map[j][0] + a * map[j + 1][0]);
                // 잘린 변은 화면 가장자리에 고정해 보이는 획이 밖으로 밀려나지 않게 한다.
                const keep = fit.missing ? Math.min(1, y / (145 * scale)) : 1;
                const v = fixed ? y : y + scale * amount * ((1 - a) * map[j][1] + a * map[j + 1][1]) * keep;
                const k = 4 * (base + x * dx + y * dy);
                const t = (u - v) / scale;
                if (white && t >= left && t <= right) {
                    const q = ((t - left) * last) / (right - left);
                    const i = Math.min(last - 1, Math.floor(q)),
                        f = q - i;
                    if ((u + v) / scale < path[i][1] * (1 - f) + path[i + 1][1] * f + 1) {
                        data[k] = data[k + 1] = data[k + 2] = data[k + 3] = 255;
                        continue;
                    }
                }
                if (fixed || u < 0 || u >= w - 1 || v < 0 || v >= h - 1) continue;
                const l = Math.floor(u),
                    m = Math.floor(v),
                    fx = u - l,
                    fy = v - m;
                const z = 4 * (base + l * dx + m * dy),
                    zz = z + 4 * dy;
                for (let c = 0; c < 4; c++) {
                    data[k + c] =
                        ((1 - fx) * src[z + c] + fx * src[z + 4 * dx + c]) * (1 - fy) +
                        ((1 - fx) * src[zz + c] + fx * src[zz + 4 * dx + c]) * fy;
                }
            }
        }
        return image;
    }
    return { detect, apply };
})();
if (typeof module !== 'undefined') module.exports = PaperCurl;
