// Layered pixel skyline, generated locally. The sky changes with the mission.
function paintSky(canvas, seed) {
  const ctx=canvas.getContext('2d'), w=canvas.width, h=canvas.height;
  let s=seed*199+4581;
  const random=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
  const n=(a,b)=>a+Math.floor(random()*(b-a+1));
  const rect=(x,y,a,b,c)=>{ctx.fillStyle=c;ctx.fillRect(x|0,y|0,a|0,b|0)};
  const sky=[
    ['#302e68','#885198','#f28081','#ffb16a','#ffe69b','#ab5c85','#643e78','#372c5d','#171932'],
    ['#172450','#344589','#9d6ec6','#ff9a9f','#ffe5cd','#955999','#5a458e','#343468','#12172e'],
    ['#15284b','#115581','#448ca9','#ffc49c','#fff6dc','#6476a0','#35527b','#203364','#0e1833'],
    ['#17264b','#354894','#8268bc','#ee7f9e','#ffdcc1','#73528f','#3a4176','#292b5b','#101931']
  ][seed%4];
  const grad=ctx.createLinearGradient(0,0,0,70);
  [0,.38,.72,1].forEach((v,i)=>grad.addColorStop(v,sky[i]));
  ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
  for(let i=0;i<62;i++){
    let x=n(0,w),y=n(0,38);
    rect(x,y,1,1,i%3?'#ffc8ba99':'#fff5d8');
    if(!(i%19)){rect(x-1,y,3,1,'#fff6eaab');rect(x,y-1,1,3,'#fff6eaab')}
  }
  let sx=131+n(-10,16),sy=43;
  for(let r=34;r>16;r-=4) for(let y=-r;y<=r;y++){
    let k=Math.round(Math.sqrt(r*r-y*y));rect(sx-k,sy+y,2*k,1,'#ffe79112')
  }
  for(let y=-16;y<=16;y++){
    const a=Math.round(Math.sqrt(256-y*y));
    if(y>3&&y%4===0) continue;
    rect(sx-a,sy+y,a*2,1,y<4?sky[4]:'#ffc875')
  }
  for(let i=0;i<36;i++){
    let x=n(-30,208),y=n(11,58),width=n(5,38);
    let c=i%3?'#ffb4886b':'#6137744d';
    rect(x,y,width,1,c);
    for(let a=0;a<3;a++)rect(x+n(1,width-2),y-n(1,3),n(3,10),2,c);
  }
  function tower(x,y,b,layer,spike){
    const c=sky[5+layer],glow=layer>1?'#ff985b':'#ffae85';
    rect(x,y,b,h-y,c);rect(x,y,b,1,'#ffb06b55');
    rect(x+1,y-2,b-3,2,c);
    if(spike){
      rect(x+2,y-4,b-6,4,c);rect(x+(b>>1),y-spike,1,spike,c);
      rect(x+(b>>1),y-spike,1,1,'#ff9275')
    }
    rect(x,y,Math.ceil(b*.32),h-y,'#0a12342e');
    if(layer>0)for(let i=2;i<b-1;i+=3){
      for(let j=y+3;j<h;j+=3){
        if(random()>.72)rect(x+i,j,n(1,2),1,random()>.32?glow:'#969aff');
        else if(random()>.5)rect(x+i,j,1,1,'#bf9cd833');
      }
    }
  }
  for(let i=0;i<4;i++){
    for(let x=-2;x<w;){
      const b=n(4+i*2,11+i*4);
      let y=n(49+i*5,62+i*7)+Math.round(Math.max(0,32-Math.abs(sx-x))*.28);
      if(i>0&&i<3&&Math.abs(sx-x)>35&&random()>.58)y-=n(9,23);
      tower(x,y,b,i,random()>.5?n(4,12):0);x+=b+n(-1,2)
    }
  }
  tower(24,39,16,3,16);tower(17,53,12,3,6);
  tower(187,33,14,3,14);tower(202,47,13,3,5);
  for(let y=41;y<61;y+=4)rect(34,y,4,1,'#dd6478');
  for(let y=35;y<57;y+=3)rect(189,y,3,1,'#ffc570');
  for(let x=0;x<w;x+=n(6,14))rect(x,n(83,91),13,10,'#0f1427');
  for(let x=0;x<w;x++){let y=56+19*Math.sin(Math.PI*x/200);rect(x,y,1,1,'#0d153095')}
  for(let x of [11,71,174]){let y=56+19*Math.sin(Math.PI*x/200);rect(x,y-4,2,40,'#14172d');rect(x-2,y-3,6,1,'#14172d')}
}
