// Run from the project root with Playwright Chromium and ffmpeg installed.
const {chromium}=require(process.env.PLAYWRIGHT||'playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const file='docs/P99-Astra.html';
(async()=>{
  const output=process.argv[2]||'docs/P99-Astra.mp4';
  if(fs.existsSync(output))throw Error('Choose a new output path. The destination already exists.');
  const audio=Buffer.from(fs.readFileSync(file,'utf8').match(/src="data:audio\/mp4;base64,([^"]+)"/)[1],'base64');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_EXECUTABLE||undefined});
  let proc;
  try {
    const page=await browser.newPage();
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(()=>window.ready);
    const duration=await page.evaluate(()=>document.querySelector('audio').duration);
    const fps=30;
    proc=spawn('ffmpeg',['-loglevel','error','-n','-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0',
      '-i','pipe:3','-c:v','libx264','-preset','fast','-crf','17','-vf','scale=in_range=full:out_range=tv,format=yuv420p','-color_range','tv','-pix_fmt','yuv420p','-threads','4',
      '-c:a','copy','-movflags','+faststart','-t',String(duration),output],{stdio:['pipe','ignore','inherit','pipe']});
    const done=once(proc,'close');
    proc.stdio[3].end(audio);
    for(let i=0;i<Math.round(duration*fps);i++){
      const data=await page.evaluate(t=>{
        window.renderAt(t);
        return document.querySelector('canvas').toDataURL('image/jpeg',.97).split(',')[1];
      },i/fps);
      if(!proc.stdin.write(Buffer.from(data,'base64')))await once(proc.stdin,'drain');
      if(i%(fps*5)===0)console.log(i/fps+'s');
    }
    proc.stdin.end();
    if((await done)[0])throw Error('Video export failed.');
    console.log(output);
  }finally{
    if(proc&&proc.exitCode===null)proc.kill();
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
