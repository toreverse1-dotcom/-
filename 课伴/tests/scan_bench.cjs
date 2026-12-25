// Run from 03 过程. Compare content scripts on identical offline documents in one browser.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'));
const root=path.resolve(__dirname,'..');
process.env.TEMP=process.env.TMP=path.join(root,'03 过程');
const original=['','04 历史版本'].map(p=>path.join(root,p,'课伴-0.6.3.zip')).find(p=>fs.existsSync(p));
const scripts=[
  execFileSync('python',['-X','utf8','-c','import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("extension/course.js"))',original],{encoding:'utf8'}),
  fs.readFileSync(path.join(root,'extension','course.js'),'utf8')
];
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
const fixtures={
  catalog:'<div id="coursetree">'+repeat(250,i=>'<div class="posCatalog_select '+(i===100?'posCatalog_active':'')+'"><a class="posCatalog_name" href="/'+i+'">学习单元 '+i+'</a><span class="orangeNew">1</span></div>')+'</div><video controls></video><button class="nextChapter">下一节</button>',
  work:'<form>'+repeat(100,i=>'<fieldset><legend>第 '+i+' 题 请选择对应的示例</legend>'+repeat(4,j=>'<label><input type="radio" name="q'+i+'">模拟选项 '+j+' 的文字内容</label>')+'</fieldset>')+'<button>提交</button></form>',
  readers:repeat(8,i=>'<div data-document-viewer style="height:140px;overflow:auto">'+repeat(80,j=>'<p>第 '+i+' 份材料的第 '+j+' 行</p>')+'</div>')+'<i data-task-state="pending">任务点</i>'
};
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
async function run(){
  const browser=await chromium.launch({headless:true,executablePath:path.join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe')});
  try {
    const page=await browser.newPage();
    await page.route('**/*',r=>r.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><body></body>'}));
    for (const [name,html] of Object.entries(fixtures)) {
      await page.goto('https://course.chaoxing.com/'+name);
      await page.evaluate(html=>{
        document.body.innerHTML=html;
        window.chrome.runtime={onMessage:{addListener(){}},sendMessage:async()=>({active:false})};
        window.scans=[];
      },html);
      for(const content of scripts){
        await page.addScriptTag({content});
        await page.evaluate(()=>{window.scans.push(courseAssistant.snapshot);delete window.courseAssistant;});
      }
      const result=await page.evaluate(()=>{
        const measures=scans.map(scan=>{
          const s=scan({},'same-run',false);
          return {summary:[s.chapter,s.next,s.progress,s.readers.length,s.videos.length,s.sheet?.count,s.q?.stem,s.q?.options],
            bytes:new TextEncoder().encode(JSON.stringify(s)).length,times:[]};
        });
        for(let round=0;round<10;round++) for(const i of (round%2?[1,0]:[0,1])){
          const t=performance.now();
          for(let repeat=0;repeat<6;repeat++) scans[i]({},'same-run',false);
          if(round) measures[i].times.push((performance.now()-t)/6);
        }
        return measures;
      });
      assert.deepEqual(result[0].summary,result[1].summary);
      console.log(name,result.map(r=>[+median(r.times).toFixed(3),r.bytes]));
    }
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
