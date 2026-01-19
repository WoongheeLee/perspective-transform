const fileInput = document.getElementById('fileInput');
const sourceCanvas = document.getElementById('sourceCanvas');
const resultCanvas = document.getElementById('resultCanvas');
const downloadBtn = document.getElementById('downloadBtn');
const resetBtn = document.getElementById('resetBtn');
const autoDetectBtn = document.getElementById('autoDetectBtn');
const sourceCtx = sourceCanvas.getContext('2d');
const resultCtx = resultCanvas.getContext('2d');

let image = null;
let points = [];
let draggingPoint = null;
let scale = 1; // 화면 표시용 스케일
let cvReady = false; // OpenCV.js 로딩 상태
const pointRadius = 8;

// OpenCV.js 로딩 완료 콜백
window.onOpenCvReady = function() {
    cvReady = true;
    console.log('OpenCV.js is ready');
}

// 이미지 업로드
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
            image = new Image();
            image.onload = () => {
                initializeCanvas();
                downloadBtn.disabled = false;
                autoDetectBtn.disabled = !cvReady;
            };
            image.src = event.target.result;
        };
        reader.readAsDataURL(file);
    }
});

// 캔버스 초기화
function initializeCanvas() {
    const maxWidth = 600;
    scale = Math.min(1, maxWidth / image.width); // 전역 변수에 저장
    sourceCanvas.width = image.width * scale;
    sourceCanvas.height = image.height * scale;

    const padding = 20;
    points = [
        { x: padding, y: padding },
        { x: sourceCanvas.width - padding, y: padding },
        { x: sourceCanvas.width - padding, y: sourceCanvas.height - padding },
        { x: padding, y: sourceCanvas.height - padding }
    ];

    drawSourceCanvas();
    performTransform();

    // 자동 감지 실행
    if (cvReady) {
        performAutoDetect();
    }
}

// 원본 캔버스 그리기
function drawSourceCanvas() {
    sourceCtx.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
    sourceCtx.drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);

    sourceCtx.strokeStyle = '#00ff00';
    sourceCtx.lineWidth = 2;
    sourceCtx.beginPath();
    sourceCtx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
        sourceCtx.lineTo(points[i].x, points[i].y);
    }
    sourceCtx.closePath();
    sourceCtx.stroke();

    points.forEach((point, index) => {
        sourceCtx.fillStyle = '#0066ff';
        sourceCtx.beginPath();
        sourceCtx.arc(point.x, point.y, pointRadius, 0, Math.PI * 2);
        sourceCtx.fill();

        sourceCtx.fillStyle = 'white';
        sourceCtx.font = 'bold 12px Arial';
        sourceCtx.textAlign = 'center';
        sourceCtx.textBaseline = 'middle';
        sourceCtx.fillText((index + 1).toString(), point.x, point.y);
    });
}

// 마우스 이벤트
sourceCanvas.addEventListener('mousedown', (e) => {
    const rect = sourceCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    for (let i = 0; i < points.length; i++) {
        const dx = x - points[i].x;
        const dy = y - points[i].y;
        if (Math.sqrt(dx * dx + dy * dy) <= pointRadius) {
            draggingPoint = i;
            break;
        }
    }
});

sourceCanvas.addEventListener('mousemove', (e) => {
    if (draggingPoint !== null) {
        const rect = sourceCanvas.getBoundingClientRect();
        const x = Math.max(0, Math.min(sourceCanvas.width, e.clientX - rect.left));
        const y = Math.max(0, Math.min(sourceCanvas.height, e.clientY - rect.top));

        points[draggingPoint] = { x, y };
        drawSourceCanvas();
        performTransform();
    }
});

sourceCanvas.addEventListener('mouseup', () => {
    draggingPoint = null;
});

sourceCanvas.addEventListener('mouseleave', () => {
    draggingPoint = null;
});

// Perspective Transform
function performTransform() {
    const width = Math.round(Math.max(
        distance(points[0], points[1]),
        distance(points[2], points[3])
    ));
    const height = Math.round(Math.max(
        distance(points[0], points[3]),
        distance(points[1], points[2])
    ));

    resultCanvas.width = width;
    resultCanvas.height = height;

    const dstPoints = [
        [0, 0],
        [width - 1, 0],
        [width - 1, height - 1],
        [0, height - 1]
    ];

    const srcPoints = points.map(p => [p.x, p.y]);

    // 역변환 행렬 필요: 결과 좌표 -> 원본 좌표
    const matrix = getPerspectiveTransform(dstPoints, srcPoints);

    // 순수한 이미지 데이터만 가져오기 (선과 핸들러 제외)
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = sourceCanvas.width;
    tempCanvas.height = sourceCanvas.height;
    const tempCtx = tempCanvas.getContext('2d');
    tempCtx.drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);
    const srcImageData = tempCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);

    const dstImageData = resultCtx.createImageData(width, height);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const srcCoord = transformPoint(matrix, x, y);
            const color = bilinearSample(srcImageData, srcCoord[0], srcCoord[1]);

            const idx = (y * width + x) * 4;
            dstImageData.data[idx] = color[0];
            dstImageData.data[idx + 1] = color[1];
            dstImageData.data[idx + 2] = color[2];
            dstImageData.data[idx + 3] = color[3];
        }
    }

    resultCtx.putImageData(dstImageData, 0, 0);
}

function distance(p1, p2) {
    return Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2);
}

// Perspective transform 행렬 계산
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

// 점 변환
function transformPoint(matrix, x, y) {
    const w = matrix[2][0] * x + matrix[2][1] * y + matrix[2][2];
    return [
        (matrix[0][0] * x + matrix[0][1] * y + matrix[0][2]) / w,
        (matrix[1][0] * x + matrix[1][1] * y + matrix[1][2]) / w
    ];
}

// 바이리니어 보간
function bilinearSample(imageData, x, y) {
    const width = imageData.width;
    const height = imageData.height;

    if (x < 0 || x >= width - 1 || y < 0 || y >= height - 1) {
        return [0, 0, 0, 0];
    }

    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = x0 + 1;
    const y1 = y0 + 1;

    const dx = x - x0;
    const dy = y - y0;

    const getPixel = (px, py) => {
        const idx = (py * width + px) * 4;
        return [
            imageData.data[idx],
            imageData.data[idx + 1],
            imageData.data[idx + 2],
            imageData.data[idx + 3]
        ];
    };

    const c00 = getPixel(x0, y0);
    const c10 = getPixel(x1, y0);
    const c01 = getPixel(x0, y1);
    const c11 = getPixel(x1, y1);

    return [
        Math.round(c00[0] * (1 - dx) * (1 - dy) + c10[0] * dx * (1 - dy) + c01[0] * (1 - dx) * dy + c11[0] * dx * dy),
        Math.round(c00[1] * (1 - dx) * (1 - dy) + c10[1] * dx * (1 - dy) + c01[1] * (1 - dx) * dy + c11[1] * dx * dy),
        Math.round(c00[2] * (1 - dx) * (1 - dy) + c10[2] * dx * (1 - dy) + c01[2] * (1 - dx) * dy + c11[2] * dx * dy),
        Math.round(c00[3] * (1 - dx) * (1 - dy) + c10[3] * dx * (1 - dy) + c01[3] * (1 - dx) * dy + c11[3] * dx * dy)
    ];
}

// 원본 해상도로 변환 (다운로드용)
function performHighResTransform() {
    // 압축된 좌표를 원본 좌표로 변환
    const originalPoints = points.map(p => ({
        x: p.x / scale,
        y: p.y / scale
    }));

    // 원본 크기로 결과 이미지 크기 계산
    const width = Math.round(Math.max(
        distanceOriginal(originalPoints[0], originalPoints[1]),
        distanceOriginal(originalPoints[2], originalPoints[3])
    ));
    const height = Math.round(Math.max(
        distanceOriginal(originalPoints[0], originalPoints[3]),
        distanceOriginal(originalPoints[1], originalPoints[2])
    ));

    // 고해상도 캔버스 생성
    const highResCanvas = document.createElement('canvas');
    highResCanvas.width = width;
    highResCanvas.height = height;
    const highResCtx = highResCanvas.getContext('2d');

    const dstPoints = [
        [0, 0],
        [width - 1, 0],
        [width - 1, height - 1],
        [0, height - 1]
    ];

    const srcPoints = originalPoints.map(p => [p.x, p.y]);
    const matrix = getPerspectiveTransform(dstPoints, srcPoints);

    // 원본 이미지 데이터 가져오기
    const originalCanvas = document.createElement('canvas');
    originalCanvas.width = image.width;
    originalCanvas.height = image.height;
    const originalCtx = originalCanvas.getContext('2d');
    originalCtx.drawImage(image, 0, 0);
    const srcImageData = originalCtx.getImageData(0, 0, image.width, image.height);

    const dstImageData = highResCtx.createImageData(width, height);

    // 변환 수행
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const srcCoord = transformPoint(matrix, x, y);
            const color = bilinearSample(srcImageData, srcCoord[0], srcCoord[1]);

            const idx = (y * width + x) * 4;
            dstImageData.data[idx] = color[0];
            dstImageData.data[idx + 1] = color[1];
            dstImageData.data[idx + 2] = color[2];
            dstImageData.data[idx + 3] = color[3];
        }
    }

    highResCtx.putImageData(dstImageData, 0, 0);
    return highResCanvas;
}

function distanceOriginal(p1, p2) {
    return Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2);
}

// 자동 문서 경계 감지 실행 함수
function performAutoDetect() {
    if (!cvReady || !image) return;

    try {
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = sourceCanvas.width;
        tempCanvas.height = sourceCanvas.height;
        const tempCtx = tempCanvas.getContext('2d');
        tempCtx.drawImage(image, 0, 0, tempCanvas.width, tempCanvas.height);

        let src = cv.imread(tempCanvas);
        let detectedCorners = null;

        // 방법 1: Canny Edge Detection
        detectedCorners = detectWithCanny(src);

        // 방법 2: Adaptive Threshold (방법 1 실패 시)
        if (!detectedCorners) {
            detectedCorners = detectWithAdaptiveThreshold(src);
        }

        // 방법 3: 최후의 수단 - 가장 큰 윤곽선의 외접 사각형
        if (!detectedCorners) {
            detectedCorners = detectWithBoundingRect(src);
        }

        if (detectedCorners) {
            points = sortCorners(detectedCorners);
            drawSourceCanvas();
            performTransform();
        }

        src.delete();

    } catch (error) {
        console.error('자동 감지 오류:', error);
    }
}

// 자동 감지 버튼 클릭 이벤트
autoDetectBtn.addEventListener('click', () => {
    performAutoDetect();
});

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

            if (area < minArea) continue;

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

            if (area < minArea) continue;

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

    try {
        cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
        cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
        cv.Canny(blurred, edges, 30, 100);

        cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

        let maxArea = 0;
        let maxContour = null;

        for (let i = 0; i < contours.size(); i++) {
            const contour = contours.get(i);
            const area = cv.contourArea(contour);
            if (area > maxArea) {
                maxArea = area;
                maxContour = contour;
            }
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

// 다운로드
downloadBtn.addEventListener('click', () => {
    const highResCanvas = performHighResTransform();
    const link = document.createElement('a');
    link.download = 'perspective-transform-result.png';
    link.href = highResCanvas.toDataURL();
    link.click();
});

// 초기화
resetBtn.addEventListener('click', () => {
    image = null;
    points = [];
    scale = 1;
    sourceCtx.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
    resultCtx.clearRect(0, 0, resultCanvas.width, resultCanvas.height);
    fileInput.value = '';
    downloadBtn.disabled = true;
    autoDetectBtn.disabled = true;
});
