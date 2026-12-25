"""Run with Python, Playwright and an installed Edge. All course responses are local fixtures."""
import asyncio
import io
import json
import os
from pathlib import Path
import tempfile
import wave
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1] / "extension"
SITE = "https://course.chaoxing.com"
PLAYER = "https://player.chaoxing.com"
LESSONS = max(3,int(os.environ.get("COURSE_TEST_LESSONS","3")))
media = io.BytesIO()
with wave.open(media, "wb") as audio:
    audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
    audio.writeframes(b"\0\0" * 14000)

def lesson(number):
    nav = "".join('<div class="posCatalog_select '+('posCatalog_active' if i==number else '')+'">'+f'<a class="posCatalog_name" href="/lesson/{i}">课节 {i}</a></div>' for i in range(1,LESSONS+1))
    next_link=f'<a class="nextChapter" href="/lesson/{number+1}">下一节</a>' if number<LESSONS else ''
    return f'<meta charset=utf-8><div id="coursetree">{nav}</div><i class="ans-job-icon" title="未完成">任务点</i><iframe width=600 height=420 allow="autoplay" src="{PLAYER}/player/{number}"></iframe>{next_link}'

def player(number):
    choices = '<label><input type=checkbox>黄</label><label><input type=checkbox>红</label><label><input type=checkbox>蓝</label>' if number == 1 else '<label><input type=radio name=o>甲</label><label><input type=radio name=o>乙</label>'
    stem = "多选题" if number == 1 else "陌生题"
    skip = '<button onclick="this.parentNode.hidden=true">跳过此题</button>' if number==2 else ''
    quiz = f'<fieldset hidden><legend>{stem}</legend>{choices}<button>提交</button>{skip}</fieldset>'
    return f"""<meta charset=utf-8><video muted controls src="/clip.wav"></video>{quiz}
    <script>
    const v=document.querySelector('video'), q=document.querySelector('fieldset');
    let seen=false;
    v.addEventListener('timeupdate',()=>{{
      if ({number}<3 && !seen && v.currentTime>0.2) {{seen=true;v.pause();q.hidden=false;}}
    }});
    document.querySelector('button').onclick=()=>{{
       const picked=[...q.querySelectorAll('input')].map(e=>e.checked);
       fetch('/count/{number}?picked='+picked.join(','));
       if ({number}===1) q.insertAdjacentHTML('beforeend','<p class="correct-answer">正确答案：黄、蓝</p>');
       setTimeout(()=>q.hidden=true,2600);
    }};
    v.onended=()=>{{fetch('/end/{number}');top.postMessage('done','{SITE}');if({number}%2===0 && {number}<{LESSONS}) top.postMessage('auto-next','{SITE}');}};
    </script>"""

async def verify():
    submits, ends, visits = [], [], []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        async with async_playwright() as pw:
            edge = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe"
            ctx = await pw.chromium.launch_persistent_context(tmp,executable_path=str(edge),headless=True,
                args=[f"--disable-extensions-except={ROOT}",f"--load-extension={ROOT}"])
            async def route(r):
                from urllib.parse import urlsplit
                url = urlsplit(r.request.url)
                path = url.path
                if path in ("/fault","/recovered"):
                    catalog=''.join(f'<a href="{p}" '+('aria-current="page"' if p==path else '')+f'>{p}</a>' for p in ("/fault","/recovered"))
                    src="/missing.wav" if path=="/fault" else "/clip.wav"
                    await r.fulfill(content_type="text/html;charset=utf-8",body=f'<nav>{catalog}</nav><i data-task-state="pending">任务点</i><video controls muted src="{src}" onended="document.querySelector(\'i\').dataset.taskState=\'done\'"></video><a href="/recovered" class="nextChapter">下一节</a>')
                elif path.startswith("/lesson/"):
                    number = int(path.split("/")[-1])
                    visits.append(number)
                    html = lesson(number) + "<script>onmessage=e=>{if(e.origin!=='"+PLAYER+"')return;if(e.data==='done') document.querySelector('i').title='已完成';if(e.data==='auto-next') location.href='/lesson/"+str(number+1)+"'}</script>"
                    await r.fulfill(content_type="text/html;charset=utf-8",body=html)
                elif path.startswith("/player/"):
                    await r.fulfill(content_type="text/html;charset=utf-8",body=player(int(path.split("/")[-1])))
                elif path == "/clip.wav":
                    await r.fulfill(content_type="audio/wav",body=media.getvalue())
                elif path.startswith("/count/"):
                    submits.append((int(path[-1]),url.query))
                    await r.fulfill(body="ok")
                elif path.startswith("/end/"):
                    ends.append(int(path.split("/")[-1]));await r.fulfill(body="ok")
                else:
                    await r.fulfill(status=404,body="")
            await ctx.route("https://*.chaoxing.com/**",route)
            try:
                worker = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker",timeout=15000)
                page=await ctx.new_page()
                await page.goto(SITE+"/lesson/1")
                tabid=await worker.evaluate("async ()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                panel=await ctx.new_page()
                await panel.goto(worker.url.replace("worker.js","panel.html"))
                async def send(data):
                    return await panel.evaluate("(m)=>chrome.runtime.sendMessage(m)",data)
                await panel.locator("summary").last.click()
                await panel.locator("#online").check()
                await panel.locator("#bank").fill(json.dumps([{"题目":"多选题","答案":["蓝","黄"]}],ensure_ascii=False))
                await panel.locator("form button").click()
                await panel.get_by_text("设置已保存",exact=True).wait_for()
                await worker.evaluate("""() => {
                    self.slowRequests=0;
                    self.fetch=(url,opts)=>new Promise((resolve,reject)=>{
                        self.slowRequests++;
                        opts.signal.addEventListener('abort',()=>reject(Error('fixture timeout')),{once:true});
                    });
                }""")
                started=await send({"type":"start","tab":tabid})
                assert started is True,started
                await page.bring_to_front()
                for _ in range(45+LESSONS*11):
                    await asyncio.sleep(1)
                    report=await send({"type":"view"})
                    if not report["run"]["active"]:
                        break
                print(json.dumps({"end":report["state"]["status"],"submits":submits,"ended":ends,"visits":visits},ensure_ascii=True))
                assert ends==list(range(1,LESSONS+1)) and visits==ends,(ends,visits,report["state"])
                assert submits==[(1,"picked=true,false,true")],submits
                assert report["state"]["counts"]["guesses"]==0 and report["state"]["counts"]["review"]==1 and not report["run"]["active"]
                assert report["state"]["counts"]["lessons"]==LESSONS-1
                assert any("搜索未成功" in r["line"] for r in report["state"]["logs"])
                assert await worker.evaluate("async()=>Object.values(await chrome.storage.local.get(null)).some(v=>Array.isArray(v) && v.some(r=>r['题目']==='多选题'))")
                print(f"PASS: Edge MV3, two origins, {LESSONS} media endings, multi-select, published answer, network timeout, skip without guessing, native next, final stop")
                await page.goto(SITE+"/lesson/2")
                assert await send({"type":"start","tab":tabid}) is True
                for _ in range(25):
                    if await worker.evaluate("self.slowRequests")>=2:
                        break
                    await asyncio.sleep(0.25)
                assert await worker.evaluate("self.slowRequests")>=2
                await send({"type":"stop"})
                await asyncio.sleep(7)
                assert len(submits)==1
                assert not (await send({"type":"view"}))["run"]["active"]
                print("PASS: stopping during a pending search prevents late submission")
                await page.goto(SITE+"/fault")
                await page.bring_to_front()
                await panel.reload()
                await panel.get_by_text("自动操作已停止",exact=True).wait_for()
                await panel.locator("#start").click()
                await panel.locator("#start").wait_for(state="hidden")
                await page.reload()
                for _ in range(65):
                    await asyncio.sleep(1)
                    report=await send({"type":"view"})
                    if report["state"]["skipped"]: break
                await asyncio.sleep(6)
                assert page.url.endswith("/fault") and report["run"]["active"] and report["state"]["skipped"],report
                print("PASS: reload restores the course, broken video with unfinished task stays on the current page")
            finally:
                await ctx.close()

if __name__=="__main__":
    asyncio.run(verify())

