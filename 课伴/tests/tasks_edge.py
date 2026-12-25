"""Edge regression for nested readers, unconfirmed points and whole-page exercises."""
import asyncio
import os
import tempfile
from pathlib import Path
from playwright.async_api import async_playwright
from edge_smoke import ROOT, SITE, PLAYER, media


async def verify():
    seen = []
    lesson = f"""
      <div id="coursetree"><div class="posCatalog_select posCatalog_active">
      <b class="posCatalog_name">混合课节</b><span class="orangeNew">2</span></div>
      <div class="posCatalog_select"><a class="posCatalog_name" href="/wrong">其他章节</a><span class="orangeNew">9</span></div></div>
      <section class="ans-attach-ct"><i class="ans-job-icon">任务点</i>
      <video muted controls src="/clip.wav" onended="this.parentElement.classList.add('ans-job-finished');document.querySelector('.orangeNew').textContent='1'"></video></section>
      <section class="ans-attach-ct" id="reading"><i class="ans-job-icon" title="未完成">任务点</i>
      <iframe width="600" height="240" src="{PLAYER}/document/reader"></iframe></section>
      <div style="height:130vh"></div><a href="/quiz">下一节</a>
    """
    reader = """<div style="overflow:auto;height:200px" id="viewerContainer"><div style="height:720px">课件正文</div></div>"""
    row = '<fieldset style="margin-bottom:95vh"><legend>{}</legend><label><input name="{}" type=radio>甲</label><label><input name="{}" type=radio>乙</label></fieldset>'
    quiz = '<form>'+''.join(row.format('相同题干',i,i) for i in range(3))+'''
      <fieldset id="unknown"><legend>尚未加载的题目</legend></fieldset><span data-question-count="5">共 5 题</span><div style="height:115vh"></div><button type="button" disabled>提交答案</button></form>
      <a href="/finish">下一节</a><script>
      window.submitCount=0;
      window.addEventListener('scroll',()=>{
        if(document.querySelectorAll('fieldset').length===4 && document.querySelectorAll('input:checked').length===4 &&
          window.scrollY+innerHeight>=document.scrollingElement.scrollHeight-2) {
          document.querySelector('button').insertAdjacentHTML('beforebegin','<fieldset><legend>第五题</legend><label><input type=radio name=fifth>甲</label><label><input type=radio name=fifth>乙</label></fieldset>');
          document.querySelector('button').disabled=false;
        }
      });
      document.querySelector('button').onclick=e=>{
        window.submitCount++;e.target.hidden=true;
      };</script>'''
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        async with async_playwright() as pw:
            edge = Path(os.environ['ProgramFiles(x86)'])/'Microsoft/Edge/Application/msedge.exe'
            ctx=await pw.chromium.launch_persistent_context(tmp,executable_path=str(edge),headless=True,
                args=[f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}'])
            try:
                async def route(r):
                    from urllib.parse import urlsplit
                    path=urlsplit(r.request.url).path
                    if path=='/clip.wav':
                        return await r.fulfill(content_type='audio/wav',body=media.getvalue())
                    seen.append(path)
                    pages={'/study':lesson,'/document/reader':reader,'/quiz':quiz,'/finish':'课程结束'}
                    await r.fulfill(content_type='text/html;charset=utf-8',body=pages.get(path,''))
                await ctx.route('https://*.chaoxing.com/**',route)
                worker=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
                page=await ctx.new_page()
                await page.goto(SITE+'/study')
                panel=await ctx.new_page()
                await panel.goto(worker.url.replace('worker.js','panel.html'))
                async def send(message):
                    return await panel.evaluate('(m)=>chrome.runtime.sendMessage(m)',message)
                # The optional strict mode still waits for both the task and the catalog.
                await send({'type':'save','skipStuck':False,'online':False,'mute':True,'model':'','ai':'','brave':'','bankText':'相同题干\t甲\n尚未加载的题目\t正\n第五题\t乙'})
                tab=await worker.evaluate("async()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                assert await send({'type':'start','tab':tab}) is True
                await page.bring_to_front()
                inner=page.frame(url=PLAYER+'/document/reader')
                await inner.wait_for_function("viewerContainer.scrollTop+200>=viewerContainer.scrollHeight-2",timeout=45000)
                assert await page.evaluate('window.scrollY')==0
                await asyncio.sleep(6)
                assert page.url==SITE+'/study' and '/wrong' not in seen
                await page.locator('#reading i').evaluate("el=>el.title='已完成'")
                await asyncio.sleep(5)
                assert page.url==SITE+'/study'  # The directory still reports one outstanding point.
                await page.locator('.orangeNew').first.evaluate("el=>el.textContent='0'")
                await page.wait_for_url('**/quiz',timeout=18000)
                await page.wait_for_function("document.querySelectorAll('input:checked').length===3")
                assert await page.evaluate('window.scrollY')>0
                assert await page.evaluate('window.submitCount')==0
                await page.locator('#unknown').evaluate("""el=>el.insertAdjacentHTML('beforeend',
                  '<label><input type=radio name=last>正</label><label><input type=radio name=last>误</label>')""")
                await page.wait_for_function('window.submitCount===1')
                await asyncio.sleep(6)
                assert page.url==SITE+'/quiz' and await page.locator('input:checked').count()==5
                await page.evaluate("""()=>document.body.insertAdjacentHTML('beforeend','<p role="status">提交成功</p>')""")
                await page.wait_for_url('**/finish',timeout=18000)
                assert seen.count('/quiz')==1 and seen.count('/finish')==1 and '/wrong' not in seen
                print('PASS: mixed tasks, iframe reading, delayed green and catalog count, five questions including a lazy row, receipt before footer navigation')
            finally:
                await ctx.close()


if __name__=='__main__':
    asyncio.run(verify())
