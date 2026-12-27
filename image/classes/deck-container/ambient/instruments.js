// Theme illustrations. Draw only while visible. The three marks correspond
// to work surfaces, not invented sensor readings.
;(() => {
'use strict';
const tau=2*Math.PI;
const {sin,cos}=Math;
function seed(n){return ()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296)}
// Static canvases, projected from back to front. The active point tracks the
// same three states as Home's heading (empty, saved work, return point).
function halo(c,x,y,r,colour){
  const light=c.createRadialGradient(x,y,0,x,y,r);
  light.addColorStop(0,colour);light.addColorStop(1,colour.slice(0,7)+'00');
  c.fillStyle=light;c.fillRect(x-r,y-r,r*2,r*2);
}
function dust(c,w,h,n){
  const rand=seed(308);
  for(let i=0;i<n;i++){
    const x=rand()*w,y=rand()*h,s=rand();
    c.fillStyle='rgba(205,246,255,'+(.18+s*.65)+')';
    c.fillRect(x,y,s+.36,s+.36);
    if(s>.966){
      c.fillRect(x-2,y+.44,5,.4);c.fillRect(x+.44,y-2,.4,5);
    }
  }
}
function soundings(c,w,h,step){
  const sky=c.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,'#03131f');sky.addColorStop(.47,'#104954');sky.addColorStop(1,'#031220');
  c.fillStyle=sky;c.fillRect(0,0,w,h);
  halo(c,.60*w,.37*h,h*.65,'#1cd5c84d');
  dust(c,w,h,180);
  const unit=Math.min(w*.40,h*.66);
  const center=.51*w;
  // A slanted cut through a valley. Compress the grid at the horizon.
  function project(x,z){
    const d=1/(1.7-.80*z);
    const a=x+.4*cos(3*z)+.15*sin(7*z);
    const ridge=1.08*Math.exp(-4*(a+.86)*(a+.86)-10*(z-.53)*(z-.53))+
      .92*Math.exp(-4*(a-.65)*(a-.65)-16*(z-.38)*(z-.38))+
      .61*Math.exp(-8*(x-.55)*(x-.55)-14*(z-.98)*(z-.98));
    const texture=1+.17*sin(10*x+8*z)+.10*cos(17*x-11*z)+.06*sin(38*x+z*13)+.03*sin(76*x-21*z);
    const relief=ridge*texture;
    return [center+unit*d*(x+.38*(z-.5)),h*(.38+z*d*.71)-unit*d*.56*relief];
  }
  let prev;
  const rows=53,cols=112;
  for(let j=0;j<=rows;j++){
    const z=j/rows,line=[];
    for(let i=0;i<=cols;i++)line.push(project((i-cols/2)*.048,z));
    c.beginPath();
    line.forEach(p=>c.lineTo(p[0],p[1]));
    c.lineTo(w*2,h*2);c.lineTo(-w,h*2);c.closePath();
    const depth=c.createLinearGradient(0,h*.14,0,h*.95);
    depth.addColorStop(0,'#15807f');depth.addColorStop(.38,'#0b4556');depth.addColorStop(1,'#031322');
    c.fillStyle=depth;c.fill();
    const wire=c.createLinearGradient(0,h*.14,0,h);
    wire.addColorStop(0,'#adfff0');wire.addColorStop(.52,'#1cacab');wire.addColorStop(1,'#136574');
    c.strokeStyle=wire;c.lineWidth=j%5 ? .67 : 1.1;c.globalAlpha=Math.min(.99,.16+z*1.66);c.stroke();
    if(prev){
      c.beginPath();
      for(let i=0;i<=cols;i+=2){
        c.moveTo(line[i][0],line[i][1]);c.lineTo(prev[i][0],prev[i][1]);
      }
      c.lineWidth=.43;c.stroke();
    }
    c.globalAlpha=1;prev=line;
  }
  const points=[[-.77,.74],[.04,.58],[.86,.49]].map(p=>project(p[0],p[1]));
  c.setLineDash([3,4]);c.strokeStyle='#adfff1ab';c.lineWidth=1;c.beginPath();
  points.forEach(p=>c.lineTo(p[0],p[1]));c.stroke();c.setLineDash([]);
  points.forEach(([x,y],i)=>{
    const on=i===step,colour=on?'#ffa571':'#80fff1',rise=on?Math.min(y-h*.17,unit*.68):unit*.21;
    const r=on?unit*.27:unit*.082;
    c.lineWidth=1;
    for(const k of on?[.38,.67,1,1.4]:[.65,1]){
      c.strokeStyle=colour+(k===1?'df':'70');
      c.beginPath();c.ellipse(x,y,r*k,r*k*.33,0,0,tau);c.stroke();
    }
    halo(c,x,y,unit*.21,colour+'77');
    c.fillStyle=colour;c.fillRect(x-.65,y-rise,1.3,rise);
    halo(c,x,y-rise,on?26:9,colour+'aa');
    c.beginPath();c.arc(x,y-rise,on?4:2.5,0,tau);c.fillStyle=on?'#fff3d9':'#bdfff9';c.fill();
    if(on){
      c.strokeStyle=colour;c.beginPath();c.arc(x,y-rise,9,0,tau);c.stroke();
      c.beginPath();c.arc(x,y-rise,14,-1.1,2.5);c.stroke();
    }
  });
  c.fillStyle='#a4ece3a1';
  for(let i=-7;i<=7;i++){
    c.fillRect(center+i*unit*.113,13,1,i%5?3:7);
    c.fillRect(12,h/2+i*h*.045,i%5?3:7,1);
  }
}
function orrery(c,w,h,step){
  const r=Math.min(w*.226,h*.335),cx=w*.5,cy=h*.5,rand=seed(816);
  halo(c,cx,cy,r*2.3,'#9060a955');dust(c,w,h,330);
  c.save();c.translate(cx,cy);c.rotate(-.34);
  const orbit=(a,b,start,end,colour,weight)=>{
    c.strokeStyle=colour;c.lineWidth=weight;c.beginPath();c.ellipse(0,0,r*a,r*b,0,start,end);c.stroke();
  };
  const sphere=(x,y,size,light,mid,shade)=>{
    const surface=c.createRadialGradient(x-size*.61,y-size*.58,0,x,y,size);
    [[0,light],[.56,mid],[.90,shade],[.98,shade],[1,mid]].forEach(s=>surface.addColorStop(s[0],s[1]));
    c.fillStyle=surface;c.beginPath();c.arc(x,y,size,0,tau);c.fill();
  };
  const rings=start=>{
    for(const [a,weight,ink] of [[1.22,.04,'#efc49a88'],[1.44,.31,'#f4ceacb3'],[1.63,.027,'#ffe2bc'],[1.75,.16,'#c0929ece'],[1.91,.01,'#fff5cb']])
      orbit(a,a*.265,start,start+Math.PI,ink,r*weight);
    for(let i=0;i<18;i++){
      const a=1.28+.54*rand();
      orbit(a,a*.265,start,start+Math.PI,i%3?'#4c25444f':'#ffe5c26e',.65);
    }
  };
  halo(c,0,0,1.31*r,'#fbc991aa');rings(Math.PI);
  sphere(0,0,r,'#fff2bd','#c7807c','#241f46');
  c.save();c.clip();
  for(let i=0;i<85;i++){
    c.beginPath();
    const y=(rand()*2-1)*r;
    c.moveTo(-r,y);c.quadraticCurveTo(0,y+.36*r,r,y);
    c.strokeStyle=i%3?'#562c5128':'#ffdbad26';c.lineWidth=rand()*r*.06;c.stroke();
  }
  orbit(1.51,.38,.15,Math.PI-.15,'#130d375e',r*.28);c.restore();
  rings(0);
  orbit(2.11,.8,0,tau,'#d8b9eb70',.8);
  for(let i=0;i<3;i++){
    const a=[2.83,4.25,.74][i],x=r*2.11*cos(a),y=r*.8*sin(a);
    if(i===step)halo(c,x,y,r*.32,'#ffce8ed6');
    sphere(x,y,r*(i===step ? .127:.063),'#fff9d1','#dda883','#5a3d67');
  }
  c.restore();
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

// Reuse one bitmap across Home rebuilds. No per-theme cache or retained
// detached view, and no redraw on a timer.
let cached=null;
function draw(canvas,theme,index) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const ratio=Math.min(2,window.devicePixelRatio||1);
  const key=[theme,index,w,h,ratio].join('/');
  if(canvas.dataset.frame===key)return;
  canvas.dataset.frame=key;
  canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  const c=canvas.getContext('2d');
  if(cached && cached.key===key){
    c.drawImage(cached.surface,0,0);
    return;
  }
  const surface=document.createElement('canvas');
  surface.width=canvas.width;surface.height=canvas.height;
  const painter=surface.getContext('2d');
  painter.scale(ratio,ratio);
  render(painter,theme,w,h,index,getComputedStyle(canvas).color);
  c.drawImage(surface,0,0);
  cached={surface,key};
}
function render(c,theme,w,h,index,accent){
  if(theme==='hadal')return soundings(c,w,h,index);
  if(theme==='riso')return ferry(c,w,h,index,.92);
  if(theme==='orrery')return orrery(c,w,h,index);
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
