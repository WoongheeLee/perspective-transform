'use strict';

(() => {
    const dialog = $('curlDialog');
    const input = $('curlOriginal');
    const output = $('curlPreview');
    const amount = $('curlAmount');
    const white = $('curlWhite');
    const missing = $('curlMissing');
    const overlay = $('curlOverlay');
    const note = $('curlFeedback');
    let original,
        fit,
        anchors,
        active = -1,
        frame = null;
    const factor = () => original.width / 3000;
    const visible = () => [input.width / factor(), input.height / factor()];

    function drawOriginal() {
        const c = input.getContext('2d');
        c.putImageData(original, 0, 0);
        if (!overlay.checked) return;
        const scale = factor();
        const unit = input.width / (input.getBoundingClientRect().width || input.width);
        const pix = (x, y) => [x * scale, y * scale];
        const axis = anchors.map(([x, y]) => x - y);
        c.lineWidth = 2.5 * unit;
        if (fit) {
            const path = fit.path;
            for (let i = 1; i < path.length; i++) {
                const [t, p] = path[i],
                    [a, b] = path[i - 1];
                c.strokeStyle = t < axis[1] || (!fit.missing && t > axis[2]) ? '#00b7ff' : '#ff921c';
                c.beginPath();
                c.moveTo(...pix((a + b) / 2, (b - a) / 2));
                c.lineTo(...pix((t + p) / 2, (p - t) / 2));
                c.stroke();
            }
        }
        c.font = 'bold ' + 12 * unit + 'px sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        const radius = 10 * unit;
        anchors.forEach(([x, y], i) => {
            const [a, b] = pix(x, y);
            const u = clamp(a, radius, input.width - radius);
            const v = clamp(b, radius, input.height - radius);
            c.beginPath();
            c.arc(u, v, radius, 0, 2 * Math.PI);
            c.fillStyle = i === active ? '#ac4300' : '#064949';
            c.fill();
            c.strokeStyle = '#fff';
            c.lineWidth = 1.6 * unit;
            c.stroke();
            c.fillStyle = '#fff';
            c.fillText(String(i + 1), u, v);
        });
    }

    function preview() {
        if (!original) return;
        const value = Number(amount.value);
        $('curlValue').textContent = value + '%';
        const pixels = new ImageData(original.data.slice(), original.width, original.height);
        if (fit) PaperCurl.apply(pixels, fit, value / 100, white.checked);
        output.getContext('2d').putImageData(pixels, 0, 0);
        $('curlApply').disabled = !fit || !value;
    }

    function refresh(auto = false) {
        fit = auto ? PaperCurl.detect(original) : PaperCurl.detect(original, anchors, missing.checked);
        if (fit && auto) {
            anchors = fit.anchors.map((p) => p.slice());
            missing.checked = fit.missing;
        }
        note.classList.toggle('warn', !fit || fit.missing);
        note.textContent = !fit
            ? '윤곽을 확정하지 못했습니다. 점을 종이 경계에 맞추거나 말림이 없으면 닫으세요.'
            : fit.missing
              ? '윗변이 잘려 왼쪽 변으로 추정했습니다. 글자가 반대로 휘면 강도를 낮추세요.'
              : '파란색은 종이 가장자리, 주황색은 겹친 부분입니다. 점을 끌어 윤곽을 조정하세요.';
        drawOriginal();
        preview();
    }

    $('curlBtn').onclick = () => {
        original = readPhoto(maxSize, false);
        const scale = factor();
        input.width = output.width = Math.round(scale * 1910);
        input.height = output.height = Math.min(original.height, Math.round(scale * 1940));
        const same = curlState && curlState.direction === turn;
        anchors = same
            ? curlState.fit.anchors.map((p) => p.slice())
            : [
                  [180, 1580],
                  [360, 650],
                  [770, 220],
                  [1670, 95]
              ].map(([x, y]) => [x, Math.min(y, visible()[1] - 45)]);
        amount.value = same ? Math.round(curlState.strength * 100) : 88;
        missing.checked = same ? curlState.fit.missing : false;
        white.checked = same ? curlState.white : true;
        overlay.checked = true;
        $('curlRemove').hidden = !curlState;
        dialog.showModal();
        refresh(!same);
    };

    function point(e) {
        const r = input.getBoundingClientRect(),
            [w, h] = visible();
        return [
            clamp(((e.clientX - r.left) * w) / r.width, 0, w - 1),
            clamp(((e.clientY - r.top) * h) / r.height, 0, h - 1)
        ];
    }
    input.onpointerdown = (e) => {
        if (!e.isPrimary || e.button !== 0 || !overlay.checked) return;
        const [x, y] = point(e);
        const dist = anchors.map(([u, v]) => Math.hypot(u - x, v - y));
        const min = Math.min(...dist);
        if (min > (31 * visible()[0]) / input.getBoundingClientRect().width) return;
        active = dist.indexOf(min);
        input.setPointerCapture(e.pointerId);
        drawOriginal();
    };
    input.onpointermove = (e) => {
        if (active < 0 || !e.isPrimary) return;
        anchors[active] = point(e);
        if (!frame)
            frame = requestAnimationFrame(() => {
                frame = null;
                if (original) refresh();
            });
    };
    input.onlostpointercapture = () => {
        active = -1;
        if (original) drawOriginal();
    };
    white.onchange = amount.oninput = preview;
    missing.onchange = () => refresh();
    overlay.onchange = drawOriginal;
    $('curlAuto').onclick = () => refresh(true);
    $('curlCancel').onclick = () => dialog.close();
    dialog.onclose = () => {
        cancelAnimationFrame(frame);
        frame = null;
        active = -1;
        original = fit = anchors = null;
        input.width = output.width = 1;
    };
    function apply(state) {
        remember();
        curlState = state;
        dialog.close();
        source = readPhoto(maxSize);
        rebuild();
        message(
            state
                ? '종이 말림을 보정하고 글줄을 다시 찾았습니다. 모서리와 글자를 확인하세요.'
                : '말림 보정을 해제하고 글줄을 다시 찾았습니다.'
        );
    }
    $('curlApply').onclick = () => {
        if (fit) apply({ fit, strength: Number(amount.value) / 100, white: white.checked, direction: turn });
    };
    $('curlRemove').onclick = () => apply(null);
})();
