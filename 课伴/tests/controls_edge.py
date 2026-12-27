"""Exercise the actual popup and video / reader in an isolated Edge profile."""
import asyncio
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright
from edge_smoke import ROOT, SITE, media
from recovery_edge import MENU, STUCK

READER = """
<div data-task-state="pending" id="task">任务点</div>
<div id="viewerContainer" style="height:240px;overflow:auto">
  <div style="height:2400px">课件<a href="/wrong" class="nextChapter">下一节</a></div>
</div>
<div style="height:1200px"></div>
<a href="/done" class="nextChapter">下一节</a>
<script>
const viewer=document.querySelector('#viewerContainer');
viewer.onscroll=()=>{
  if(viewer.scrollTop>=2160) document.querySelector('#task').dataset.taskState='done';
};
</script>"""


async def verify():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        async with async_playwright() as pw:
            edge=Path(os.environ['ProgramFiles(x86)'])/'Microsoft/Edge/Application/msedge.exe'
            ctx=await pw.chromium.launch_persistent_context(tmp,executable_path=str(edge),headless=True,
                  args=[f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}'])
            async def fixture(route):
                path=urlsplit(route.request.url).path
                if path=='/clip.wav':
                    return await route.fulfill(content_type='audio/wav',body=media.getvalue())
                html={'/movie':MENU.replace('<video controls','<video loop controls'),
                      '/reader':READER,'/done':'<p>下一节</p>',
                      '/dead':STUCK.replace('<a href="/later" class="nextChapter">下一节</a>',
                           '<button class="nextChapter" onclick="this.dataset.tried=1">下一节</button>'),
                      '/later':'<p>下一课</p>'}.get(path,'')
                await route.fulfill(content_type='text/html;charset=utf-8',body=html)
            await ctx.route('https://*.chaoxing.com/**',fixture)
            try:
                worker=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
                page=await ctx.new_page()
                await page.goto(SITE+'/movie')
                tab=await worker.evaluate("async()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                panel=await ctx.new_page()
                await panel.goto(worker.url.replace('worker.js','panel.html'))
                await panel.locator('#playback:enabled').wait_for()
                async def send(kind,**data):
                    result=await panel.evaluate('m=>chrome.runtime.sendMessage(m)',{'type':kind,**data})
                    assert result and not (isinstance(result,dict) and result.get('error')),result
                    return result
                async def change(selector,value):
                    if isinstance(value,bool):
                        await panel.locator('#'+selector).set_checked(value)
                    else:
                        await panel.locator('#'+selector).select_option(str(value))
                    await panel.wait_for_function("""async ([key, value])=>
                      (await chrome.runtime.sendMessage({type:'settings'}))[key]===value""",
                      arg=[selector,value],timeout=5000)
                async def age():
                    await panel.wait_for_function("async ()=>(await chrome.runtime.sendMessage({type:'view'})).state.watch")
                    await worker.evaluate("""async()=>{
                      const key='state.'+(await chrome.storage.local.get('run')).run.token;
                      const state=(await chrome.storage.local.get(key))[key];
                      state.watch.since-=240000;
                      await chrome.storage.local.set({[key]:state});
                    }""")
                async def rate(want):
                    await page.wait_for_function("n=>document.querySelector('video').playbackRate===n",arg=want,timeout=7000)
                defaults=await send('settings')
                assert defaults['speedLimit']==16 and defaults['autoRead'] and defaults['readSeconds']==8
                await page.bring_to_front()
                await send('start',tab=tab)
                await rate(2)
                await change('speedLimit',1.75)
                await rate(1.5)
                await change('speedLimit',1)
                await rate(1)
                await change('speedLimit',0)
                await page.locator('select').select_option('2')
                await asyncio.sleep(3)
                await rate(2)
                await change('speedLimit',1.25)
                await rate(1)
                await send('stop')
                print('PASS: live changes via popup, highest supported, fallback to 1.5 and 1, manual speed')
                await change('readSeconds',60)
                await change('autoRead',False)
                await panel.reload()
                await panel.locator('#playback:enabled').wait_for()
                assert await panel.locator('#readSeconds').is_disabled()
                assert await panel.locator('#readSeconds').input_value()=='60'
                assert await panel.locator('#speedLimit').input_value()=='1.25'
                await panel.locator('summary').last.click()
                await panel.locator('#screenshots').uncheck()
                await panel.locator('#settings button').click()
                await panel.get_by_text('设置已保存',exact=True).wait_for()
                await panel.locator('#preferences > summary').click()
                await panel.locator('#autoRead').wait_for(state='visible')
                assert not (await send('settings'))['autoRead']
                await page.goto(SITE+'/reader')
                await page.bring_to_front()
                await send('start',tab=tab)
                await age()
                await asyncio.sleep(4)
                state=await send('view')
                assert state['state']['manualReading'] and not state['state'].get('recovery') and not state['reports'],state
                pos="document.querySelector('#viewerContainer').scrollTop"
                assert await page.evaluate(pos)==0
                print('PASS: saved settings survive popup reload and other settings, manual reading avoids false alarms')
                await change('autoRead',True)
                await page.wait_for_function(pos+'>0',timeout=7000)
                await asyncio.sleep(.6)
                slow=await page.evaluate(pos)
                assert 4<=slow<=18,slow
                await change('readSeconds',4)
                await page.wait_for_function(pos+'>=100',timeout=7000)
                await asyncio.sleep(.6)
                assert await page.evaluate('scrollY')==0
                await change('autoRead',False)
                await asyncio.sleep(.9)
                stop=await page.evaluate(pos)
                await asyncio.sleep(3)
                assert await page.evaluate(pos)==stop
                await page.evaluate(pos+'=2160')
                await page.wait_for_url('**/done',timeout=14000)
                await send('stop')
                print('PASS: live slow/fast inner scrolling, pause, manual end and resume')
                await page.goto(SITE+'/dead')
                await send('start',tab=tab)
                await age()
                await page.wait_for_selector('button[data-tried]',timeout=45000)
                await page.wait_for_url('**/later',timeout=30000)
                await panel.wait_for_function("async ()=>(await chrome.runtime.sendMessage({type:'view'})).state.skipped.length>0",timeout=8000)
                print('PASS: inactive footer button falls back to the next catalog entry')
            finally:
                await ctx.close()


if __name__=='__main__':
    asyncio.run(verify())

