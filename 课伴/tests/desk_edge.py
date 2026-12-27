"""Run in a temporary Edge profile with local fixtures only. No personal courses or accounts."""
import asyncio
import json
import os
import shutil
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright
from edge_smoke import ROOT, SITE, media

PLATFORMS = [
    ('www.icourse163.org', 'j-nextUnit', '中国大学 MOOC'),
    ('www.imooc.com', 'J-next-btn', '慕课网'),
    ('www.xuetangx.com', 'next-unit', '学堂在线')
]


async def verify():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
        tmp = Path(directory)
        # The isolated headless profile has no toolbar. Grant capture to this disposable
        # test copy only, and intercept all web traffic below with local pages.
        bundle = tmp / 'bundle'
        shutil.copytree(ROOT, bundle)
        manifest = bundle / 'manifest.json'
        data = json.loads(manifest.read_text(encoding='utf-8'))
        assert '<all_urls>' not in data['host_permissions']
        data['host_permissions'].append('<all_urls>')
        manifest.write_text(json.dumps(data), encoding='utf-8')
        async with async_playwright() as pw:
            edge=Path(os.environ['ProgramFiles(x86)'])/'Microsoft/Edge/Application/msedge.exe'
            ctx=await pw.chromium.launch_persistent_context(tmp/'profile',executable_path=str(edge),
                headless=True,args=[f'--disable-extensions-except={bundle}', f'--load-extension={bundle}'])
            async def fixture(route):
                url=urlsplit(route.request.url)
                if url.path=='/clip.wav':
                    return await route.fulfill(content_type='audio/wav',body=media.getvalue())
                if url.hostname not in ['course.chaoxing.com']+[x[0] for x in PLATFORMS]:
                    return await route.abort()
                html='<h1>结束</h1>'
                if url.path=='/study':
                    html='<h1>当前课程</h1><div data-task-state="pending">待完成任务</div><button>下一节</button>'
                if url.path=='/learn':
                    css=next(row[1] for row in PLATFORMS if row[0]==url.hostname)
                    html=f'<main><video muted controls src="/clip.wav"></video><a class="{css}" href="/finish">前往下一单元</a></main>'
                if url.path=='/sports':
                    html='<p>有效健跑次数 12 次 · 累计里程 30.5 公里 · BAD-SECRET</p>'
                await route.fulfill(content_type='text/html;charset=utf-8',body=html)
            await ctx.route('https://**/*',fixture)
            await ctx.route('http://**/*',fixture)
            try:
                def extension_worker(w):
                    return w.url.startswith('chrome-extension://') and w.url.endswith('/worker.js')
                worker=next((w for w in ctx.service_workers if extension_worker(w)),None)
                if not worker:
                    worker=await ctx.wait_for_event('serviceworker',predicate=extension_worker)
                page=await ctx.new_page()
                await page.goto(SITE+'/study?token=BAD-SECRET')
                panel=await ctx.new_page()
                await panel.goto(worker.url.replace('worker.js','panel.html'))
                await panel.locator('#playback:enabled').wait_for(timeout=8000)
                tab=await panel.evaluate("async()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                async def send(message):
                    result=await panel.evaluate('(m)=>chrome.runtime.sendMessage(m)',message)
                    assert result and not (isinstance(result,dict) and result.get('error')), result
                    return result
                await page.bring_to_front()
                await send({'type':'save','mute':True,'online':False,'brave':'','ai':'','model':'','bankText':'','threshold':30})
                await send({'type':'start','tab':tab})
                for _ in range(45):
                    await asyncio.sleep(1)
                    info=await send({'type':'view'})
                    if info['reports']:
                        break
                assert info['reports']==1 and info['state']['watch']['reported'],info
                await asyncio.sleep(4)
                assert (await send({'type':'view'}))['reports']==1
                note=info['state']['watch']['note']
                print('Automatic report:',ascii(note),flush=True)
                assert '已保存课程页' in note,note
                desk=await ctx.new_page()
                await desk.goto(worker.url.replace('worker.js','desk.html')+'?from='+str(tab))
                await desk.locator('#screen').wait_for(timeout=8000)
                assert '任务点' in await desk.locator('#facts').inner_text()
                await desk.locator('#screen').scroll_into_view_if_needed()
                bounds=await desk.locator('#screen').bounding_box()
                await desk.mouse.move(bounds['x']+10,bounds['y']+10)
                await desk.mouse.down()
                await desk.mouse.move(bounds['x']+160,bounds['y']+64)
                await desk.mouse.up()
                assert await desk.locator('#undo').is_enabled()
                for button in ['export','textOnly']:
                    async with desk.expect_download(timeout=5000) as download:
                        await desk.locator('#'+button).click()
                    path=await (await download.value).path()
                    output=path.read_text(encoding='utf-8')
                    assert 'BAD-SECRET' not in output and '运行过程' in output and '任务点' in output
                    assert ('data:image/jpeg' in output)==(button=='export')
                background=await send({'type':'report','tab':tab})
                assert '仅记录过程' in background['note'],background
                await send({'type':'stop'})
                await desk.reload()
                await desk.locator('#reason').get_by_text('手动保存现场').wait_for(timeout=5000)
                assert await desk.locator('#screen').is_hidden()
                print('PASS: timed incident, deduplication, export, redaction, hidden tab, persistence',flush=True)
                # Age the observed timestamp instead of waiting a second full threshold.
                await send({'type':'start','tab':tab})
                for _ in range(10):
                    info=await send({'type':'view'})
                    if info['state'].get('watch'):
                        break
                    await asyncio.sleep(0.5)
                await panel.evaluate("""async()=>{
                  const key='state.'+(await chrome.storage.local.get('run')).run.token;
                  const state=(await chrome.storage.local.get(key))[key];
                  state.watch.since-=35000;
                  await chrome.storage.local.set({[key]:state});
                }""")
                for _ in range(15):
                    info=await send({'type':'view'})
                    if info['state']['watch'].get('pending'):
                        break
                    await asyncio.sleep(1)
                assert info['state']['watch'].get('pending'),info
                await page.bring_to_front()
                for _ in range(15):
                    info=await send({'type':'view'})
                    if '补拍' in info['state']['watch'].get('note',''):
                        break
                    await asyncio.sleep(1)
                assert info['reports']==3 and '补拍' in info['state']['watch']['note'],info
                await send({'type':'stop'})
                await desk.bring_to_front()
                await desk.reload()
                await desk.locator('#screen').wait_for(timeout=5000)
                print('PASS: background record supplemented on return, same report ID',flush=True)
                await page.goto(SITE+'/sports')
                await desk.locator('a[href="#sports"]').click()
                await desk.locator('#readPage').click()
                await desk.get_by_text('已填入次数、里程',exact=False).wait_for(timeout=5000)
                assert await desk.locator('#count').input_value()=='12'
                await desk.locator('#goalKm').fill('60')
                await desk.locator('#goalCount').fill('40')
                await desk.locator('#totals button.primary').click()
                await desk.get_by_text('已保存到本机',exact=True).wait_for()
                await desk.reload()
                await desk.get_by_text('还差 29.5 公里').wait_for()
                assert '还差 28 次' in await desk.locator('#balance').inner_text()
                print('PASS: campus running record read, local target tracking and reload',flush=True)
                for host, _, label in PLATFORMS:
                    await page.goto('https://'+host+'/learn')
                    await page.bring_to_front()
                    await send({'type':'start','tab':tab})
                    await page.wait_for_url('**/finish',timeout=15000)
                    await send({'type':'stop'})
                    print('PASS:',ascii(label),'video to next unit',flush=True)
            finally:
                await ctx.close()


if __name__=='__main__':
    asyncio.run(verify())

