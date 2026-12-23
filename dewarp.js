// 글줄은 원근 보정 직후 미리보기의 픽셀 좌표로 보관한다.
// 캔버스나 OpenCV에 의존하지 않아 오프라인에서도 같은 계산을 쓴다.
const Dewarp = (() => {
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    const mean = values => values.reduce((a, b) => a + b, 0) / values.length;

    // 프레임 밖으로 나가거나 다른 종이에 가린 모서리를 위해 가장자리를 각각 추정한다.
    // 바깥쪽에서 안쪽으로 들어가며 밝아지는 경계가 넓은 구간에 걸쳐 있어야 한다.
    function paperCorners({width:w, height:h, data}) {
        if (Math.min(w,h)<96) return null;
        function side(length,depth,offset,along,inside) {
            const count=76, delta=Math.max(2,Math.round(depth*.003));
            const band=delta*5, points=[];
            const line=new Float32Array(Math.ceil(depth*.37)+band+2);
            for(let i=0;i<count;i++) {
                const x=Math.round(length*(.04+.92*i/(count-1)));
                let index=offset+x*along;
                for(let z=0;z<line.length;z++,index+=inside) {
                    const k=4*index;
                    line[z]=Math.min(data[k],data[k+1],data[k+2]);
                }
                let best=0, pos=0;
                for(let z=delta;z<line.length-band;z++) {
                    const jump=line[z+delta]-line[z-delta];
                    if(jump<20) continue;
                    let contrast=0;
                    for(let j=2*delta;j<=band;j+=delta) {
                        contrast+=line[z+j]-line[Math.max(0,z-j)];
                    }
                    contrast/=4;
                    if(contrast<23) continue;
                    // 글자 아래쪽이나 표 안의 가로선은 바깥쪽도 종이처럼 밝다.
                    const paper=(line[z+delta]+line[z+2*delta]+line[z+band])/3;
                    let dark=0;
                    for(let j=0;j<7;j++) if(line[Math.floor(z*j/7)]<paper-16) dark++;
                    if(dark<5) continue;
                    const score=Math.min(jump,contrast*1.3,110)*(1-.9*z/depth);
                    if(score>best) { best=score; pos=z; }
                }
                if(best>17) points.push({x,y:pos});
            }
            if(points.length<count*.22) return null;
            // 정상 후보가 넓게 분포한 직선을 찾고 그 후보들만으로 다시 적합한다.
            let best=[];
            for(let i=0;i<points.length;i+=2) for(let j=i+1;j<points.length;j+=2) {
                const a=points[i], b=points[j];
                if(b.x-a.x<.20*length) continue;
                const slope=(b.y-a.y)/(b.x-a.x);
                if(Math.abs(slope)>.55) continue;
                const close=points.filter(p=>Math.abs(p.y-a.y-slope*(p.x-a.x))<delta*2.2);
                if(close.length>best.length) best=close;
            }
            if(best.length<count*.22 || best.at(-1).x-best[0].x < length*.23) return null;
            const mx=mean(best.map(p=>p.x)), my=mean(best.map(p=>p.y));
            const slope=mean(best.map(p=>(p.x-mx)*(p.y-my)))/mean(best.map(p=>(p.x-mx)**2));
            const intercept=my-slope*mx-delta;
            return x=>intercept+slope*x;
        }
        const l=side(h,w,0,w,1), r=side(h,w,w-1,w,-1);
        const t=side(w,h,0,1,w), b=side(w,h,(h-1)*w,1,-w);
        if([l,r,t,b].filter(Boolean).length<2) return null;
        function corner(right,bottom) {
            const dx=right?r:l, dy=bottom?b:t;
            let x=right?w-1:0, y=bottom?h-1:0;
            for (let i=0;i<6;i++) {
                const u=clamp(dx ? dx(y) : 0,0,w*.4);
                x=right?w-1-u:u;
                const v=clamp(dy ? dy(x) : 0,0,h*.4);
                y=bottom?h-1-v:v;
            }
            return {x:Math.round(x),y:Math.round(y)};
        }
        return [corner(false,false),corner(true,false),corner(true,true),corner(false,true)];
    }

    // 국소 배경보다 어두운 획을 찾는다. 종이의 색과 완만한 그림자는 무시한다.
    function inkMap({width: w, height: h, data}) {
        const gray = new Uint8Array(w * h);
        const stride = w + 1;
        const sums = new Float64Array(stride * (h + 1));
        for (let y = 0; y < h; y++) {
            let sum = 0;
            for (let x = 0; x < w; x++) {
                const i = y * w + x, j = 4 * i;
                gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
                sum += gray[i];
                sums[(y + 1) * stride + x + 1] = sum + sums[y * stride + x + 1];
            }
        }
        const r = clamp(Math.round(w / 65), 5, 24);
        const ink = new Float32Array(w * h);
        for (let y = 0; y < h; y++) {
            const top = Math.max(0, y - r), bottom = Math.min(h, y + r + 1);
            for (let x = 0; x < w; x++) {
                const l = Math.max(0, x - r), right = Math.min(w, x + r + 1);
                const area = sums[bottom * stride + right] - sums[bottom * stride + l]
                    - sums[top * stride + right] + sums[top * stride + l];
                const bg = area / ((right - l) * (bottom - top));
                const i = y * w + x;
                ink[i] = clamp((bg - gray[i] - 10) / (bg * .33 + 1), 0, 1);
            }
        }
        return ink;
    }

    // 세로 띠마다 획 밀도를 부드럽게 합산하고 글줄 중심 후보를 구한다.
    function peaks(ink, w, h, mid, step, r) {
        const density = new Float32Array(h), smoothed = new Float32Array(h);
        const l = Math.max(0, mid - step), right = Math.min(w, mid + step);
        for (let y = 0; y < h; y++) {
            let mass = 0;
            for (let i = y * w + l; i < y * w + right; i++) mass += ink[i];
            density[y] = mass / (right - l);
        }
        for (let y = r; y < h - r; y++) {
            for (let d = -r; d <= r; d++) smoothed[y] += density[y + d] * (r + 1 - Math.abs(d));
            smoothed[y] /= (r + 1) ** 2;
        }
        const result = [];
        for (let y = r * 2; y < h - 2 * r; y++) {
            const v = smoothed[y];
            if (v < .035 || v <= smoothed[y - 1] || v < smoothed[y + 1]) continue;
            let sum = 0, weighted = 0;
            for (let k = -r; k <= r; k++) {
                sum += density[y + k];
                weighted += k * density[y + k];
            }
            const candidate = {x: mid, y: y + weighted / sum, strength: v};
            const prev = result[result.length - 1];
            if (prev && candidate.y - prev.y < r * 1.7) {
                if (prev.strength < v) result[result.length - 1] = candidate;
            } else result.push(candidate);
        }
        return result;
    }

    function follow(columns, start, first, direction, r) {
        const trace = [];
        let last = first, slope = 0, missed = 0;
        for (let i = start + direction; columns[i] && missed < 6; i += direction) {
            let best = null, score = Infinity;
            for (const p of columns[i]) {
                if (p.used) continue;
                const dx = p.x - last.x, rise = p.y - last.y;
                const error = Math.abs(rise - slope * dx / (1 + .24 * missed));
                if (Math.abs(rise / dx) > .46 || error > r * (1.12 + .17 * missed)) continue;
                const cost = error + .15 * Math.abs(rise) - Math.min(p.strength, .32) * r;
                if (cost < score) { best = p; score = cost; }
            }
            if (!best) { missed++; continue; }
            slope = .55 * slope + .45 * (best.y - last.y) / (best.x - last.x);
            last = best;
            trace.push(best);
            missed = 0;
        }
        return trace;
    }

    // 보간할 때 이웃 두 점의 범위를 벗어나지 않도록 극값에서 접선을 수평으로 둔다.
    function pathY(points, x) {
        const end = points.length - 1;
        if (x <= points[0].x) return points[0].y;
        if (x >= points[end].x) return points[end].y;
        let i = 0;
        while (points[i + 1].x < x) i++;
        const a = points[i], b = points[i + 1], width = b.x - a.x;
        const t = (x - a.x) / width;
        const slope = (p, q) => (q.y - p.y) / (q.x - p.x);
        const s = slope(a, b);
        const tangent = v => v * s > 0 ? 2 * v * s / (v + s) : 0;
        const m = i > 0 ? tangent(slope(points[i - 1], a)) : s;
        const n = i + 1 < end ? tangent(slope(b, points[i + 2])) : s;
        return a.y + (b.y - a.y) * t * t * (3 - 2 * t)
            + width * t * (1 - t) * ((1 - t) * m - t * n);
    }

    function guide(points, automatic = false) {
        const left = points[0].x, right = points[points.length - 1].x;
        const samples = Array.from({length: 17}, (_, i) => pathY(points, left + (right - left) * i / 16));
        return {points, automatic, target: mean(samples)};
    }

    function sourceY(line, x, w) {
        const {points, target} = line;
        const outside = Math.max(0, points[0].x - x, x - points[points.length - 1].x);
        const fade = clamp(outside / (w * .14), 0, 1);
        return target + (pathY(points, x) - target) * (1 - fade * fade * (3 - 2 * fade));
    }

    // 두 줄의 순서가 바뀌면 종이가 뒤집힌다. 튀는 자동 후보와 교차 편집을 거른다.
    function valid(lines, w, h, gap = 2) {
        const sorted = [...lines].sort((a, b) => a.target - b.target);
        for (const {points} of sorted) {
            if (points.length < 2 || points.some(({x,y}, i) => !Number.isFinite(x + y)
                || x < 0 || x > w - 1 || y < 1 || y > h - 2 || (i && x <= points[i-1].x))) return false;
        }
        for (let i = 1; i < sorted.length; i++) {
            const a = sorted[i-1], b = sorted[i];
            if (b.target - a.target < gap) return false;
            for (let x = 0; x < w; x++) {
                if (sourceY(b, x, w) - sourceY(a, x, w) < gap) return false;
            }
        }
        return true;
    }

    function detect(image, vertical = false) {
        const w = vertical ? image.height : image.width, h = vertical ? image.width : image.height;
        if (w < 100 || h < 50) return [];
        let ink = inkMap(image);
        if (vertical) {
            const transposed = new Float32Array(w*h);
            for (let x=0;x<w;x++) for (let y=0;y<h;y++) transposed[y*w+x] = ink[x*h+y];
            ink = transposed;
        }
        const step = Math.max(6, Math.round(w / 36));
        const r = clamp(Math.round(w / 114), 3, 14), columns = [];
        for (let x = step; x < w - step / 2; x += step) columns.push(peaks(ink, w, h, x, step, r));
        const candidates = [];
        for (const pos of [.5, .33, .67, .19, .81]) {
            const i = Math.round((columns.length - 1) * pos);
            for (const seed of columns[i]) {
                if (seed.used) continue;
                const trace = [...follow(columns, i, seed, -1, r).reverse(), seed,
                    ...follow(columns, i, seed, 1, r)];
                const left = trace[0].x, right = trace[trace.length - 1].x;
                if (right-left < (vertical ? .35 : .46)*w || trace.length*step < .77*(right-left)) continue;
                // 세로는 글자나 손그림을 따라가지 않도록 끊기지 않는 가는 선만 허용한다.
                let hits = 0, thin = 0;
                for (let k=1;k<trace.length;k++) {
                    const a=trace[k-1], b=trace[k];
                    for (let x=a.x;x<b.x;x++) {
                        const y = Math.round(a.y + (b.y-a.y)*(x-a.x)/(b.x-a.x));
                        let strength=0, width=0;
                        for (let j=-r;j<=r;j++) {
                            const p=ink[(y+j)*w+x];
                            if (Math.abs(j)<=Math.max(2,r*.4)) strength=Math.max(strength,p);
                            if (p>.20) width++;
                        }
                        if (strength>.15) { hits++; if(width<=Math.max(3,r*.54)) thin++; }
                    }
                }
                if (vertical && (hits < .83*(right-left) || thin < .76*hits)) continue;
                if (!vertical && hits < .32*(right-left)) continue;
                const points = Array.from({length: 7}, (_, k) => {
                    const x = left + (right - left) * k / 6;
                    // 국소 선형 회귀로 글자마다 다른 획 높이의 영향을 줄인다.
                    let W = 0, X = 0, Y = 0, XX = 0, XY = 0;
                    for (const p of trace) {
                        const d = (p.x - x) / step;
                        const weight = Math.exp(-d * d / 5);
                        W += weight; X += weight * d; Y += weight * p.y;
                        XX += weight * d * d; XY += weight * d * p.y;
                    }
                    return {x, y: (Y * XX - X * XY) / (W * XX - X * X)};
                });
                const residual = mean(trace.map(p => Math.abs(pathY(points, p.x) - p.y)));
                const amplitude = Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y));
                const turns = points.slice(1,-1).map((p, j) => Math.abs(points[j].y - 2*p.y + points[j+2].y));
                // 접힘 근처에서는 한 구간이 급하게 꺾일 수 있다. 획이 거의 이어지고
                // 추적 오차가 낮은 선에만 더 큰 굴곡을 허용한다.
                // 끊겨 있는 가는 손그림을 표의 가로선으로 받아들이지 않는다.
                const coverage = hits / (right-left);
                if (!vertical && thin>.73*hits && coverage < (thin > .90*hits ? .92 : .82) && residual>r*.10) continue;
                const strong = coverage > .88 && residual < r*.18;
                if (amplitude > w*.17 || residual > r*.37 || Math.max(...turns) > r*(strong?4:1.90)) continue;
                const netTurn = Math.abs(points[1].y - points[0].y - points[6].y + points[5].y);
                const oscillation = (turns.reduce((a,b) => a+b) - netTurn) / turns.length;
                if (strong ? oscillation > r*1.7
                    : oscillation > r*.82 || (amplitude > r*2 && oscillation > amplitude*.31)) continue;
                if (points.some(p => p.y < h*.026 || p.y > h*.974)) continue;
                const score = trace.length * mean(trace.map(p => Math.min(.32, p.strength))) / (1 + residual / r);
                candidates.push({line: guide(points, true), score, amplitude});
                for (const p of trace) p.used = true;
            }
        }
        const lines = [];
        for (const {line, amplitude} of candidates.sort((a,b) => b.score - a.score)) {
            if (lines.length >= 12) break;
            if (lines.some(other => Math.abs(other.target - line.target) < Math.max(r*4, h*.054))) continue;
            if (amplitude < Math.max(1.2,w*.002)) {
                if (vertical) continue;
                for (const p of line.points) p.y = line.target;
            }
            if (valid([...lines, line], w, h, r * 2)) lines.push(line);
        }
        return lines.sort((a, b) => a.target - b.target);
    }

    // 각 세로 단면에서 목표 높이 → 촬영된 높이. 원근 변환과 합쳐 원본을 한 번만 읽는다.
    function columnMap(lines, w, h, dstW, dstH) {
        const sorted = [...lines].sort((a,b) => a.target - b.target);
        const scale = (dstH - 1) / (h - 1);
        const ys = new Float32Array(dstH);
        return x => {
            if (!sorted.length) return null;
            const u = x * (w - 1) / (dstW - 1);
            let start = 0, src = 0, i = 0;
            for (let j = 0; j <= sorted.length; j++) {
                const line = sorted[j];
                const end = line ? line.target * scale : dstH - 1;
                const next = line ? sourceY(line, u, w) * scale : dstH - 1;
                const slope = (next - src) / (end - start);
                while (i <= end) { ys[i] = src + slope * (i - start); i++; }
                start = end; src = next;
            }
            return ys;
        };
    }

    // 세로선은 좌표를 맞바꿔 같은 보간기를 쓴다. 두 단조 변환을 순서대로 합성한다.
    function verticalMap(lines, pw, ph, w, h) {
        if (!lines.length) return null;
        const map = columnMap(lines,ph,pw,ph,pw);
        const grid = new Float32Array(ph*pw);
        for (let j=0;j<ph;j++) grid.set(map(j),j*pw);
        const sx=(pw-1)/(w-1), sy=(ph-1)/(h-1);
        return (x,y) => {
            const xx=x*sx, yy=clamp(y*sy,0,ph-1);
            const i=Math.min(pw-2,Math.floor(xx)), j=Math.min(ph-2,Math.floor(yy));
            const a=xx-i, b=yy-j, k=j*pw+i;
            return ((grid[k]*(1-a)+grid[k+1]*a)*(1-b)
                +(grid[k+pw]*(1-a)+grid[k+pw+1]*a)*b)/sx;
        };
    }

    function render(src, dst, matrix, lines, previewW, previewH, verticals=[]) {
        const {data: pixels, width, height} = src;
        const {data, width: w, height: h} = dst;
        const [[a,b,c],[d,e,f],[g,k,l]] = matrix;
        const mapColumn = columnMap(lines, previewW, previewH, w, h);
        const mapX = verticalMap(verticals,previewW,previewH,w,h);
        for (let x = 0; x < w; x++) {
            const col = mapColumn(x);
            for (let row = 0, idx = x * 4; row < h; row++, idx += w * 4) {
                const y = col ? col[row] : row, xx = mapX ? mapX(x,y) : x, div = g*xx + k*y + l;
                const u = clamp((a*xx + b*y + c)/div, 0, width - 1);
                const v = clamp((d*xx + e*y + f)/div, 0, height - 1);
                const x0 = Math.min(Math.floor(u), width - 2), y0 = Math.min(Math.floor(v), height - 2);
                const dx = u - x0, dy = v - y0, p = (y0 * width + x0) * 4, q = p + width * 4;
                for (let ch = 0; ch < 4; ch++) {
                    data[idx+ch] = (pixels[p+ch] * (1-dx) + pixels[p+4+ch] * dx) * (1-dy)
                        + (pixels[q+ch] * (1-dx) + pixels[q+4+ch] * dx) * dy;
                }
            }
        }
        return dst;
    }

    // 격자별 밝은 종이의 명도를 추정한다. 이진화하지 않아 옅은 필기와 가는 선도 남는다.
    function scan({data, width: w, height: h}, masked = false) {
        const step = Math.max(5, Math.round(w / 100)), radius = step * 2;
        const cols = Math.ceil(w / step) + 1, rows = Math.ceil(h / step) + 1;
        const background = new Float32Array(cols * rows), hist = new Uint32Array(256);
        const gray = new Uint8Array(w*h);
        for (let i = 0; i < w*h; i++) gray[i] = (77*data[4*i] + 150*data[4*i+1] + 29*data[4*i+2]) >> 8;
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            hist.fill(0);
            let count = 0;
            for (let v = Math.max(0,y*step-radius); v < Math.min(h,y*step+radius); v+=2) {
                for (let u = Math.max(0,x*step-radius); u < Math.min(w,x*step+radius); u+=2) {
                    // 윤곽 밖을 흰색으로 채운 픽셀은 종이의 밝기 추정에서 제외한다.
                    if (masked && gray[v*w+u] === 255) continue;
                    hist[gray[v*w+u]]++;
                    count++;
                }
            }
            let threshold = .78 * count, val = count ? 0 : 255;
            while (val < 255 && (threshold -= hist[val]) > 0) val++;
            background[y*cols+x] = Math.max(42, val);
        }
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const j = Math.floor(y/step)*cols + Math.floor(x/step);
            const u = (x%step)/step, v = (y%step)/step;
            const white = (background[j]*(1-u) + background[j+1]*u)*(1-v)
                + (background[j+cols]*(1-u) + background[j+cols+1]*u)*v;
            const i = y*w+x;
            const value = 255 - 255 * Math.max(0, .965 - gray[i]/white) * 1.65;
            data[4*i] = data[4*i+1] = data[4*i+2] = value;
        }
    }

    return {paperCorners, detect, pathY, guide, valid, columnMap, render, scan};
})();

if (typeof module !== 'undefined') module.exports = Dewarp;
