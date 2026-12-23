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

const I = [[1,0,0],[0,1,0],[0,0,1]];
const w = 640, h = 870;
const bend = x => 28*Math.sin((x-25)*Math.PI/590);
function curved(x,y) {
    const baseline = Math.round(y-bend(x));
    if (x<22 || x>w-22 || baseline<65 || baseline>810) return 240;
    if (baseline%55<10 && x%17>4 && x%100>6) return 22;
    return 240;
}

test('automatic lines reduce vertical variation on synthetic bent rows', () => {
    const original = sheet(w,h,curved);
    const guides = D.detect(original);
    assert.ok(guides.length >= 5);
    assert.ok(D.valid(guides,w,h));
    const fixed = D.render(original,sheet(w,h,()=>0),I,guides,w,h);
    function variance(img) {
        let sum=0, count=0;
        for (let row=165;row<=660;row+=55) {
            const centers=[];
            for (let x=32;x<w-32;x++) {
                let mass=0,weighted=0;
                for (let y=row-5;y<row+44;y++) if (img.data[(y*w+x)*4]<105) {
                    weighted+=y; mass++;
                }
                if (mass) centers.push(weighted/mass);
            }
            assert.ok(centers.length>200);
            const avg=centers.reduce((a,b)=>a+b)/centers.length;
            sum+=centers.reduce((v,y)=>v+(y-avg)**2,0);
            count+=centers.length;
        }
        return Math.sqrt(sum/count);
    }
    const a=variance(original), b=variance(fixed);
    console.log('row height standard deviation (px)',a.toFixed(2),b.toFixed(2));
    assert.ok(b < a*.25);
});

test('blank paper and shadows do not generate rows', () => {
    assert.deepEqual(D.detect(sheet(w,h,(x,y)=>140+80*x/w+20*y/h)),[]);
});

test('manual curves keep the image boundaries fixed and reject crossing lines', () => {
    const arc = D.guide([{x:25,y:111},{x:173,y:155},{x:593,y:113}]);
    const second = D.guide([{x:55,y:150},{x:303,y:123},{x:565,y:150}]);
    assert.ok(!D.valid([arc,second],w,h));
    const map = D.columnMap([arc],w,h,2*w-1,2*h-1);
    for(const x of [0,50,346,1200,2*w-2]) {
        const ys=map(x);
        assert.equal(ys[0],0);
        assert.equal(ys.at(-1),2*h-2);
        for(let i=1;i<ys.length;i++) assert.ok(ys[i]>ys[i-1]);
        const source=ys[Math.round(arc.target*2)]/2;
        const line=D.pathY(arc.points,x/2);
        if (x/2>=25 && x/2<=593) assert.ok(Math.abs(source-line)<1);
        else { // correction fades beyond the ends of the marked segment
            assert.ok(source >= line-.4 && source <= arc.target+.4);
        }
    }
});

test('identity preserves every pixel at the right and bottom edges too', () => {
    const src=sheet(13,19,(x,y)=>x*y);
    const dst=D.render(src,sheet(13,19,()=>0),I,[],13,19);
    assert.deepEqual(dst.data,src.data);
});

test('scan flattens gray paper without washing out dark writing', () => {
    const im=sheet(128,128,(x,y)=> (x===42&&y>16&&y<109) ? 20 : 139+x*.44);
    D.scan(im);
    assert.ok(im.data[(60*128+42)*4]<30);
    assert.ok(im.data[(66*128+30)*4]>248);
});

test('automatic vertical guide straightens a curved table border', () => {
    const src = sheet(w,h,(x,y) => Math.abs(x-213-15*Math.sin(Math.PI*y/h))<1.4 ? 16 : 238);
    const cols = D.detect(src,true);
    assert.equal(cols.length,1);
    assert.ok(D.valid(cols,h,w));
    const dst = D.render(src,sheet(w,h,()=>0),I,[],w,h,cols);
    function spread(image) {
        const centers = [];
        for (let y=40;y<h-40;y++) {
            let sum=0, n=0;
            for (let x=200;x<=245;x++) {
                if (image.data[4*(y*w+x)] < 127) { sum += x; n++; }
            }
            assert.ok(n>0);
            centers.push(sum/n);
        }
        const mean = centers.reduce((s,x)=>s+x,0)/centers.length;
        return Math.sqrt(centers.reduce((s,x)=>s+(x-mean)**2,0)/centers.length);
    }
    const before=spread(src), after=spread(dst);
    console.log('column position standard deviation (px)',before.toFixed(2),after.toFixed(2));
    assert.ok(after < before*.25);
});

test('manual guides require strictly increasing point positions', () => {
    const invalid = D.guide([{x:25,y:120},{x:25,y:130},{x:380,y:130}]);
    assert.equal(D.valid([invalid],w,h),false);
});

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
