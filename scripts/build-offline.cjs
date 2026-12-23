'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n');

// Keep the page's script order. The local detector also works without OpenCV.js.
function buildOffline() {
    const policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src blob: data:";
    const html = read('index.html')
        .replace('<meta charset="utf-8">', tag =>
            tag + '\n    <meta http-equiv="Content-Security-Policy" content="' + policy + '">')
        .replace('    <link rel="stylesheet" href="styles.css">', () =>
            '<style>\n' + read('styles.css') + '\n</style>')
        .replace(/<script async src="https:\/\/docs\.opencv\.org\/[^"]+\/opencv\.js"><\/script>/, '')
        .replace(/<script src="([\w-]+\.js)"><\/script>/g, (_, name) =>
            '<script>\n' + read(name) + '\n</script>');

    if (!html.includes(policy) || /<script\b[^>]*\bsrc\s*=|<link\b[^>]*\bhref\s*=/i.test(html)) {
        throw new Error('오프라인 파일의 보안 정책과 외부 리소스를 확인하세요.');
    }
    return html;
}

if (require.main === module) {
    const [output, ...extra] = process.argv.slice(2);
    if (!output || extra.length || !/\.html?$/i.test(output)) {
        console.error('node scripts/build-offline.cjs <새 파일.html>');
        process.exitCode = 1;
    } else {
        fs.writeFileSync(output, buildOffline(), { flag: 'wx' });
    }
}

module.exports = { buildOffline };
