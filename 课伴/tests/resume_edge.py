"""Restart Edge with a temporary profile and the same unpacked extension."""
import asyncio
import json
import os
import tempfile
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1] / "extension"
SITE = "https://course.chaoxing.com/mycourse/studentstudy?courseId=94&chapterId=7&clazzid=3"
HTML = """<!doctype html><meta charset=utf-8><div class="prev_ul">
<button>1 教学内容</button><button>2 自测题</button><button>3 课后作业</button></div>
<main></main><script>
window.sent=0;
const buttons=[...document.querySelectorAll('.prev_ul button')];
function show(n) {
  window.part=n;
  buttons.forEach((el,i)=>{el.classList.toggle('active',i+1===n);el.onclick=()=>show(i+1)});
  document.querySelector('main').innerHTML=n===2?
   '<form><fieldset><legend>2 + 3 =</legend><label><input type=radio name=a>5</label>'+
   '<label><input type=radio name=a>9</label></fieldset>'+
   '<div class=mark_item><div class=mark_name>填空题 测试代号</div>第1空<input id=blank></div>'+
   '<button type=button disabled onclick="window.sent++">提交</button></form>':
   '<i data-task-state="pending">未完成</i>';
}
show(INITIAL);
</script>"""

async def verify_resume():
    exe=Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe"
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        async with async_playwright() as pw:
            for step in [0,1]:
                ctx=await pw.chromium.launch_persistent_context(tmp,executable_path=str(exe),headless=True,
                    args=[f"--disable-extensions-except={ROOT}",f"--load-extension={ROOT}"])
                try:
                    async def route(r):
                        await r.fulfill(content_type="text/html;charset=utf-8",body=HTML.replace('INITIAL','1' if step else '2'))
                    await ctx.route("https://course.chaoxing.com/**",route)
                    worker=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker",timeout=12000)
                    panel=await ctx.new_page()
                    await panel.goto(worker.url.replace('worker.js','panel.html'))
                    async def send(kind,**kwargs):
                        return await panel.evaluate('m=>chrome.runtime.sendMessage(m)',dict(type=kind,**kwargs))
                    page=await ctx.new_page()
                    await page.goto(SITE+'&token='+str(step))
                    await panel.bring_to_front()
                    if not step:
                        tab=await worker.evaluate("async()=> (await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id")
                        prefs=await send('settings')
                        prefs.update(online=False,bankText=json.dumps([{'题目':'填空题 测试代号','答案':['LOCAL_ONLY_94']}]))
                        assert await send('save',**prefs) is True
                        assert await send('start',tab=tab) is True
                    for _ in range(90):
                        v=await send('view')
                        state=v.get('state') or {}
                        if (state.get('counts') or {}).get('restored' if step else 'answers',0)>=2: break
                        await asyncio.sleep(.35)
                    else:
                        raise AssertionError((step,state.get('status'),state.get('counts'),state.get('lesson'),v.get('owner')))
                    assert await page.evaluate("()=>[window.part,document.querySelector('input').checked,document.querySelector('#blank').value,window.sent]")==[2,True,'LOCAL_ONLY_94',0]
                    if not step:
                        token=v['run']['token']
                        assert 'savedRows' not in state
                        assert await worker.evaluate("""async token=>{
                          const k='state.'+token,rows=(await chrome.storage.local.get(k))[k].savedRows;
                          return Object.keys(rows).length===2 && !JSON.stringify(rows).includes('LOCAL_ONLY_94');
                        }""",token)
                    else:
                        assert v['run']['token']==token and state['counts']['answers']==2 and state['counts']['lessons']==0
                        assert await send('stop') is True
                        await page.reload()
                        await asyncio.sleep(2)
                        assert not (await send('view'))['run']['active']
                        print('PASS Edge restart, changed token, part 2, encrypted choice + blank restored and manual stop respected')
                finally:
                    await ctx.close()

if __name__=='__main__':
    asyncio.run(verify_resume())
