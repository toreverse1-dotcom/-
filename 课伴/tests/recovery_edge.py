"""Use simulated course pages in a clean Edge profile. No live accounts or APIs."""
import asyncio
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright
from edge_smoke import ROOT, SITE, media

MENU = """
<div data-player>
  <video controls muted src="/clip.wav"></video>
  <select aria-label="播放速度" onchange="document.querySelector('video').playbackRate=Number(this.value)">
    <option value="1">原速</option><option value="1.5">1.5倍</option>
    <option value="2">2.0x</option><option disabled value="4">4x</option>
  </select>
</div>"""
LOCKED = '<video controls controlslist="noplaybackrate" muted src="/clip.wav"></video>'
STUCK = """
<div id="coursetree">
 <div class="posCatalog_select posCatalog_active"><span class="posCatalog_name">故障课节</span></div>
 <div class="posCatalog_select"><a href="/later" class="posCatalog_name">下一课</a></div>
</div>
<div data-task-state="pending">任务点</div>
<a href="/later" class="nextChapter">下一节</a>"""


async def verify():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        async with async_playwright() as pw:
            edge=Path(os.environ['ProgramFiles(x86)'])/'Microsoft/Edge/Application/msedge.exe'
            ctx=await pw.chromium.launch_persistent_context(tmp,executable_path=str(edge),headless=True,
                  args=[f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}'])
            visits=[]
            async def fixture(route):
                path=urlsplit(route.request.url).path
                if path=='/clip.wav':
                    return await route.fulfill(content_type='audio/wav',body=media.getvalue())
                visits.append(path)
                html={'/menu':MENU,'/locked':LOCKED,'/stuck':STUCK,'/later':MENU,
                      '/verification':STUCK+'<div role="dialog">人机验证</div>'}.get(path,'')
                await route.fulfill(content_type='text/html;charset=utf-8',body=html)
            await ctx.route('https://*.chaoxing.com/**',fixture)
            try:
                worker=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
                page=await ctx.new_page()
                await page.goto(SITE+'/menu')
                tab=await worker.evaluate("async()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                panel=await ctx.new_page()
                await panel.goto(worker.url.replace('worker.js','panel.html'))
                async def send(kind,**data):
                    result=await panel.evaluate('m=>chrome.runtime.sendMessage(m)',{'type':kind,**data})
                    assert result and not (isinstance(result,dict) and result.get('error')),result
                    return result
                async def prefs(limit,skip=True):
                    await send('save',online=False,mute=True,speedLimit=limit,skipStuck=skip,
                               screenshots=False,threshold=30,ai='',model='',brave='',bankText='')
                async def age():
                    for _ in range(24):
                        result=await send('view')
                        if result['state'].get('watch'):
                            break
                        await asyncio.sleep(.2)
                    await worker.evaluate("""async()=>{
                      const key='state.'+(await chrome.storage.local.get('run')).run.token;
                      const state=(await chrome.storage.local.get(key))[key];
                      state.watch.since-=35000;
                      await chrome.storage.local.set({[key]:state});
                    }""")
                await page.bring_to_front()
                for path,limit,want in [('/menu',16,2),('/menu',1.75,1.5),('/menu',1.5,1.5),
                                        ('/menu',1.25,1),('/menu',0,1),('/locked',16,1)]:
                    await page.goto(SITE+path)
                    await prefs(limit)
                    await send('start',tab=tab)
                    await page.wait_for_function("document.querySelector('video').currentTime>0",timeout=8000)
                    got=await page.locator('video').evaluate('el=>el.playbackRate')
                    assert got==want,(got,want)
                    await send('stop')
                print('PASS: highest enabled option, selected limit, manual mode and locked player')
                await page.goto(SITE+'/stuck')
                await prefs(16)
                await send('start',tab=tab)
                await age()
                await page.wait_for_url('**/later',timeout=42000)
                await page.wait_for_function("document.querySelector('video').currentTime>0",timeout=8000)
                await asyncio.sleep(1)
                result=await send('view')
                assert result['state']['skipped'] and visits.count('/later')==1,result['state']['logs']
                assert result['state']['counts']['lessons']==1 and result['run']['active']
                assert await page.locator('video').evaluate('el=>el.playbackRate')==2
                events=await panel.evaluate("""async()=>{
                  const db=await import('./archive.js');
                  const last=await db.getReport((await db.reportKeys()).at(-1));
                  return last.recovery;
                }""")
                assert any('待复查' in e['line'] for e in events),events
                print('PASS: unresolved task recorded, next lesson loads once and plays at 2x')
                await send('stop')
                await page.goto(SITE+'/verification')
                await send('start',tab=tab)
                await age()
                await asyncio.sleep(5)
                result=await send('view')
                assert '本人验证' in result['state']['status'] and not result['state'].get('recovery')
                await send('stop')
                await page.goto(SITE+'/stuck')
                await prefs(16,False)
                await send('start',tab=tab)
                await age()
                for _ in range(45):
                    result=await send('view')
                    if any('按设置留在本节' in e['line'] for e in result['state']['logs']):
                        break
                    await asyncio.sleep(1)
                assert page.url==SITE+'/stuck' and visits.count('/later')==1
                assert any('按设置留在本节' in e['line'] for e in result['state']['logs'])
                print('PASS: respects verification prompt and skip-disabled preference')
            finally:
                await ctx.close()


if __name__=='__main__':
    asyncio.run(verify())

