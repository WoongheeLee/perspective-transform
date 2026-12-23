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

    return {paperCorners};
})();

if (typeof module !== 'undefined') module.exports = Dewarp;
