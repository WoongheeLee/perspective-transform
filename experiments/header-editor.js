'use strict';

// This optional script runs after the main editor has registered its controls.
(() => {
    const button = document.createElement('button');
    button.id = 'ruleBtn';
    button.title = '윗부분에 길게 이어진 인쇄선이 있을 때만 사용하세요.';
    button.textContent = '상단선 펴기';
    $('findBtn').before(button);

    function update() {
        button.hidden = !editing || vertical;
        button.disabled = !!draft;
    }
    const changes = new MutationObserver(update);
    for (const tab of [$('linesTab'), $('addBtn')]) {
        changes.observe(tab, { attributeFilter: ['aria-pressed'] });
    }
    update();

    button.onclick = () => {
        if (!flat || !editing || vertical || draft || drag) return;
        const trial = HeaderRule.refine(flat, lines);
        if (trial.why !== 'refine') {
            const reason = {
                'already horizontal': '이미 수평에 가까운 선입니다.',
                overlap: '다른 획이 겹쳐 있습니다.',
                'no candidate': '상단에서 길게 이어진 가는 선을 찾지 못했습니다.',
                blocked: '기존 보정선과 겹칩니다.',
                unstable: '선 모양이 불규칙합니다.',
            }[trial.why];
            message(reason + ' 기존 보정을 유지합니다.');
            return;
        }
        remember();
        lines = trial.lines;
        selected = 0;
        $('compare').checked = false;
        message('상단 가로선을 따라 폈습니다. 주변 글자가 더 휘면 되돌리기를 누르세요.');
        paint();
    };
})();
