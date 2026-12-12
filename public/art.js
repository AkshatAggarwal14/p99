// P99 hardware sprites. Draw at 1x in a 2:1 isometric grid, then compact into SVG pixel runs.
globalThis.P99Art = (() => {
  const W = 96, H = 80, ink = '080e22';
  let pixels;
  function dot(x,y,c) {
    x = Math.round(x); y = Math.round(y);
    if (x>=0 && y>=0 && x<W && y<H) pixels[y][x] = c;
  }
  function rect(x,y,w,h,c) {
    for (let j=0; j<h; j++) for (let i=0; i<w; i++) dot(x+i,y+j,c);
  }
  function line(x,y,x2,y2,c,n=1) {
    const steps = Math.max(Math.abs(x2-x),Math.abs(y2-y),1);
    for(let s=0; s<=steps; s++) rect(x+(x2-x)*s/steps,y+(y2-y)*s/steps,n,n,c);
  }
  function path(c,pts,n=1) {
    for(let i=1;i<pts.length;i++) line(...pts[i-1],...pts[i],c,n);
  }
  function poly(c,pts) {
    const y = pts.map(p=>p[1]);
    for(let j=Math.min(...y);j<=Math.max(...y);j++) {
      const xx=[];
      for(let i=0;i<pts.length;i++) {
        const [x1,y1]=pts[i], [x2,y2]=pts[(i+1)%pts.length];
        if((y1>j)!=(y2>j)) xx.push(Math.round(x1+(x2-x1)*(j-y1)/(y2-y1)));
      }
      xx.sort((a,b)=>a-b);
      for(let i=0;i<xx.length;i+=2) rect(xx[i],j,xx[i+1]-xx[i]+1,1,c);
    }
    path(c,[...pts,pts[0]]);
  }
  function oval(x,y,rx,ry,c) {
    for(let i=-ry;i<=ry;i++) {
      const half = Math.round(rx*Math.sqrt(1-i*i/(ry*ry)));
      rect(x-half,y+i,2*half+1,1,c);
    }
  }
  function arc(x,y,rx,ry,c,n=1,from=0,to=360) {
    const a=[];
    for(let i=from;i<=to;i+=2) {
      const t=i*Math.PI/180;
      a.push([x+Math.round(rx*Math.cos(t)),y+Math.round(ry*Math.sin(t))]);
    }
    path(c,a,n);
  }
  // Bevelled square case, centre y on the top plane. Colours run light to dark.
  function box(x,y,w,h,p,k=4) {
    const [spec,top,edge,left,right,low]=p;
    const r=w/2, b=k/2;
    const shape=[[x-k,y-r+b],[x+k,y-r+b],[x+w,y-b],[x+w,y+b],
      [x+k,y+r-b],[x-k,y+r-b],[x-w,y+b],[x-w,y-b]];
    poly(ink,[shape[0],shape[1],shape[2],...[3,4,5,6].map(i=>[shape[i][0],shape[i][1]+h]),shape[7]]);
    poly(left,[[x-w+1,y],[x,y+r-b],[x,y+r-b+h-1],[x-w+1,y+b+h-1]]);
    poly(right,[[x,y+r-b],[x+w-1,y],[x+w-1,y+b+h-1],[x,y+r-b+h-1]]);
    rect(x-k,y+r-b,2*k+1,h,left);
    rect(x-k+2,y+r-b,2*k-3,h,right);
    path(low,[[x-w+1,y+b+h-1],[x-k,y+r-b+h-1],[x+k,y+r-b+h-1],[x+w-1,y+b+h-1]]);
    poly(top,shape);
    path(spec,[shape[7],shape[0],shape[1],shape[2]]);
    path(edge,[shape[6],shape[5],shape[4],shape[3]]);
    path(spec,[shape[6],shape[5],shape[4]]);
    line(x-w,y-b,x-w,y+b,spec);
    line(x+w,y-b,x+w,y+b,edge);
  }
  const plinth=['8393bc','394865','667cb0','26365a','182748','111c39'];
  const inset=['465b81','172645','536996','112040','0b1834','07162c'];
  const dark=['34476a','111d35','243c64','101b35','0c142b','080d1e'];
  function base(accent) {
    // Feet, chamfered chassis and the socket shared by all appliance families.
    box(48,52,38,6,dark,6);
    box(48,48,40,7,plinth,6);
    box(48,48,36,2,inset,6);
    for(const sign of [-1,1]) {
      line(48+sign*32,55,48+sign*38,52,'111a35',2);
      line(48+sign*32,54,48+sign*38,51,accent);
      line(48+sign*8,66,48+sign*16,62,'0b1430',2);
      line(48+sign*8,66,48+sign*16,62,accent);
      for(let j=0;j<3;j++) {
        const x=48+sign*(20+4*j), y=60-2*j;
        rect(x-1,y,2,3,'0d1631'); dot(x,y,accent);
      }
    }
    rect(46,67,5,3,'0b172f'); rect(47,67,3,1,accent);
  }
  function gateway() {
    base('6fffea');
    box(48,46,30,6,['7adfe6','237385','3699ab','164161','112d4b','0a1d38']);
    for(let i=0;i<4;i++) {
      rect(25+4*i,53+2*i,3,3,'0a1930');
      rect(25+4*i,53+2*i,2,2,i===3?'ffcf64':'71ffe9');
      line(56+4*i,61-2*i,56+4*i,59-2*i,'76d3d4');
    }
    oval(48,45,25,10,'08233e'); oval(48,45,22,8,'2aabab');
    oval(48,44,20,8,'135579'); oval(48,44,16,6,'55fff1');
    const x=48,y=27;
    oval(x,y,24,24,'072338');
    oval(x,y,23,23,'157388');
    oval(x,y,21,21,'0e415e');
    oval(x-2,y-2,19,19,'105a72');
    oval(x-4,y-5,15,14,'0e7080');
    // Orthographic parallels and meridians, with a slightly raised horizon.
    for (let k=-2;k<=2;k++) {
      const points=[];
      const r=Math.round(22*Math.sqrt(1-(k*.36)**2));
      for(let dx=-r;dx<=r;dx++) {
        const f=Math.sqrt(1-dx*dx/r/r);
        points.push([x+dx,y+k*8+Math.round(4*f)]);
      }
      path('1fa2aa',points,2); path('5effe2',points);
    }
    arc(x-1,y,12,22,'26c4b8',2);
    arc(x,y,12,22,'94fff0');
    rect(x-1,y-21,2,43,'5fffe3');
    rect(x-1,y-18,1,31,'bcfff8');
    arc(x-1,y-1,22,22,'39edce',2);
    arc(x,y,22,22,'c6ffef',1,164,302);
    arc(x,y,22,22,'6cfff2',1,304,376);
    arc(x-1,y-1,19,19,'cbfff7',1,204,224);
    for(const [a,b] of [[36,23],[48,31],[59,38],[29,17],[60,15]]) {
      rect(a-1,b-1,3,3,'cafff0'); dot(a,b,'ffffff');
    }
  }
  function app() {
    base('84caff');
    const blue=['bddaff','5595ff','78baff','3671de','204298','162f72'];
    for (let i=2;i>=0;i--) {
      const y=18+i*11;
      box(48,y+8,30,4,inset);
      box(48,y,32,10,blue);
      line(16,y+2,44,y+16,'77c3ff');
      // Two drive bays and a narrow column of status lamps.
      for(let j=0;j<2;j++) {
        const x=20+j*10, b=y+6+5*j;
        line(x-1,b-1,x+6,b+2,'102654',3);
        line(x,b+2,x+7,b+5,'529cf2');
        line(x,b-1,x+6,b+2,'183872');
        rect(x,b,2,2,j===0?'81ffe2':'9bccff');
      }
      rect(40,y+15,3,4,'174292'); rect(40,y+16,2,2,'deffff');
      rect(46,y+16,4,4,'2452a8');
      for(let j=0;j<6;j++) {
        const x=56+4*j,b=y+14-2*j;
        rect(x,b,2,5,'122e68'); rect(x+2,b,1,5,'316cc5');
      }
      line(52,y+15,78,y+2,'4d9dfb');
    }
    // Case stamping.
    poly('4684ed',[[25,18],[48,7],[70,18],[48,29]]);
    for(let i=0;i<3;i++) {
      line(35+i*4,18+i*2,48+i*4,12+i*2,'245fc1',2);
      line(35+i*4,20+i*2,48+i*4,14+i*2,'89c2ff');
    }
    path('76b6ff',[[28,20],[48,30],[68,20]]);
  }
  function lb() {
    base('bf99ff');
    const purple=['e6c7ff','a276f9','ad88ff','7546cd','4f2b94','351a76'];
    box(48,39,32,10,purple);
    for(let j=0;j<4;j++) for(let s of [-1,1]) {
      const x=48+s*(10+6*j), b=55-3*j;
      rect(x-2,b,5,5,'352266');rect(x-2,b,4,3,'17193e');
      rect(x-1,b,2,1,j===3?'ffe591':'83fff6');
    }
    box(48,34,32,6,inset);
    for(let s of [-1,1]) line(48+s*8,50,48+s*28,40,'d499ff',2);
    box(48,30,34,6,purple);
    path('7c4ac8',[[21,30],[48,17],[75,30],[48,43],[21,30]]);
    // Raised fork symbol.
    const glyph=[[44,37],[44,29],[34,19],[28,25],[28,8],[45,8],[39,14],[48,23],[57,14],[51,8],[68,8],[68,25],[62,19],[52,29],[52,37]];
    poly('5b32a5',glyph.map(([x,y])=>[x,y+4]));
    poly('b99aff',glyph.map(([x,y])=>[x,y+2]));
    poly('fcf6ff',glyph);
    path('dfbeff',[...glyph,glyph[0]]);
    line(29,8,44,8,'ffffff');line(52,8,67,8,'ffffff');
  }
  function cache() {
    base('ffd481');
    box(48,40,30,7,['ffca72','a66636','bb7340','83452b','562d28','301e28']);
    for (const s of [-1,1]) for(let i=0;i<6;i++) {
      const x=48+s*(8+i*4),y=53-i*2;
      rect(x-1,y,3,6,'d28840'); rect(x-1,y,2,5,'ffe18a');
      rect(x-1,y+5,2,1,'ffa838');
    }
    const chip=['fff29d','ffb23f','fda537','dc6c22','a84523','803425'];
    for(const s of [-1,1]) for(let i=0;i<6;i++) {
      const x=48+s*(8+i*4),y=15+i*2;
      rect(x-1,y-6,3,6,'efa942');rect(x-1,y-6,2,2,'fff3a0');
    }
    box(48,28,30,12,chip);
    for (const s of [-1,1]) for(let i=0;i<6;i++) {
      const x=48+s*(8+i*4),y=41-i*2;
      rect(x-1,y+1,3,8,'8d341c'); rect(x-1,y+2,2,6,'ffbf54');
      rect(x-1,y+2,2,2,'fff4a1');
    }
    box(48,23,24,6,['fff5ac','ff9e25','ffd568','ed7f21','be5319','8f381f']);
    poly('f5871c',[[29,23],[48,14],[67,23],[48,32]]);
    const bolt=[[49,6],[62,6],[51,20],[62,20],[38,42],[44,26],[34,26]];
    poly('ad4d19',bolt.map(([x,y])=>[x,y+3]));
    poly('ffdf63',bolt.map(([x,y])=>[x,y+1]));
    poly('ffffd4',bolt);
  }
  function disks(x,y,w,h,p) {
    const [white,lime,edge,lit,left,shade,low,darkest]=p;
    const r=Math.round(w*.37);
    for(let j=2;j>=0;j--) {
      const b=y+j*h;
      if(j<2) {
        rect(x-w+2,b+h-2,w*2-3,5,darkest);
        oval(x,b+h+1,w-1,r,darkest);
        arc(x,b+h-1,w-2,r,edge,1,6,174);
      }
      const hh=h-3;
      oval(x,b,w,r,low);
      oval(x,b+hh,w+1,r+1,ink);
      oval(x,b+hh,w,r,low);
      for(let dx=-w;dx<=w;dx++) {
        const xx=dx/w, v=Math.round(r*Math.sqrt(1-xx*xx));
        const c=xx<-.93?shade:xx<-.78?left:xx<-.62?lit:xx<-.52?edge:xx<-.34?lit:xx<.08?left:xx<.22?shade:xx<.77?low:xx<.86?shade:low;
        rect(x+dx,b+v,1,hh,c);
        if(xx>.05 && xx<.81) {
          dot(x+dx,b+v+hh-2,shade);
          if(xx<.72 && xx>.25)dot(x+dx,b+v+hh-3,shade);
        }
      }
      if(j===0) {
        oval(x,b,w,r,edge); oval(x,b-1,w-1,r-1,lime);
        arc(x,b,w,r,white,1,178,330);
        arc(x,b-1,w-3,r-2,white,1,188,238);
      }
      arc(x,b,w,r,j===0?white:lime,1,90,170);
      arc(x,b,w,r,j===0?edge:lit,1,10,90);
      if(w>20) {
        for(let i=0;i<2;i++) {
          rect(x+11+5*i,b+r+2-1*i,4,4,darkest);
          rect(x+11+5*i,b+r+2-1*i,3,2,i===0?white:'ffe786');
        }
      } else {
        rect(x+6,b+r,4,3,darkest);rect(x+6,b+r,3,2,white);
      }
    }
  }
  function db() {
    base('64ffe2');
    disks(48,16,29,13,['d3ffff','59f5f2','25cdd5','19b5c8','1286a4','116587','0b416a','0b1c38']);
  }
  function replica() {
    base('73ffa8');
    const p=['e0fff8','83ffc8','48e6af','1ac796','17a681','0e8375','12545e','0d243b'];
    disks(62,14,18,10,p);
    disks(34,25,19,10,p);
    path('0f3f48',[[54,53],[60,56],[73,49]],3);
    path('6bffc8',[[54,52],[60,55],[73,48]],2);
  }
  function queue() {
    base('ff9cca');
    const pink=['ffd3eb','ff71ac','ff93c4','ce3778','94245e','6b194e'];
    box(48,39,32,10,pink);
    for(let s of [-1,1]) for(let i=0;i<4;i++) {
      const x=48+s*(10+i*6),y=56-3*i;
      rect(x-2,y,4,4,'59143e'); rect(x-2,y,3,2,i===3?'ffda81':'ffd3eb');
    }
    box(48,35,29,6,dark);
    for(let j=2;j>=0;j--) {
      const x=33+j*14,y=28-j*7;
      const face=[[x-14,y-9],[x+13,y+4],[x+13,y+27],[x-14,y+14]];
      poly('6d1a50',[[x-14,y-9],[x-8,y-12],[x+19,y+1],[x+19,y+24],[x+13,y+27]]);
      poly('b63072',[[x-14,y-9],[x-8,y-12],[x+19,y+1],[x+19,y+23],[x+13,y+26]]);
      poly('ffafd5',[[x-14,y-9],[x-8,y-12],[x+19,y+1],[x+13,y+4]]);
      poly('fa559a',face);path('ffdeed',face.slice(0,2),2);
      line(x-14,y-9,x-14,y+13,'ff99c4',2);
      line(x+13,y+5,x+13,y+26,'d12d77');
      if(j===0) {
        for(let i=0;i<2;i++) {
          const xx=x-7+i*8, yy=y+2+i*4;
          path('b22e65',[[xx,yy+1],[xx+5,yy+8],[xx,yy+11]],3);
          path('fff5ff',[[xx,yy],[xx+5,yy+7],[xx,yy+10]],3);
        }
      }
    }
  }
  function sprite(paint) {
    pixels = Array.from({length:H},()=>Array(W));
    paint();
    const fills = new Map();
    for(let y=0; y<H; y++) for(let x=0; x<W; ) {
      const color=pixels[y][x], start=x;
      while (x<W && pixels[y][x]===color) x++;
      if(color) fills.set(color,(fills.get(color)||'')+'M'+start+' '+y+'h'+(x-start)+'v1H'+start+'z');
    }
    pixels=null;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="80" viewBox="0 0 96 80" shape-rendering="crispEdges" aria-hidden="true">'+Array.from(fills,([c,d])=>'<path fill="#'+c+'" d="'+d+'"/>').join('')+'</svg>';
  }
  return Object.fromEntries(Object.entries({gateway,lb,app,cache,db,replica,queue}).map(([name,paint])=>[name,sprite(paint)]));
})();
