'use strict';

const $ = id => document.getElementById(id);
const left = $('sourceCanvas'), right = $('resultCanvas');
const ctx = left.getContext('2d'), result = right.getContext('2d');
const maxSize = 1400;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
let photo, source, flat, corners = [], lines = [], historyStack = [];
let selected = -1, editing = true, draft = null, drag = null, turn = 0, revision = 0;
let sourceName = '';
let curlState = null;
// lines는 선택한 축의 선 목록이다. 세로선은 편집 좌표도 x와 y를 바꿔 쓴다.
let vertical = false, others = [];
const horizontalLines = () => vertical ? others : lines;
const verticalLines = () => vertical ? lines : others;
const asPoint = p => editing && vertical ? {x:p.y, y:p.x} : p;
const axisWidth = () => vertical ? flat.height : flat.width;

function message(text = '', warn = false) {
    $('status').textContent = text;
    $('status').classList.toggle('warn', warn);
}

function sizeOfCanvas(w, h, max) {
    const scale = Math.min(1, max / Math.max(w, h));
    return [Math.max(2, Math.round(w * scale)), Math.max(2, Math.round(h * scale))];
}

function readPhoto(max, withCurl = true) {
    const w = photo.naturalWidth, h = photo.naturalHeight;
    const [u,v] = sizeOfCanvas(w,h,max);
    const canvas = document.createElement('canvas');
    canvas.width = turn % 2 ? v : u;
    canvas.height = turn % 2 ? u : v;
    const c = canvas.getContext('2d');
    c.translate(canvas.width/2, canvas.height/2);
    c.rotate(turn * Math.PI / 2);
    c.drawImage(photo, -u/2, -v/2, u, v);
    const pixels = c.getImageData(0, 0, canvas.width, canvas.height);
    canvas.width = canvas.height = 1;
    if (withCurl && curlState) {
        const {fit, strength, white, direction} = curlState;
        PaperCurl.apply(pixels, fit, strength, white, turn-direction);
    }
    return pixels;
}

function rectangle(w,h) {
    return [{x:0,y:0}, {x:w-1,y:0}, {x:w-1,y:h-1}, {x:0,y:h-1}];
}

function convex(quad) {
    return quad.every((a,i) => {
        const b = quad[(i+1)%4], c = quad[(i+2)%4];
        return (b.x-a.x)*(c.y-b.y) - (b.y-a.y)*(c.x-b.x) > 4;
    });
}

function findCorners() {
    const {width:w, height:h} = source;
    const full = rectangle(w,h);
    function usable(points) {
        const area = points.reduce((sum,a,i) => {
            const b = points[(i+1)%4];
            return sum + a.x*b.y - b.x*a.y;
        }, 0) / 2;
        return convex(points) && area > w*h*.38;
    }
    const edges = Dewarp.paperCorners(source);
    if (edges && usable(edges)) return edges;
    if (!window.cv?.Mat || !window.cv?.matFromImageData) return full;
    const mat = cv.matFromImageData(source);
    try {
        for (const method of [detectWithCanny, detectWithAdaptiveThreshold, detectWithBoundingRect]) {
            const quad = method(mat);
            if (!quad) continue;
            const points = sortCorners(quad).map(p => ({x:clamp(p.x,0,w-1), y:clamp(p.y,0,h-1)}));
            if (usable(points)) return points;
        }
    } catch (e) {
        console.warn('모서리 자동 감지 실패', e);
    } finally {
        mat.delete();
    }
    return full;
}

function perspective(input, guides, pageMode = 'original', upright = []) {
    const points = corners.map(p => ({
        x:p.x * (input.width-1)/(source.width-1),
        y:p.y * (input.height-1)/(source.height-1)
    }));
    const [a,b,c,d] = points;
    const width = Math.max(distance(a,b),distance(c,d))+1;
    const height = Math.max(distance(a,d),distance(b,c))+1;
    const [paperW,paperH] = pageMode === 'portrait' ? [2480,3508] : [3508,2480];
    const scale = pageMode === 'original' ? 1 : Math.min((paperW - 120)/width, (paperH - 120)/height);
    const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
    if (w*h > 45000000) throw new Error('사진 해상도가 너무 큽니다. A4 저장을 선택하세요.');
    const pairs = list => list.map(p => [p.x,p.y]);
    const matrix = getPerspectiveTransform(pairs(rectangle(w,h)), pairs(points));
    return Dewarp.render(input, new ImageData(w,h), matrix, guides, flat?.width || w, flat?.height || h, upright);
}

function redetect(both = true) {
    lines = Dewarp.detect(flat,vertical);
    if (both) others = Dewarp.detect(flat,!vertical);
    selected = -1;
    draft = null;
    $('compare').checked = false;
    const total = horizontalLines().length + verticalLines().length;
    message(total ? '자동 감지 결과를 확인하세요. 잘못 잡힌 선은 선택해서 지울 수 있습니다.'
        : '긴 선을 찾지 못했습니다. 왼쪽 사진에서 직접 표시할 수 있습니다.');
}

function rebuild() {
    flat = perspective(source, []);
    redetect();
    paint();
}

function describe() {
    $('curlBtn').setAttribute('aria-pressed',String(!!curlState));
    $('count').textContent = horizontalLines().length;
    $('vCount').textContent = verticalLines().length;
    $('modeTitle').textContent = !editing ? '모서리 편집' : vertical ? '세로선 편집' : '글줄 편집';
    $('cornersTab').setAttribute('aria-pressed', String(!editing));
    $('linesTab').setAttribute('aria-pressed', String(editing && !vertical));
    $('verticalTab').setAttribute('aria-pressed', String(editing && vertical));
    $('lineTools').hidden = !editing;
    $('cornerTools').hidden = editing;
    $('deleteBtn').disabled = selected < 0;
    $('clearBtn').disabled = !lines.length;
    $('undoBtn').disabled = !historyStack.length && !draft;
    $('addBtn').textContent = draft ? '추가 취소' : vertical ? '＋ 세로선 추가' : '＋ 글줄 추가';
    $('addBtn').setAttribute('aria-pressed', String(!!draft));
    $('hint').textContent = !editing ? '네 귀퉁이를 종이에 맞추세요. 놓으면 글줄을 다시 찾습니다.'
        : draft ? '같은 선의 '+(vertical ? ['위쪽 끝','가운데','아래쪽 끝'] : ['왼쪽 끝','가운데','오른쪽 끝'])[draft.length]+'을 찍으세요. Esc로 취소합니다.'
        : '점을 끌어 선을 맞추세요. 선을 끌면 '+(vertical?'좌우':'위아래')+'로 이동합니다. 결과 사진은 클릭해서 확대할 수 있습니다.';
}

function stroke(points, color, width, closed = false) {
    ctx.beginPath();
    points.forEach((p,i) => i ? ctx.lineTo(p.x,p.y) : ctx.moveTo(p.x,p.y));
    if (closed) ctx.closePath();
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
}

function handles(points, color, r) {
    for (const p of points) {
        ctx.beginPath();
        ctx.arc(p.x,p.y,r,0,2*Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = r/3;
        ctx.stroke();
    }
}

function drawEditor() {
    const raw = editing ? flat : source;
    if (left.width !== raw.width || left.height !== raw.height) {
        left.width = raw.width;
        left.height = raw.height;
    }
    ctx.putImageData(raw,0,0);
    const unit = left.width / (left.getBoundingClientRect().width || left.width);
    if (!editing) {
        stroke(corners,'#1277de',3*unit,true);
        handles(corners,'#1277de',7*unit);
        return;
    }
    lines.forEach(({points,automatic},i) => {
        const active = selected === i;
        const color = active ? '#db4b00' : automatic ? '#0072d5' : '#007a5a';
        const trace = [];
        for (let x = points[0].x; x <= points.at(-1).x; x += unit) trace.push({x,y:Dewarp.pathY(points,x)});
        stroke(trace.map(asPoint),color,unit*(active?2:1.45));
        handles(points.map(asPoint),color,unit*(active?4.8:3.2));
    });
    if (draft) {
        stroke(draft.map(asPoint),'#d54400',unit*2);
        handles(draft.map(asPoint),'#d54400',unit*5);
    }
}

function paint() {
    if (!flat) return;
    describe();
    drawEditor();
    const preview = $('compare').checked || (!lines.length && !others.length)
        ? new ImageData(flat.data.slice(),flat.width,flat.height) : perspective(source,horizontalLines(),'original',verticalLines());
    if ($('scan').checked) Dewarp.scan(preview, curlState?.white);
    right.width = preview.width;
    right.height = preview.height;
    result.putImageData(preview,0,0);
}

function snapshot() {
    // 말림 지도는 적용 후 변하지 않아 실행 취소 기록 사이에서 공유한다.
    return {...structuredClone({corners,lines,others,vertical,selected,editing,turn}), curlState};
}

function remember(state = snapshot()) {
    historyStack.push(state);
    if (historyStack.length > 40) historyStack.shift();
}

function undo() {
    if (drag) return;
    if (draft) { draft = null; message(); paint(); return; }
    if (!historyStack.length) return;
    const prev = historyStack.pop();
    const refresh = turn !== prev.turn || curlState !== prev.curlState;
    ({corners,lines,others,vertical,selected,editing,turn,curlState} = prev);
    if (refresh) source = readPhoto(maxSize);
    flat = perspective(source,[]);
    message();
    paint();
}

function editMode(mode, up = false) {
    if (mode && vertical !== up) {
        [lines,others] = [others,lines];
        vertical = up;
    }
    editing = mode;
    draft = drag = null;
    selected = -1;
    message();
    paint();
}

async function openFile(file) {
    if (!file) return;
    const seq = ++revision;
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        if (seq !== revision) return;
        if (Math.min(img.naturalWidth,img.naturalHeight) < 8) throw Error('사진이 너무 작습니다.');
        curlState = null;
        photo = img;
        sourceName = file.name.replace(/\.[^.]+$/,'');
        $('name').textContent = file.name;
        $('drop').hidden = true;
        $('editor').hidden = false;
        $('resetBtn').disabled = false;
        historyStack = [];
        editing = true;
        vertical = false;
        turn = 0;
        drag = null;
        source = readPhoto(maxSize);
        corners = findCorners();
        rebuild();
    } catch (error) {
        if (seq === revision) alert('사진을 열 수 없습니다. '+error.message);
    } finally {
        URL.revokeObjectURL(url);
    }
}

function pointer(e) {
    const r = left.getBoundingClientRect();
    const p = asPoint({x:(e.clientX-r.left)*left.width/r.width, y:(e.clientY-r.top)*left.height/r.height});
    const w = editing && vertical ? left.height : left.width;
    const h = editing && vertical ? left.width : left.height;
    return {x:clamp(p.x,0,w-1), y:clamp(p.y,editing?1:0,editing?h-2:h-1)};
}

function hit(p, radius) {
    let best = radius, target;
    const check = (q,i,j) => {
        const d = distance(q,p);
        if (d < best) { best = d; target = {line:i,point:j}; }
    };
    if (!editing) corners.forEach((q,j) => check(q,-1,j));
    else {
        lines.forEach(({points},i) => points.forEach((q,j) => check(q,i,j)));
        if (!target) lines.forEach(({points},i) => {
            if (p.x >= points[0].x && p.x <= points.at(-1).x)
                check({x:p.x,y:Dewarp.pathY(points,p.x)}, i,-1);
        });
    }
    return target;
}

function canSet(candidate) {
    return Dewarp.valid(candidate,axisWidth(),vertical?flat.width:flat.height);
}

function addPoint(p) {
    if (draft.length && p.x < draft.at(-1).x + 3) {
        message(vertical ? '이전 점보다 아래쪽을 찍으세요.' : '이전 점보다 오른쪽을 찍으세요.',true);
        return;
    }
    draft.push(p);
    if (draft.length === 3) {
        const next = [...lines, Dewarp.guide(draft)];
        if (!canSet(next)) {
            draft.pop();
            message('다른 선과 겹칩니다. 점을 다시 찍거나 추가를 취소하세요.', true);
        } else {
            remember();
            lines = next;
            selected = lines.length-1;
            draft = null;
            $('compare').checked = false;
            message('선을 추가했습니다. 점을 끌어 더 조정할 수 있습니다.');
        }
    } else message();
    paint();
}

left.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0 || !e.isPrimary) return;
    const p = pointer(e);
    if (draft) { addPoint(p); return; }
    const pick = hit(p, (e.pointerType === 'touch'?17:10)*left.width/left.getBoundingClientRect().width);
    selected = pick?.line ?? -1;
    if (pick) {
        left.setPointerCapture(e.pointerId);
        drag = {...pick, id:e.pointerId, at:p, old:snapshot(), moved:false};
    }
    describe();
    drawEditor();
});

let frame;
left.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = pointer(e);
    if (!drag.moved && distance(p,drag.at)<1.5) return;
    if (!editing) {
        const next = corners.slice();
        next[drag.point] = p;
        if (!convex(next)) { message('네 모서리가 교차하지 않게 맞추세요.',true); return; }
        corners = next;
        flat = perspective(source,[]);
        lines = []; others = [];
        message('놓으면 글줄을 다시 찾습니다.');
    } else {
        const points = drag.old.lines[drag.line].points.map(q => ({...q}));
        if (drag.point < 0) {
            for (const q of points) q.y += p.y - drag.at.y;
        } else {
            const j = drag.point;
            p.x = clamp(p.x, j ? points[j-1].x+2 : 0, j+1<points.length ? points[j+1].x-2 : axisWidth()-1);
            points[j] = p;
        }
        const next = [...lines];
        next[drag.line] = Dewarp.guide(points);
        if (!canSet(next)) { message('다른 선을 넘을 수 없습니다.',true); return; }
        lines = next;
        $('compare').checked = false;
        message();
    }
    drag.moved = true;
    if (!frame) frame = requestAnimationFrame(() => { frame = null; paint(); });
});

function release(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved) {
        remember(drag.old);
        if (!editing) redetect();
    }
    drag = null;
    paint();
}

left.addEventListener('pointerup', release);
left.addEventListener('pointercancel', release);
left.addEventListener('lostpointercapture', release);
$('openBtn').onclick = $('drop').onclick = () => $('fileInput').click();
$('fileInput').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); if (!$('curlDialog').open) openFile(e.dataTransfer.files[0]); });
$('cornersTab').onclick = () => editMode(false);
$('linesTab').onclick = () => editMode(true);
$('verticalTab').onclick = () => editMode(true,true);
$('addBtn').onclick = () => { draft = draft ? null : []; selected = -1; message(); paint(); };
$('undoBtn').onclick = undo;
$('findBtn').onclick = () => { remember(); redetect(false); paint(); };
$('deleteBtn').onclick = () => {
    if (selected < 0) return;
    remember();
    lines.splice(selected,1);
    selected = -1;
    message();
    paint();
};
$('clearBtn').onclick = () => {
    remember();
    lines = [];
    selected = -1;
    draft = null;
    message('선택한 방향의 보정선을 지웠습니다.');
    paint();
};
$('autoDetectBtn').onclick = () => { remember(); corners = findCorners(); rebuild(); };
$('fullBtn').onclick = () => { remember(); corners = rectangle(source.width,source.height); rebuild(); };
$('rotateBtn').onclick = () => {
    remember();
    turn = (turn+1)%4;
    const h = source.height;
    source = readPhoto(maxSize);
    corners = corners.map(p => ({x:h-1-p.y,y:p.x}));
    corners.unshift(corners.pop());
    rebuild();
};
$('compare').onchange = $('scan').onchange = paint;
right.onclick = () => document.fullscreenElement ? document.exitFullscreen() : right.requestFullscreen?.();
window.addEventListener('resize', () => { if (flat) drawEditor(); });
window.addEventListener('keydown', e => {
    if (!photo || drag || $('curlDialog').open || e.target.tagName === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='z') {
        e.preventDefault();
        undo();
    } else if (e.key === 'Escape' && draft) $('addBtn').click();
    else if (e.key === 'Delete' && editing) $('deleteBtn').click();
});
$('resetBtn').onclick = () => {
    revision++;
    curlState = null;
    drag = draft = photo = source = flat = null;
    lines = []; others = []; corners = []; historyStack = [];
    left.width = right.width = 1;
    $('drop').hidden = false;
    $('editor').hidden = true;
    $('resetBtn').disabled = true;
    $('compare').checked = $('scan').checked = false;
    $('name').textContent = '';
    sourceName = '';
};

// canvas.toBlob()의 기본 밀도 대신 PNG의 pHYs에 실제 300 dpi를 쓴다.
async function printDensity(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const chunk = new Uint8Array([0,0,0,9,112,72,89,115,0,0,46,35,0,0,46,35,1,0,0,0,0]);
    let crc = -1;
    for (const b of chunk.subarray(4,17)) {
        crc ^= b;
        for (let i=0;i<8;i++) crc = (crc>>>1) ^ (crc&1 ? 0xedb88320 : 0);
    }
    new DataView(chunk.buffer).setUint32(17,~crc);
    const parts = [bytes.subarray(0,33),chunk];
    for (let p=33;p<bytes.length;) {
        const end = p + 12 + view.getUint32(p);
        if (view.getUint32(p+4) !== 0x70485973) parts.push(bytes.subarray(p,end));
        p = end;
    }
    return new Blob(parts,{type:'image/png'});
}

$('downloadBtn').onclick = async () => {
    if (draft) { message('추가할 선을 완성하거나 취소한 뒤 저장하세요.',true); return; }
    const format = $('format').value, seq = revision;
    const a4 = format !== 'original';
    $('downloadBtn').disabled = true;
    message('보정한 PNG를 준비합니다.');
    try {
        await new Promise(resolve => setTimeout(resolve,25));
        if (seq !== revision) return;
        const original = readPhoto(Infinity);
        const pixels = perspective(original,horizontalLines(),format,verticalLines());
        if ($('scan').checked) Dewarp.scan(pixels, curlState?.white);
        const c = document.createElement('canvas');
        c.width = a4 ? (format==='portrait'?2480:3508) : pixels.width;
        c.height = a4 ? (format==='portrait'?3508:2480) : pixels.height;
        const out = c.getContext('2d');
        const x = Math.floor((c.width-pixels.width)/2), y = Math.floor((c.height-pixels.height)/2);
        out.putImageData(pixels,x,y);
        if (a4) {
            out.globalCompositeOperation = 'destination-over';
            out.fillStyle = 'white';
            out.fillRect(0,0,c.width,c.height);
        }
        let blob = await new Promise(resolve => c.toBlob(resolve, 'image/png'));
        if (!blob) throw Error('PNG 인코딩에 실패했습니다.');
        if (a4) blob = await printDensity(blob);
        if (seq !== revision) return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = sourceName + (a4 ? '_A4' : '_보정') + '.png';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),15000);
        message('편집선을 제외한 보정본을 저장했습니다. '+c.width+' × '+c.height+' px');
    } catch (error) {
        message('저장 실패. '+error.message,true);
    } finally {
        $('downloadBtn').disabled = false;
    }
};

$('autoDetectBtn').disabled = false;

function getPerspectiveTransform(src, dst) {
    const A = [];
    const b = [];

    for (let i = 0; i < 4; i++) {
        const [sx, sy] = src[i];
        const [dx, dy] = dst[i];

        A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
        b.push(dx);
        A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
        b.push(dy);
    }

    const h = solveSystem(A, b);

    return [
        [h[0], h[1], h[2]],
        [h[3], h[4], h[5]],
        [h[6], h[7], 1]
    ];
}

// 가우스 소거법으로 선형 시스템 풀기
function solveSystem(A, b) {
    const n = A.length;
    const augmented = A.map((row, i) => [...row, b[i]]);

    // Forward elimination
    for (let i = 0; i < n; i++) {
        let maxRow = i;
        for (let k = i + 1; k < n; k++) {
            if (Math.abs(augmented[k][i]) > Math.abs(augmented[maxRow][i])) {
                maxRow = k;
            }
        }
        [augmented[i], augmented[maxRow]] = [augmented[maxRow], augmented[i]];

        for (let k = i + 1; k < n; k++) {
            const factor = augmented[k][i] / augmented[i][i];
            for (let j = i; j <= n; j++) {
                augmented[k][j] -= factor * augmented[i][j];
            }
        }
    }

    // Back substitution
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) {
        x[i] = augmented[i][n];
        for (let j = i + 1; j < n; j++) {
            x[i] -= augmented[i][j] * x[j];
        }
        x[i] /= augmented[i][i];
    }

    return x;
}

// 방법 1: Canny Edge Detection
function detectWithCanny(src) {
    let gray = new cv.Mat();
    let blurred = new cv.Mat();
    let edges = new cv.Mat();
    let dilated = new cv.Mat();
    let hierarchy = new cv.Mat();
    let contours = new cv.MatVector();

    try {
        cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
        cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
        cv.Canny(blurred, edges, 30, 100);

        // 엣지를 확장하여 끊긴 선 연결
        let kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
        cv.dilate(edges, dilated, kernel);
        kernel.delete();

        cv.findContours(dilated, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

        const minArea = (src.rows * src.cols) * 0.1; // 이미지 면적의 10%
        let bestQuad = null;
        let bestScore = 0;

        // 여러 epsilon 값으로 시도
        for (let i = 0; i < contours.size(); i++) {
            const contour = contours.get(i);
            const area = cv.contourArea(contour);

            if (area < minArea) { contour.delete(); continue; }

            const perimeter = cv.arcLength(contour, true);

            // 여러 epsilon 값 시도
            for (const epsilon of [0.01, 0.02, 0.03, 0.05, 0.08]) {
                const approx = new cv.Mat();
                cv.approxPolyDP(contour, approx, epsilon * perimeter, true);

                if (approx.rows === 4) {
                    const score = area; // 면적이 클수록 좋음
                    if (score > bestScore) {
                        bestScore = score;
                        bestQuad = [];
                        for (let j = 0; j < 4; j++) {
                            bestQuad.push({
                                x: approx.data32S[j * 2],
                                y: approx.data32S[j * 2 + 1]
                            });
                        }
                    }
                }
                approx.delete();
            }
            contour.delete();
        }

        return bestQuad;

    } finally {
        gray.delete();
        blurred.delete();
        edges.delete();
        dilated.delete();
        hierarchy.delete();
        contours.delete();
    }
}

// 방법 2: Adaptive Threshold
function detectWithAdaptiveThreshold(src) {
    let gray = new cv.Mat();
    let thresh = new cv.Mat();
    let morphed = new cv.Mat();
    let hierarchy = new cv.Mat();
    let contours = new cv.MatVector();

    try {
        cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
        cv.adaptiveThreshold(gray, thresh, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C,
                            cv.THRESH_BINARY, 11, 2);

        // Morphology 연산
        let kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
        cv.morphologyEx(thresh, morphed, cv.MORPH_CLOSE, kernel);
        kernel.delete();

        cv.findContours(morphed, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

        const minArea = (src.rows * src.cols) * 0.1;
        let bestQuad = null;
        let bestScore = 0;

        for (let i = 0; i < contours.size(); i++) {
            const contour = contours.get(i);
            const area = cv.contourArea(contour);

            if (area < minArea) { contour.delete(); continue; }

            const perimeter = cv.arcLength(contour, true);

            for (const epsilon of [0.01, 0.02, 0.03, 0.05]) {
                const approx = new cv.Mat();
                cv.approxPolyDP(contour, approx, epsilon * perimeter, true);

                if (approx.rows === 4) {
                    if (area > bestScore) {
                        bestScore = area;
                        bestQuad = [];
                        for (let j = 0; j < 4; j++) {
                            bestQuad.push({
                                x: approx.data32S[j * 2],
                                y: approx.data32S[j * 2 + 1]
                            });
                        }
                    }
                }
                approx.delete();
            }
            contour.delete();
        }

        return bestQuad;

    } finally {
        gray.delete();
        thresh.delete();
        morphed.delete();
        hierarchy.delete();
        contours.delete();
    }
}

// 방법 3: 가장 큰 윤곽선의 외접 사각형
function detectWithBoundingRect(src) {
    let gray = new cv.Mat();
    let blurred = new cv.Mat();
    let edges = new cv.Mat();
    let hierarchy = new cv.Mat();
    let contours = new cv.MatVector();

    let maxContour = null;
    try {
        cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
        cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
        cv.Canny(blurred, edges, 30, 100);

        cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

        let maxArea = 0;

        for (let i = 0; i < contours.size(); i++) {
            const contour = contours.get(i);
            const area = cv.contourArea(contour);
            if (area > maxArea) {
                maxArea = area;
                maxContour?.delete();
                maxContour = contour;
            } else contour.delete();
        }

        if (maxContour && maxArea > (src.rows * src.cols) * 0.05) {
            const rect = cv.minAreaRect(maxContour);
            const vertices = cv.RotatedRect.points(rect);

            return [
                { x: vertices[0].x, y: vertices[0].y },
                { x: vertices[1].x, y: vertices[1].y },
                { x: vertices[2].x, y: vertices[2].y },
                { x: vertices[3].x, y: vertices[3].y }
            ];
        }

        return null;

    } finally {
        maxContour?.delete();
        gray.delete();
        blurred.delete();
        edges.delete();
        hierarchy.delete();
        contours.delete();
    }
}

// 꼭지점을 좌상, 우상, 우하, 좌하 순서로 정렬 (개선된 버전)
function sortCorners(corners) {
    // y 좌표로 정렬
    const sorted = [...corners].sort((a, b) => a.y - b.y);

    // 위쪽 2개
    const top = sorted.slice(0, 2).sort((a, b) => a.x - b.x);
    const topLeft = top[0];
    const topRight = top[1];

    // 아래쪽 2개
    const bottom = sorted.slice(2, 4).sort((a, b) => a.x - b.x);
    const bottomLeft = bottom[0];
    const bottomRight = bottom[1];

    return [
        { x: topLeft.x, y: topLeft.y },
        { x: topRight.x, y: topRight.y },
        { x: bottomRight.x, y: bottomRight.y },
        { x: bottomLeft.x, y: bottomLeft.y }
    ];
}
