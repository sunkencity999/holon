// Theme illustrations. Draw only while visible. The three marks correspond
// to work surfaces, not invented sensor readings.
;(() => {
'use strict';
const tau=2*Math.PI;
const {sin,cos}=Math;
function seed(n){return ()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296)}
function soundings(c,w,h,step,amount){
  const R=Math.min(h*.397,w*.358), X=w*.472,Y=h*.49;
  const sea=(x,y)=>{
    const a=x/R,b=y/R;
    return 1.2*sin(2.6*a+1.6*b+.8*sin(3*b-1.6*a))+.65*cos(3.4*b+.95*sin(3*a-.5*b))
       +1.2*cos(1.25*a-2.8*b+.9*cos(a-3.6*b))+.22*sin(7.1*a+5*b+.9*cos(5*b))
       +.07*sin(11*a-9*b)+.045*sin(21*a+17*b);
  };
  c.save();c.translate(X,Y);
  const range=R*1.6;
  const f=c.createRadialGradient(0,0,3,0,0,range);
  f.addColorStop(0,'#0b434c');f.addColorStop(.5,'#0b4651');f.addColorStop(1,'#082b36');
  c.fillStyle=f;c.fillRect(-X,-Y,w,h);
  const S=3,cols=Math.ceil(w/S)+1,rows=Math.ceil(h/S)+1;
  const map=new Float32Array(cols*rows);
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++)map[j*cols+i]=sea(i*S-X,j*S-Y);
  for(let k=-4;k<=4;k+=.155){
    c.beginPath();
    for(let j=0;j<rows-1;j++){
      const v=j*S-Y;
      let a=map[j*cols],b=map[(j+1)*cols];
      for(let i=0;i<cols-1;i++){
        const u=i*S-X,d=map[j*cols+i+1],e=map[(j+1)*cols+i+1];
        let start=true;
        function point(x,y){if(start)c.moveTo(x,y);else c.lineTo(x,y);start=!start}
        if((a>k)!=(d>k))point(u+S*(k-a)/(d-a),v);
        if((d>k)!=(e>k))point(u+S,v+S*(k-d)/(e-d));
        if((b>k)!=(e>k))point(u+S*(k-b)/(e-b),v+S);
        if((a>k)!=(b>k))point(u,v+S*(k-a)/(b-a));
        a=d;b=e;
      }
    }
    c.strokeStyle='rgba(74,216,203,'+(amount*(.15+.14*cos(k)+.1)) +')';
    c.lineWidth=Math.round(k/.155)%5===0?1.3:.57;c.stroke();
  }
  const lens=c.createRadialGradient(0,0,0,0,0,R*1.5);
  lens.addColorStop(0,'#031823ed');lens.addColorStop(.63,'#03161e99');lens.addColorStop(.72,'#061e2651');lens.addColorStop(1,'#021a2380');
  c.fillStyle=lens;c.fillRect(-X,-Y,w,h);
  function line(x,y,a,b,co,l=1){c.strokeStyle=co;c.lineWidth=l;c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.stroke()}
  function arc(r,co,l=1,a=0,b=tau){c.strokeStyle=co;c.lineWidth=l;c.beginPath();c.arc(0,0,r,a,b);c.stroke()}
  for(let i=-8;i<9;i++){
    const d=R*i*.25;
    line(d,-Y,d,h-Y,'#aee4da16',.6);line(-X,d,w-X,d,'#aee4da16',.6)
  }
  arc(R,'#80dbc485');arc(R*1.085,'#5ea5a48a',.7);arc(R*.75,'#73b1ac64',.75);
  c.setLineDash([2,4]);arc(R*.5,'#b1f5df99',.8);arc(R*.25,'#b1f5df75',.8);c.setLineDash([]);
  for(let i=0;i<144;i++){
    let a=tau*i/144;
    const big=i%12===0,L=R+(big?R*.074:R*(i%3===0?.046:.017));
    line(R*cos(a),R*sin(a),L*cos(a),L*sin(a),big?'#a9eedb':'#72d1ca94',big?1.5:1)
  }
  for(let i=0;i<4;i++){
    let a=tau*i/4;
    arc(R*.94,'#a3f9e3',2,a+.035,a+.085);arc(R*.94,'#a3f9e3',2,a-.085,a-.035);
  }
  const pts=[[-.62,.39],[-.2,-.06],[.36,-.38]];
  const p=pts[step],theta=Math.atan2(p[1],p[0]);
  for(let i=0;i<45;i++){const a=theta-i*.014;c.beginPath();c.moveTo(0,0);c.arc(0,0,R*.993,a-.016,a);c.closePath();c.fillStyle='rgba(77,241,203,'+(.2*(1-i/45))+')';c.fill()}
  line(0,0,R*.99*cos(theta),R*.99*sin(theta),'#b4ffe8',1.25);
  arc(R*1.04,'#90ffe3',3,theta-.12,theta+.13);
  c.setLineDash([3,3]);
  c.beginPath();c.moveTo(-R*.92,R*.34);pts.forEach(([x,y])=>c.lineTo(R*x,R*y));c.strokeStyle='#b4fcde';c.lineWidth=1.2;c.stroke();c.setLineDash([]);
  pts.forEach(([x,y],i)=>{
    c.save();c.translate(x*R,y*R);
    const col=i===step?'#ff9560':'#9eebd4';
    if(i===step){arc(13,'#ff8f5399',1.2);arc(19,'#ff8f5348',1);c.shadowColor='#ff7846';c.shadowBlur=12}
    c.fillStyle=col;c.beginPath();c.arc(0,0,i===step?5:3,0,tau);c.fill();c.shadowBlur=0;
    if(R>103){c.font='bold 10px monospace';c.fillStyle=col;c.fillText(['HOME','DESK','TASKS'][i],8,18)}
    c.restore()
  });
  c.fillStyle='#e3fff8';c.beginPath();c.arc(0,0,2.4,0,tau);c.fill();
  c.restore()
}
function ferry(c,w,h,phase,amount){
  let rand=seed(401);
  const paper='#f5e8c8',blue='#1d4097',red='#f45a31';
  const box=(x,y,a,b,color)=>{c.fillStyle=color;c.fillRect(x,y,a,b)};
  const poly=(pts,col)=>{c.fillStyle=col;c.beginPath();pts.forEach(([x,y])=>c.lineTo(x,y));c.closePath();c.fill()};
  box(0,0,w,h,paper);
  const x0=w*.62,y0=h*.375,r=Math.min(h*.35,w*.32);
  c.fillStyle=red;c.beginPath();c.arc(x0,y0,r,0,tau);c.fill();
  c.save();c.beginPath();c.arc(x0,y0,r,0,tau);c.clip();
  for(let i=0;i<65;i++)box(rand()*w,rand()*h,w*.36*rand(),rand()*1.2,'#fff4dd74');
  c.restore();
  for(let i=0;i<5;i++){
    let points=[[0,h]];
    const offset=rand()*9;
    for(let x=0;x<=w+1;x++)points.push([x,h*(.44+i*.047+.088*sin(x/w*4.8+offset)+.043*sin(x/w*12+offset)+.009*sin(.26*x)+.012*rand())]);
    points.push([w,h]);poly(points,['#1f3a9628','#15398d4d','#1b3a986e','#183ea399','#16348ba3'][i])
  }
  const horizon=h*.645;
  box(0,horizon,w,h-horizon,blue);
  for(let i=0;i<370;i++)box(w*rand(),horizon+h*.35*rand(),rand()*.15*w,.4+rand()*1.1,'#eee7d599');
  for(let i=0;i<140;i++){
    const y=rand(),x=(rand()-.5)*(r*.65+r*y);
    box(x0+x,horizon+h*.35*y,w*.09*rand(),rand()*1.9,rand()>.5?'#ff7349':'#fce8b9')
  }
  c.save();c.translate(w*.087,h*.67);const s=Math.min(w/310,h/176);c.scale(s,s);
  poly([[0,-13],[186,-13],[165,7],[14,7]],'#0e2254');
  box(19,-33,142,20,paper);box(33,-51,104,18,paper);
  box(70,-65,28,14,blue);box(70,-67,28,5,red);box(112,-72,2,23,blue);
  box(112,-70,11,5,red);
  for(let i=0;i<12;i++)box(23+11.5*i,-29,8,7,blue);
  for(let i=0;i<9;i++)box(37+11*i,-46,8,7,'#122965');
  box(26,-54,118,3,blue);box(14,-36,152,3,blue);box(14,-17,153,3,red);
  c.restore();
  for(let i=0;i<5;i++){
    let x=(.14+.27*rand())*w,y=(.1+.18*rand())*h;
    c.beginPath();c.moveTo(x-6,y);c.lineTo(x,y+2);c.lineTo(x+6,y-2);c.strokeStyle=blue;c.lineWidth=1.4;c.stroke();
  }
  for(let j=0;j<h;j+=3.6)for(let i=0;i<w;i+=3.6){
    c.fillStyle='rgba(16,26,91,'+(.15*amount)+')';c.beginPath();c.arc(i+(j%7.2>2?1:0),j,.78,0,tau);c.fill();
  }
  for(let i=0;i<w*h*.21*amount;i++)box(rand()*w,rand()*h,.8+rand(),rand()+.5,rand()>.53?'#fff9e13d':'#0f143f22');
}

function draw(canvas,theme,index) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const ratio=Math.min(2,window.devicePixelRatio||1);
  const key=[theme,index,w,h,ratio].join('/');
  if(canvas.dataset.frame===key)return;
  canvas.dataset.frame=key;
  canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  const c=canvas.getContext('2d');
  c.scale(ratio,ratio);
  if(theme==='hadal')return soundings(c,w,h,index,.93);
  if(theme==='riso')return ferry(c,w,h,index,.92);
  const accent=getComputedStyle(canvas).color;
  c.strokeStyle=c.fillStyle=accent;
  c.lineWidth=1.4;c.translate(w/2,h/2);
  const r=Math.min(w,h)*.39;
  if(theme==='relay'){
    for(let x=-w/2;x<w/2;x+=5){
      c.fillRect(x,-1,3,2);
      c.fillRect(x,h*.28,1,Math.abs(x%40)<5?10:4);
    }
    return;
  }
  if(theme==='canopy'||theme==='kintsugi'){
    const rand=seed(theme==='canopy'?32:51);
    function branch(x,y,a,len,n){
      c.beginPath();c.moveTo(x,y);
      x+=len*cos(a);y+=len*sin(a);
      c.lineWidth=n*.5;c.lineTo(x,y);c.stroke();
      if(n===1){
        if(theme==='canopy'){c.beginPath();c.ellipse(x,y,r*.10,r*.032,a,0,tau);c.fill()}
      }else{
        branch(x,y,a-.75*rand(),len*.75,n-1);
        branch(x,y,a+.75*rand(),len*.77,n-1)
      }
    }
    branch(0,r,-Math.PI/2,.45*r,8);
  }else if(theme==='strata'){
    for(let i=-18;i<18;i++){
      c.beginPath();
      for(let x=-w/2;x<w/2;x+=2)c.lineTo(x,r*(i/16+.21*sin(x*4/r+i*.1)+.06*sin(x*8/r+i*.21)));
      c.lineWidth=i%6===0?2:.7;c.stroke();
    }
  }else if(theme==='monolith'){
    for(let i=-15;i<=15;i++)c.fillRect(i*r*.064,-r*.7+Math.abs(i)*2,r*.036,r*1.4-4*Math.abs(i));
  }else{
    for(let i=1;i<=6;i++){
      c.beginPath();c.ellipse(0,0,i*r/6,i*r*.125,.35,0,tau);c.stroke();
      const a=i*2+index;c.beginPath();c.arc(i*r/6*cos(a+.35),i*r*.125*sin(a+.35),i===index+1?7:3,0,tau);c.fill()
    }
  }
}
window.holon.illustrate=draw;
window.holon.samples={
  "yako": [
    "#05060c",
    "#d9e4ff",
    "#36e6ff"
  ],
  "canopy": [
    "#ecf3e7",
    "#173928",
    "#176345"
  ],
  "ghost": [
    "#f7f7f3",
    "#131313",
    "#181818"
  ],
  "hadal": [
    "#04161f",
    "#ecf9f6",
    "#83f7d8"
  ],
  "kintsugi": [
    "#1d1d1b",
    "#f1eadd",
    "#e0b865"
  ],
  "monolith": [
    "#101113",
    "#f2f2ef",
    "#f9faeb"
  ],
  "orrery": [
    "#15142a",
    "#ffeccc",
    "#f7c074"
  ],
  "relay": [
    "#202124",
    "#fff2da",
    "#ffb44b"
  ],
  "riso": [
    "#f6f0df",
    "#162645",
    "#223f9b"
  ],
  "strata": [
    "#eee9d9",
    "#312e23",
    "#92401a"
  ],
  "yako-ii": [
    "#070e1b",
    "#f0f6ff",
    "#41eee5"
  ]
};
})();
