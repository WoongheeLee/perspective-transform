const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('./dewarp.js');

function sheet(width, height, sample) {
    const data = new Uint8ClampedArray(width*height*4);
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        data[i] = data[i+1] = data[i+2] = sample(x,y);
        data[i+3] = 255;
    }
    return {width,height,data};
}

const w = 640, h = 870;
const bend = x => 28*Math.sin((x-25)*Math.PI/590);
function curved(x,y) {
    const baseline = Math.round(y-bend(x));
    if (x<22 || x>w-22 || baseline<65 || baseline>810) return 240;
    if (baseline%55<10 && x%17>4 && x%100>6) return 22;
    return 240;
}

test('independent paper edges survive a hidden corner and a cropped bottom', () => {
    const src = sheet(w,h,(x,y) => {
        if (x<100 && y<160) return 135;
        if (y<50+.05*x || x<85-.09*y || x>540+.08*y) return 65;
        return 218;
    });
    const corners=D.paperCorners(src);
    assert.ok(corners);
    const wanted=[[80,54],[546,77],[610,869],[7,869]];
    corners.forEach(({x,y},i)=>{
        assert.ok(Math.abs(x-wanted[i][0])<7 && Math.abs(y-wanted[i][1])<7);
    });
});

test('dark text without a page border keeps the full photo', () => {
    assert.equal(D.paperCorners(sheet(w,h,curved)), null);
});
