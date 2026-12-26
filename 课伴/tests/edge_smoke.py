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
                if path=="/audit":
                    await r.fulfill(content_type="text/html;charset=utf-8",body="""<div id="coursetree"></div>
                        <main></main><script>
                        const root=document.querySelector('#coursetree'),box=document.querySelector('main');
                        window.historyRows=[]; window.played=0;
                        function openRow(n){
                          historyRows.push(n);
                          root.innerHTML=[1,2,3].map(i=>'<div data-chapterid="'+i+'" class="posCatalog_select '+
                            (i===n?'posCatalog_active':'')+'"><button class="posCatalog_name" onclick="openRow('+i+')">课节 '+i+
                            '</button><input type="hidden" class="jobUnfinishCount" value="'+(i===1&&!played?1:0)+'"></div>').join('');
                          box.innerHTML=n===1?'<div class="prev_ul"><button onclick="show(1)">教学内容</button>'+
                            '<button onclick="show(2)">教学课件</button></div><article></article>':'已学习';
                          if(n===1)show(2);
                        }
                        function show(i){
                          document.querySelectorAll('.prev_ul button').forEach((b,j)=>b.classList.toggle('active',j+1===i));
                          const area=document.querySelector('article');
                          area.innerHTML=i===1?'<div data-task-state="pending" data-jobid="j1"><audio muted controls src="/clip.wav"></audio></div>':'无任务';
                          if(i===1)document.querySelector('audio').onended=()=>{
                            played++;
                            area.firstChild.dataset.taskState='done';
                            root.querySelector('input').value=0;
                          };
                        }
                        openRow(3);
                        </script>""")
                elif path=="/readsvr/book/mooc":
                    await r.fulfill(content_type="text/html;charset=utf-8",body="""<div id="reader">阅读</div>
                        <select id="pagejump"><option>1</option><option>2</option><option>3</option></select>
                        <i data-task-state="pending">任务点</i>
                        <script>window.turns=[];document.querySelector('select').onchange=e=>{
                          turns.push([e.target.selectedIndex,performance.now()]);
                          if(turns.length===2)document.querySelector('i').dataset.taskState='done';
                        };</script>""")
                elif path=="/discard":
                    await r.fulfill(content_type="text/html;charset=utf-8",body='<i data-task-state="pending">任务点</i>')
                elif path=="/late":
                    await r.fulfill(content_type="text/html;charset=utf-8",body="""<iframe src="/work?workId=77"></iframe>
                       <button class="nextChapter" onclick="window.advanced++">下一节</button>
                       <script>window.advanced=window.sent=0;</script>""")
                elif path=="/work":
                    await r.fulfill(content_type="text/html;charset=utf-8",body=(
                        '<div role="status">提交成功</div>' if 'result' in url.query else
                        '<form><fieldset><legend>多选题</legend><label><input type=checkbox>黄</label>'
                        '<label><input type=checkbox>红</label><label><input type=checkbox>蓝</label></fieldset>'
                        '<button type="button" onclick="top.sent++">提交</button></form>'))
                elif path in ("/fault","/recovered"):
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
                await send({"type":"stop"})
                await page.goto(SITE+"/audit?courseId=1&chapterId=3")
                # Browsers can require a real user gesture in the course document for audio.
                await page.locator("main").click()
                initial=await worker.evaluate("async id=>(await chrome.tabs.get(id)).autoDiscardable",tabid)
                assert await send({"type":"start","tab":tabid}) is True
                assert not await worker.evaluate("async id=>(await chrome.tabs.get(id)).autoDiscardable",tabid)
                for _ in range(75):
                    await asyncio.sleep(1)
                    report=await send({"type":"view"})
                    if not report["run"]["active"]: break
                assert not report["run"]["active"],report
                assert report["state"]["audit"]==dict(unknown=0,locked=0,left=0,verified=3),report
                assert await page.evaluate("()=>[historyRows,played]")==[[3,1],1],report
                assert await worker.evaluate("async id=>(await chrome.tabs.get(id)).autoDiscardable",tabid)==initial
                print("PASS: middle start, directory backfill, earlier tab, audio, final reconciliation and tab preference")
                await page.goto(SITE+"/late")
                assert await send({"type":"start","tab":tabid}) is True
                await page.wait_for_function("window.sent===1",timeout=20000)
                await worker.evaluate("""async()=>{
                  const db=chrome.storage.local, key='state.'+(await db.get('run')).run.token;
                  const s=(await db.get(key))[key];
                  s.submittedSheet.until=Date.now()-10000;
                  await db.set({[key]:s});
                }""")
                await page.evaluate("document.querySelector('iframe').src='/work?workId=78&result=1'")
                await asyncio.sleep(5)
                report=await send({"type":"view"})
                assert report["state"]["paperOpen"] and await page.evaluate("window.advanced===0 && window.sent===1"),report
                await page.evaluate("document.querySelector('iframe').src='/work?workId=77&result=1'")
                await page.wait_for_function("window.advanced===1",timeout=15000)
                report=await send({"type":"view"})
                assert await page.evaluate("window.sent===1") and not report["state"]["paperOpen"],report
                await send({"type":"stop"})
                print("PASS: replaced worksheet, ignored unrelated result, accepted matching late receipt without resubmitting")
                await page.goto(SITE+"/readsvr/book/mooc?timing=2")
                await send({"type":"playback","autoRead":True,"speedLimit":2,"readSeconds":1})
                assert await send({"type":"start","tab":tabid}) is True
                await page.wait_for_function("turns.length>=2",timeout=20000)
                turns=await page.evaluate("window.turns")
                assert [v[0] for v in turns]==[1,2] and turns[0][1]>=2000 and turns[1][1]-turns[0][1]>=2000,turns
                await send({"type":"stop"})
                print("PASS: timed reader advances in order, respecting page duration")
                await page.goto(SITE+"/discard")
                await panel.bring_to_front()
                assert await send({"type":"start","tab":tabid}) is True
                for _ in range(40):
                    await asyncio.sleep(.2)
                    before=await send({"type":"view"})
                    if before["state"].get("safeReload"): break
                assert before["state"].get("safeReload"),before
                replaced=await worker.evaluate("async id=>(await chrome.tabs.discard(id)).id",tabid)
                for _ in range(45):
                    await asyncio.sleep(1)
                    after=await send({"type":"view"})
                    if after["state"].get("topDoc") and after["state"]["topDoc"]!=before["state"]["topDoc"]: break
                assert after["state"]["topDoc"]!=before["state"]["topDoc"],after
                assert after["owner"]==replaced and after["run"]["token"]==before["run"]["token"],after
                assert after["state"]["counts"]["lessons"]==0
                await send({"type":"stop"})
                assert await worker.evaluate("async id=>(await chrome.tabs.get(id)).autoDiscardable",replaced)==initial
                print("PASS: real tab discard, safe reload, session preserved and original preference restored")
            finally:
                await ctx.close()

if __name__=="__main__":
    from resume_edge import verify_resume
    asyncio.run(verify())
    asyncio.run(verify_resume())

