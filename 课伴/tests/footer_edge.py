"""Run a local, anonymous reproduction of the 8-reader incident in a fresh Edge profile."""
import asyncio
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright
from edge_smoke import ROOT, SITE, PLAYER

HEIGHTS = [7687, 4319, 4215, 6261, 3404, 4693, 5992, 4693]
TREE = """
<div id="coursetree">
 <div class="posCatalog_select posCatalog_active">
  <span class="posCatalog_name">本节课件</span><b class="orangeNew">1</b>
 </div>
 <div class="posCatalog_select"><a class="posCatalog_name" href="/wrong">下一课</a></div>
</div>
"""
FRAMES = ''.join(f'<iframe src="{PLAYER}/{"document" if i<8 else "empty"}/{i}" width="400" height="260"></iframe>' for i in range(17))
BODY = TREE + FRAMES + """
<div style="height:150vh"></div>
<div id="bottom" style="height:100px"></div>
<script>
  let n=0;
  const timer=setInterval(()=>history.replaceState({},'',location.pathname+'?chapterId=10&tick='+(++n)+'#'+n),710);
  addEventListener('scroll',()=>{
    if (scrollY+innerHeight<document.scrollingElement.scrollHeight-3 || document.querySelector('.nextChapter')) return;
    document.querySelector('#bottom').innerHTML='<a href="javascript:void(0);" class="nextChapter">下一节</a>';
    document.querySelector('.nextChapter').onclick=()=>{
      const reached=scrollY+innerHeight>=document.scrollingElement.scrollHeight-3;
      location.href=reached?'/study?chapterId=11':'/wrong-position';
    };
  });
</script>"""
LATE = TREE + """
<div id="viewerContainer" style="height:200px;overflow:auto"><div style="height:750px">课件</div></div>
<div style="height:140vh"></div><a class="nextChapter" href="/late-result">下一节</a>
<script>
const v=document.querySelector('#viewerContainer');
v.scrollTop=v.scrollHeight;
window.addEventListener('scroll',()=>{
  if (!window.expanded && scrollY>0) {
    window.expanded=true;
    setTimeout(()=>{v.firstElementChild.style.height='1750px';},350);
  }
});
</script>"""
SPA = TREE + """
<div id="viewerContainer" style="height:200px;overflow:auto"><div style="height:480px">课件</div></div>
<a href="javascript:;" class="nextChapter">下一节</a>
<script>
const v=document.querySelector('#viewerContainer');
v.scrollTop=v.scrollHeight;
window.opens=0;
document.querySelector('.nextChapter').onclick=event=>{
  event.preventDefault();
  window.opens++;
  const rows=document.querySelectorAll('.posCatalog_select');
  rows[0].classList.remove('posCatalog_active');
  rows[1].classList.add('posCatalog_active');
  v.replaceWith(document.createTextNode('后续内容'));
  event.target.remove();
};
</script>"""


async def verify():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        async with async_playwright() as pw:
            edge=Path(os.environ['ProgramFiles(x86)'])/'Microsoft/Edge/Application/msedge.exe'
            ctx=await pw.chromium.launch_persistent_context(tmp,executable_path=str(edge),headless=True,
                  args=[f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}'])
            visits=[]
            async def fixture(route):
                url=urlsplit(route.request.url)
                path=url.path
                if path.startswith('/document/'):
                    i=int(path.split('/')[-1])
                    html=f'<div id="viewerContainer" style="height:240px;overflow:auto"><div style="height:{240+HEIGHTS[i]}px">课件</div></div>'
                    if i<7:
                        html+='<script>viewerContainer.scrollTop=viewerContainer.scrollHeight;</script>'
                elif path.startswith('/empty/'):
                    html='<p>无任务的内嵌页</p>'
                else:
                    visits.append(path+'?'+url.query)
                    if path=='/study' and url.query=='chapterId=10':
                        html=BODY
                    elif path=='/late':
                        html=LATE
                    elif path=='/spa':
                        html=SPA
                    elif path=='/static':
                        html=TREE+"""<script>
                          let n=0;
                          setInterval(()=>history.replaceState({},'',location.pathname+'?chapterId=12&v='+(++n)+'#'+n),400);
                        </script>"""
                    else:
                        html='<p>后续课节</p>'
                await route.fulfill(content_type='text/html;charset=utf-8',body='<!doctype html>'+html)
            await ctx.route('https://*.chaoxing.com/**',fixture)
            try:
                worker=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
                page=await ctx.new_page()
                page.on('pageerror',lambda err:print('Page error',ascii(str(err))))
                await page.goto(SITE+'/study?chapterId=10')
                tab=await worker.evaluate("async()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                panel=await ctx.new_page()
                await panel.goto(worker.url.replace('worker.js','panel.html'))
                await panel.locator('#playback:enabled').wait_for()
                async def send(kind,**data):
                    result=await panel.evaluate('m=>chrome.runtime.sendMessage(m)',{'type':kind,**data})
                    assert result and not (isinstance(result,dict) and result.get('error')),result
                    return result
                async def latest():
                    return await panel.evaluate("""async()=>{
                       const db=await import('./archive.js');
                       return db.getReport((await db.reportKeys()).at(-1));
                    }""")
                async def status(condition,timeout=9):
                    deadline=asyncio.get_running_loop().time()+timeout
                    while True:
                        view=await send('view')
                        if condition(view):
                            return view
                        assert asyncio.get_running_loop().time()<deadline,ascii(view)
                        await asyncio.sleep(.25)
                await panel.locator('#readSeconds').select_option('0.25')
                await panel.wait_for_function("async()=> (await chrome.runtime.sendMessage({type:'settings'})).readSeconds===0.25")
                await page.bring_to_front()
                await send('start',tab=tab)
                reader=page.frame(url=PLAYER+'/document/7')
                await reader.wait_for_function("viewerContainer.scrollTop>1050",timeout=6000)
                assert await page.evaluate("scrollY")==0
                await page.wait_for_function("location.search==='?chapterId=11' || location.pathname.startsWith('/wrong')",timeout=34000)
                if '/wrong' in page.url:
                    print(visits,ascii((await send('view'))['state']['logs']))
                    print(ascii((await latest())['recovery']))
                    raise AssertionError('Unexpected navigation')
                v=await status(lambda v:len(v['state']['skipped'])==1)
                assert v['reports']==1 and v['state']['counts']['lessons']==1,v
                assert visits.count('/study?chapterId=11')==1 and not any('/wrong' in visit for visit in visits),visits
                report=await latest()
                sample=report['sample']
                assert not report['manual'] and sample['frames']==18 and sample['remaining']==1 and sample['total']==0,sample
                assert sample['lessons']==0 and sample['next'] and sample['footerPending']
                assert sorted(r['height'] for r in sample['readers'] if r['bottom'])==sorted(HEIGHTS)
                assert any('待复查' in entry['line'] for entry in report['recovery'])
                print('PASS: 18 frames, 8 readers, 1 pending in directory, 0 page markers, dynamic footer, report and exactly one actual advance')
                await send('stop')
                await page.goto(SITE+'/late')
                await send('playback',autoRead=True,readSeconds=60,speedLimit=16)
                await send('start',tab=tab)
                await page.wait_for_function("window.expanded===true")
                await asyncio.sleep(5)
                v=await send('view')
                assert page.url.endswith('/late') and not v['state']['atEnd'] and v['reports']==1,v
                await send('playback',autoRead=True,readSeconds=.5,speedLimit=16)
                await page.wait_for_url('**/late-result',timeout=30000)
                assert (await status(lambda v:len(v['state']['skipped'])==1))['reports']==2
                print('PASS: new material after footer scroll cancels early advance, resumes at 0.5 seconds per screen')
                await send('stop')
                await page.goto(SITE+'/static?chapterId=12')
                await send('save',online=False,mute=True,skipStuck=False,threshold=30,screenshots=False,
                           brave='',ai='',model='',bankText='')
                await send('start',tab=tab)
                v=await status(lambda v:v['reports']==3 and v['state'].get('watch',{}).get('reported'),timeout=46)
                assert v['state']['counts']['lessons']==0 and '/static?' in page.url,v
                latest_report=await latest()
                assert latest_report['seconds']>=30,ascii((latest_report['seconds'],latest_report['reason'],v['state']['watch'],v['run']))
                await asyncio.sleep(3)
                assert (await send('view'))['reports']==3
                print('PASS: changing query/hash and 30s alarm do not restart the watchdog or create phantom lessons')
                await send('stop')
                await page.goto(SITE+'/spa?chapterId=13')
                await send('save',online=False,mute=True,skipStuck=True,threshold=30,screenshots=False,
                           brave='',ai='',model='',bankText='')
                await send('start',tab=tab)
                v=await status(lambda v:len(v['state']['skipped'])==1,timeout=30)
                assert v['reports']==4 and v['state']['counts']['lessons']==1
                assert await page.evaluate('window.opens')==1 and page.url.endswith('/spa?chapterId=13')
                print('PASS: inline chapter change with unchanged URL is confirmed exactly once')
            finally:
                await ctx.close()


if __name__=='__main__':
    asyncio.run(verify())

