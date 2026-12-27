(() => {
  if (globalThis.courseAssistant) return;
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const visible = el => !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden],[aria-hidden="true"]'));
  const active = el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const text = el => clean(el?.innerText || el?.getAttribute('aria-label') || el?.value || el?.title);
  const buttonSelector='button,a,input[type="button"],input[type="submit"],[role="button"],.ans-videoquiz-submit,.ans-videoquiz-continue';
  const buttons = root => all(root,buttonSelector).filter(active);
  const findButton = (root, re) => buttons(root).find(el => re.test(text(el)));
  const ids = new WeakMap();
  const doc = crypto.randomUUID();
  let serial = 0;
  const id = el => { if (!ids.has(el)) ids.set(el, ++serial); return doc + ':' + ids.get(el); };
  const quizSelector = '.ans-videoquiz,.ans-videoquiz-container,.video-quiz,.quiz-question,[data-quiz],fieldset,[role="dialog"],.TiMu,.questionLi,.x-tiku_show,.mark_item,.questionItem,.question-item,.fill-blank,[data-question-type="fill"],[data-question-type="judge"],.singleQuesId';
  const titleSelector = 'legend,.ans-videoquiz-title,.ans-videoquiz-question,.question-title,.Zy_TItle,.mark_name,.stem,[data-question],.tkItem_title,.x-tiku-title,.questionTitle,.question-stem,.question_tit,.questionStem,.QtTitle,h2,h3';
  const navActive = '.posCatalog_active,[aria-current="page"],[aria-current="step"],.chapter-list .active,.catalog .active,.chapter.current';
  const nextPattern = /^(?:下一(?:小节|节|章|讲|课|个视频)|下一个视频|next lesson|next video)[\s›>»→]*$/i;
  const catalogSelector='#coursetree,.posCatalog_select,.chapter-list,.catalog,.posCatalog,.posCatalog_list';
  const partLabels=/教学内容|自测题|章节测验|课后作业|教学课件|课前预习|随堂练习|课后练习|课后测试|学习资料|拓展阅读|学习检测|学习测验/;
  // Only numbered course siblings or explicit course tab strips. Never treat
  // the page-number palette in a quiz or the right hand catalog as tabs.
  function subsection() {
    const courseTabs='.prev_ul,.tabtags,.chapter-tabs,.knowledgeTab,#prev_tab';
    const groups=new Set(all(document,courseTabs+',[role="tablist"]'));
    const named=partLabels.test(document.body?.textContent || '');
    if (named) for (const node of all(document,'[role="tab"],li,button,a,.tab_item,[onclick],span')) {
      if (!node.parentElement || node.childElementCount>4) continue;
      const label=node.textContent.trim();
      if (label.length<=32 && partLabels.test(label) && !node.closest(catalogSelector+',form,[role="dialog"],.TiMu,.mark_item'))
        groups.add(node.parentElement);
    }
    for (const group of groups) {
      if (!visible(group) || group.closest(catalogSelector+',form,[role="dialog"]')) continue;
      const items=[...group.children].filter(el=>visible(el) && !el.matches('script,style') && text(el));
      if (items.length<2 || items.length>32) continue;
      const labels=items.map(text);
      if (labels.some(l=>l.length>40 || !/[一-龥a-z]/i.test(l))) continue;
      const known=group.matches(courseTabs);
      const hits=labels.filter(l=>partLabels.test(l)).length;
      const numbered=labels.every((l,i)=>Number(l.match(/^\s*(\d+)(?![\d.])/u)?.[1])===i+1);
      if (!known && !(numbered && hits || group.matches('[role="tablist"]') && hits>=2)) continue;
      const selected='.active,.cur,.current,.on,.selected,.curr,.tabActive,[aria-selected="true"],[aria-current="step"]';
      let marked=items.filter(el=>el.matches(selected) || el.querySelector(selected));
      if (!marked.length && (known || numbered)) marked=items.filter(el=>{
        const [r,g,b]=getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) || [];
        return b>r+60 && b>g+25;
      });
      if (marked.length!==1) continue;
      const i=items.indexOf(marked[0]),adjacent=items[i+1];
      const next=adjacent?.querySelector('button,a,[role="tab"]') || adjacent;
      const label=labels[i].match(partLabels)?.[0];
      return {index:i+1,count:items.length,label,group,items,button:canNavigate(next)?next:null};
    }
    return null;
  }
  let profile={};
  function navigation(panes=readers()) {
    const outsideReader=el=>active(el) && !panes.some(pane=>pane.contains(el));
    const selected=profile.current && all(document,profile.current).find(visible);
    const current = selected || document.querySelector('#coursetree .posCatalog_active') || all(document,'.chapter-list .active,.catalog .active,.chapter.current,.posCatalog_active').find(visible) || all(document,navActive).find(visible);
    const tree = current?.closest('#coursetree');
    const catalog = tree || current?.closest('nav,.chapter-list,.catalog,.posCatalog,.posCatalog_list,ul');
    const entries=catalog?all(catalog,'.posCatalog_select'):[];
    const rows=entries.length?entries:catalog?all(catalog,'a[href],button,.posCatalog_name').filter(outsideReader):[];
    const pos=rows.findIndex(el=>el===current || current.contains(el) || el.contains(current));
    const nextRow=pos>=0?rows[pos+1]:null;
    const link=(entries.length && nextRow?.querySelector('.posCatalog_name,a[href],button')) || nextRow;
    const strict = /(^|\.)(chaoxing|xueyinonline)\.com$/.test(location.hostname);
    // A chapter named “下一课” in the directory must not pull the page back up
    // before a lazy footer gets its first scroll event.
    const footerControl=el=>!el.closest(catalogSelector) && outsideReader(el);
    const lastControl=(selector,re)=>all(document,selector).findLast(el=>footerControl(el) && (!re || re.test(text(el))));
    const moocNext=profile.next && (all(document,profile.next).find(el=>footerControl(el) && !el.closest('.disabled,.z-dis,[disabled]')) ||
      lastControl(buttonSelector,/^(?:下一单元|下一小节|下一个单元|继续下一节|下一课时|下一课件)[\s›>»→]*$/));
    const explicit = moocNext || lastControl('.nextChapter,#prevNextFocusNext,.nextSection,.nextSubsection') || lastControl(buttonSelector,nextPattern) ||
      (!strict && lastControl('[rel="next"]')) ||
      lastControl('.jb_btn,[onclick]',nextPattern);
    const next = explicit || (!profile.next && !strict && link);
    const last = pos >= 0 && pos === rows.length - 1;
    const title=(current?.querySelector('.posCatalog_name,.chapter-name') || current)?.cloneNode(true);
    if (title) all(title,'.orangeNew,.greenNew,[data-remaining],.ans-job-icon').forEach(b=>b.remove());
    const following=link && (tree || current.closest('.chapter-list,.catalog,.posCatalog,.posCatalog_list')) && link;
    const forward=explicit && (nextPattern.test(text(explicit)) || explicit.matches('.nextChapter,#prevNextFocusNext,.nextSection,.nextSubsection') ||
      moocNext===explicit);
    const directory=canNavigate(following)?following:null;
    const skip=forward && canNavigate(explicit)?explicit:directory;
    const alternate=directory!==skip?directory:null;
    const row=current?.closest('.posCatalog_select') || current;
    const catalogKey=rowKey(row,pos);
    const part=strict && (window===window.top || !/\/(?:work|quiz|video|pdf)\b/i.test(location.pathname))?subsection():null;
    const partFooter=!!explicit && /^(?:下一小节|下一页|下一单元)/.test(text(explicit));
    const local=!!(part || partFooter || (strict && /\/studentstudy\/?$/i.test(location.pathname)));
    return { next, skip, alternate, directory, explicit:!!explicit, last, current, strict,part,partFooter,local,
      entries:strict && pos>=0 && entries.length?entries:null,
      catalog:catalogKey,chapter:clean(title?.textContent).slice(0,140) };
  }
  function rowKey(row,pos) {
    const key=row?.dataset.chapterid || row?.dataset.chapterId || row?.dataset.unitId ||
      row?.querySelector('.posCatalog_name')?.getAttribute('data-chapterid');
    return key && /^[\w-]{1,100}$/.test(key)?key:pos>=0?'row-'+pos:'';
  }
  // Return opaque click handles, never directory URLs or course text.
  function outline(nav) {
    if (!nav.entries) return;
    const rows=nav.entries.map((row,i)=>{
      const link=row.querySelector('.posCatalog_name,a[href],button') || row;
      const {remaining,catalogDone}=catalogProgress(row);
      const locked=!!row.closest('.locked,.disabled,[data-locked="true"],[aria-disabled="true"]') ||
        !!row.querySelector('.icon-lock,.lock,[title="未解锁"],[title="已锁定"]');
      return {key:rowKey(row,i),remaining,done:catalogDone,locked,
        target:!locked && canNavigate(link)?id(link):null};
    });
    return rows;
  }
  // Restrict disclosure to catalog containers, never course links or resource controls.
  function collapsedGroups() {
    const tree=document.querySelector('#coursetree,.posCatalog_list,.posCatalog');
    if (!tree || !visible(tree)) return [];
    return all(tree,'details > summary,[aria-expanded],.posCatalog_title .arrow,.posCatalog_head .arrow,.chapter-toggle')
      .flatMap((el,i)=>{
        if (!active(el) || el.closest('a,form,[role=dialog],.posCatalog_select,.locked,[aria-disabled=true]') ||
            el.querySelector('a[href],.posCatalog_name')) return [];
        const details=el.matches('summary') && el.parentElement;
        const controls=el.getAttribute('aria-controls');
        const area=details || document.getElementById(controls||'') || el.closest('.posCatalog_title,.posCatalog_head')?.nextElementSibling;
        const closed=details?!details.open:el.getAttribute('aria-expanded')==='false' ||
          area && tree.contains(area) && !visible(area) && area.querySelector('.posCatalog_select');
        const pending=!closed && !!(area || controls) &&
          (!area?.querySelector('.posCatalog_select') || area?.getAttribute('aria-busy')==='true');
        if (!closed && !pending || area && !tree.contains(area)) return [];
        return [{target:id(el),index:i,el,pending}];
      });
  }
  function canNavigate(el) {
    if (!el || !active(el) || el.closest('.disabled,.locked,[disabled],[aria-disabled="true"],[role="dialog"],form')) return false;
    const link=el.closest('a[href]');
    if (!link) return true;
    const stub=/^(?:#|javascript:\s*(?:void\s*\(\s*0\s*\))?\s*;?)$/i.test(link.getAttribute('href').trim());
    return link.target!=='_blank' && (stub || (link.origin===location.origin && link.href!==location.href));
  }
  function needsUser() {
    return all(document,'input[type="password"],[autocomplete="one-time-code"],[id*="captcha" i],iframe[src*="captcha" i]').some(visible) ||
      all(document,'[role="dialog"],.modal,.dialog,.layui-layer').some(el=>visible(el) &&
        /人机验证|身份验证|人脸识别|安全验证|请先登录|验证码/.test(text(el)));
  }
  function pointState(marker) {
    const owner=marker.closest('.ans-attach-ct,[data-task-state]');
    const label=[marker.title,marker.getAttribute('aria-label'),owner?.getAttribute('data-task-state')].join(' ');
    if (/未完成|待完成|进行中|pending|incomplete/i.test(label)) return 'pending';
    if (/已完成|已通过|\b(?:done|completed)\b/i.test(label) || marker.closest('.ans-job-finished')) return 'done';
    // Only inspect the indicator itself. Neighbouring text and decorative colours are unrelated.
    for (const style of [getComputedStyle(marker),getComputedStyle(marker,'::before')]) {
      const rgb=style.backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (!rgb || rgb[3]===0) continue;
      const [r,g,b]=rgb;
      if (g>r+20 && g>b+10) return 'done';
      if (r>g && g>b+35) return 'pending';
    }
    return 'unknown';
  }
  function catalogProgress(row) {
    const counter=row?.querySelector('.orangeNew,[data-remaining]');
    const count=row?.getAttribute('data-remaining') ?? counter?.getAttribute('data-remaining') ??
      (counter?text(counter):row?.querySelector('.jobUnfinishCount')?.value);
    const remaining=count!=null && /^\d+$/.test(count.trim()) ? Number(count) : counter?.matches('.orangeNew')?1:null;
    const doneSelector='.greenNew,.icon_Completed,.icon-completed,.icon-yiwancheng,.posCatalog_completed,[data-completed="true"],[title="已完成"],[aria-label="已完成"]';
    const catalogDone=remaining===0 || (remaining==null && !!row && (row.matches(doneSelector) ||
      !!row.querySelector(doneSelector) || all(row,'i,span,em').some(el=>visible(el) && /^[✓✔√]$/.test(text(el)))));
    return {remaining,catalogDone};
  }
  function progress(nav) {
    const markers=all(document,'.ans-job-icon,[data-task-state],.ans-attach-ct.ans-job-finished')
      .filter(el=>!el.closest(catalogSelector) && !el.querySelector('.ans-job-icon,[data-task-state]') && visible(el));
    const states=markers.map(pointState);
    const row=nav.current?.closest('.posCatalog_select,[data-remaining]') || nav.current;
    return {total:states.length,done:states.filter(x=>x==='done').length,...catalogProgress(row)};
  }
  function taskList() {
    return all(document,'.ans-attach-ct,[data-task-state]').flatMap(box=>{
      if (!visible(box) || box.closest(catalogSelector) || box.querySelector('.ans-attach-ct,[data-task-state]')) return [];
      const marker=box.querySelector('.ans-job-icon') || box;
      if (marker===box && !box.matches('.ans-job-finished,[data-task-state]')) return [];
      const frame=box.querySelector('iframe');
      let job=box.dataset.jobid || frame?.dataset.jobid;
      if (!job && frame?.hasAttribute('data')) {
        try {
          const d=JSON.parse(frame.getAttribute('data'));
          job=d.jobid || d._jobid || d.property?.jobid || d.property?._jobid;
        } catch { /* Optional metadata. Use position when absent. */ }
      }
      const kind=frame?.src.match(/\/(video|audio|pdf|ppt|work|quiz|image|document)(?:\/|\.|\?|$)/i)?.[1]?.toLowerCase() ||
        (box.querySelector('video,audio')?'media':'other');
      const state=pointState(marker);
      return [{id:job && /^[\w-]{1,100}$/.test(job)?String(job):null,node:id(box),kind,
        pending:state==='pending',done:state==='done'}];
    });
  }
  function completedTask(el) {
    for (let node=el;node;node=node.ownerDocument.defaultView?.frameElement) {
      const owner=node.closest('.ans-attach-ct,[data-task-state]');
      if (!owner) continue;
      const marker=owner.querySelector('.ans-job-icon');
      if (!marker && !owner.matches('[data-task-state],.ans-job-finished')) continue;
      return pointState(marker || owner)==='done';
    }
    return false;
  }
  // Only operate the site's own sequential controls. Respect its dwell time
  // and disabled states. A counter or an image on its own is not a pager.
  function timedPage() {
    if (!/\/readsvr\/book\/mooc\b/i.test(location.pathname)) return;
    const reader=document.querySelector('#reader');
    const select=document.querySelector('select#pagejump');
    if (!visible(reader) || completedTask(reader) || !select?.options.length || select.selectedIndex<0) return;
    const timing=Number(new URL(location.href).searchParams.get('timing'));
    const button=all(document,'.readerPager').find(el=>active(el) &&
      /^(下一页|下页|next|›|→)$/i.test(text(el) || el.title));
    return {key:id(select),index:select.selectedIndex,count:select.options.length,
      delay:timing>0 && Number.isFinite(timing)?timing:60,button,select};
  }
  function readers() {
    const roots=new Set();
    const main=document.scrollingElement;
    const nested=window!==window.top;
    const viewerFrame=nested && (/\/(?:pdf|ppt|document|slide)(?:\/|\.|$)/i.test(location.pathname) || /panView/i.test(window.frameElement?.id || ''));
    const areas=all(document,'[data-document-viewer],#viewerContainer,.pdfViewer,.docViewer,.slide-viewer,.reader-container,#docContainer,.ans-attach-ct .document-reader');
    if (profile.reader) areas.push(...all(document,profile.reader));
    for (const area of areas.filter(visible)) {
      let el=area;
      while (el && el!==main && el!==document.body) {
        if (el.clientHeight && el.scrollHeight>el.clientHeight+2 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) {
          roots.add(el);break;
        }
        el=el.parentElement;
      }
      const dedicated=viewerFrame || (nested && area.matches('.pdfViewer,#viewerContainer,#docContainer') && !document.querySelector('.ans-attach-ct'));
      if (dedicated && (!el || el===main || el===document.body) && main) roots.add(main);
    }
    if (viewerFrame && !roots.size) {
      const panes=all(document,'div,section,main').filter(el=>el.clientHeight>=100 && el.scrollHeight>el.clientHeight+2 &&
        visible(el) && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY));
      panes.sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight);
      if (panes[0] || main) roots.add(panes[0] || main);
    }
    return [...roots].filter(el=>el.clientHeight && el.scrollHeight>el.clientHeight+2 && !completedTask(el));
  }
  const selectedSelector='[aria-checked="true"],[aria-pressed="true"],[aria-selected="true"],[data-selected="true"],.selected,.checked,.active,.cur,.on,.check_answer_cur,.check_answer_on,.check_answer_dx_check,.check_answer_pd_check';
  const checked=el=>el.matches('input')?el.checked:el.hasAttribute('aria-checked')?el.getAttribute('aria-checked')==='true':
    el.matches(selectedSelector) || !!el.querySelector(selectedSelector);
  let filledRows=new WeakMap();
  const userEdits=new WeakSet();
  const editedFields=new WeakSet(),observedFields=new WeakSet();
  function trackBlank(field) {
    const el=currentField(field);
    if (!el || observedFields.has(el)) return;
    observedFields.add(el);
    el.addEventListener('input',event=>{
      if (event.isTrusted) editedFields.add(field.group || el);
    },true);
  }
  const recoveredChoices=new WeakMap();
  let deferredRows=new WeakMap(),sessionToken,resumeToken;
  const retryable=new WeakMap(),retried=new WeakMap();
  const editorSelector='.edui-editor-iframeholder iframe,iframe[id^="ueditor_"],iframe.ke-edit-iframe,.blank-input iframe,.fillBlank iframe,.fillblank iframe';
  const blankSelector='input[type="text"],input[type="number"],input:not([type]),textarea,[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"],'+editorSelector;
  // Some worksheets mark the visual copy of an answer aria-hidden. Only use
  // painted controls inside an already visible question, never a hidden copy.
  function painted(el) {
    if (!el?.isConnected || !el.getClientRects().length || el.closest('[hidden],[inert]')) return false;
    const rect=el.getBoundingClientRect();
    if (!rect.width || !rect.height || getComputedStyle(el).visibility!=='visible') return false;
    for (let p=el;p;p=p.parentElement) {
      if (getComputedStyle(p).opacity==='0') return false;
      if (p.matches(quizSelector)) break;
    }
    return true;
  }
  const allowedField=el=>!el.readOnly && !el.disabled &&
    !el.closest('nav,.search,.comment,.notes,[role="search"],[inert],[aria-readonly="true"],[aria-disabled="true"]') &&
    !el.matches('[autocomplete]:not([autocomplete="off"]):not([autocomplete="on"])') &&
    !/验证码|密码|搜索|姓名|手机号|学号|评论|笔记/.test([el.placeholder,el.getAttribute('aria-label')].join(' '));
  function editorBody(el) {
    const body=el.contentDocument?.body;
    if (!body || !allowedField(body)) return null;
    if (body.isContentEditable || body.ownerDocument.designMode==='on') return body;
    const inside=all(body,'[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]')
      .filter(node=>node.isContentEditable && allowedField(node) && painted(node));
    return inside.length===1?inside[0]:null;
  }
  function writableFields(root) {
    const fields=[];
    for (const el of all(root,blankSelector)) {
      if (!allowedField(el) || !painted(el) || fields.some(parent=>parent.contains(el))) continue;
      if (el.tagName==='IFRAME') {
        const body=editorBody(el);
        if (body) fields.push(body);
      } else if (el.matches('input,textarea') || el.isContentEditable) fields.push(el);
    }
    return fields;
  }
  const valueOfField=el=>String(el?.value??el?.innerText??'').replace(/[\u200B\uFEFF]/g,'').trim();
  const slotLabel=/第\s*(\d+)\s*空/g;
  const activatedSlots=new WeakSet();
  // One numbered blank may have a display surface, a hidden backing textarea
  // and a rich editor. Group by the nearest unique ordinal, never by dividing
  // a raw control count or pairing controls across questions.
  function numberedSlots(box) {
    const labels=[...text(box).matchAll(slotLabel)].map(m=>Number(m[1]));
    if (!labels.length || labels.length>12 || labels.some((n,i)=>n!==i+1)) return [];
    const groups=new Map();
    for (const field of all(box,blankSelector)) {
      if (!allowedField(field)) continue;
      for (let group=field.parentElement;group && group!==box;group=group.parentElement) {
        if (!painted(group)) continue;
        const label=text(group);
        if (/填空题/.test(label)) break;
        const ordinal=[...label.matchAll(slotLabel)];
        if (!ordinal.length) continue;
        if (ordinal.length>1) break;
        const index=Number(ordinal[0][1]);
        if (groups.has(index) && groups.get(index)!==group) return [];
        groups.set(index,group);
        break;
      }
    }
    if (groups.size!==labels.length || labels.some(n=>!groups.has(n))) return [];
    return labels.map(index=>({group:groups.get(index),index}));
  }
  function currentField(field) {
    if (!field.group) return field;
    const live=writableFields(field.group);
    if (live.length!==1) return null;
    activatedSlots.add(field.group);
    return live[0];
  }
  // Plain answers can also be stored as <p>0</p>. Never attach parsed HTML
  // to the document or assign anything to the page's submission controls.
  function plainAnswer(value) {
    return value.replace(/<\/?(?:p|br|div|span|strong|b|em|i)\b[^>]*>/gi,'')
      .replace(/&nbsp;|&#160;/gi,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
      .replace(/&amp;/g,'&').replace(/[\u200B\uFEFF]/g,'').trim();
  }
  function pairedTextarea(field) {
    if (!field.group) return null;
    const candidates=all(field.group,'textarea').filter(el=>
      !el.matches(':disabled') && !painted(el) && allowedField(el));
    return candidates.length===1?candidates[0]:null;
  }
  function submitField(field,saved) {
    const el=pairedTextarea(field);
    return el && (el.name.trim() || saved.mirrors)?el:null;
  }
  function fieldText(field) {
    const el=currentField(field);
    if (el || !field.group) return valueOfField(el);
    // A blur can collapse the editor back to a preview. Never write a hidden
    // backing field. Only read it within this specific, previously opened slot.
    if (!activatedSlots.has(field.group)) return '';
    const preview=clean(field.group.innerText).replace(/^第\s*\d+\s*空\s*[:：]?\s*/,'').trim();
    if (preview && !/^(?:点击|请|输入|填写|双击)/.test(preview)) return preview;
    const backing=all(field.group,'textarea').filter(allowedField);
    if (backing.length===1 && backing[0].value.trim())
      return plainAnswer(backing[0].value);
    return '';
  }
  async function openSlot(field,until) {
    const live=currentField(field);
    if (live || !field.group || Date.now()>=until) return live;
    const group=field.group;
    if (!painted(group) || group.querySelector('input[type="password"],[autocomplete="one-time-code"]') ||
        group.closest('a,button,[role="button"],[aria-disabled="true"]') || writableFields(group).length) return null;
    const surfaces=all(group,'[role="textbox"],.blank-input,.edui-editor,.edui-editor-iframeholder,.fillblank,.fillBlank,[onclick],div,p,span')
      .filter(el=>painted(el) && allowedField(el) && !el.closest('button,a,[role="button"],.edui-editor-toolbarbox') &&
        !el.querySelector('button,a,[role="button"]') && !/第\s*\d+\s*空/.test(text(el)) && el.clientWidth>=45);
    const surface=surfaces.findLast(el=>el.matches('[role="textbox"],[onclick],.blank-input,.edui-editor-iframeholder')) ||
      surfaces.at(-1);
    if (!surface) return null;
    if (handsOn() || stopped || !await bring(surface,'center') || !surface.isConnected ||
        Date.now()>=until || handsOn() || stopped || needsUser()) return null;
    surface.click();
    const end=Math.min(until,Date.now()+550);
    while (group.isConnected && Date.now()<end) {
      const editor=currentField(field);
      if (editor) return editor;
      await new Promise(resolve=>setTimeout(resolve,45));
    }
    return null;
  }
  function blankFields(box) {
    if (!/填空题|第\s*[一二三四五六七八九十\d]+\s*空/.test(text(box)) &&
        !box.matches('.fill-blank,[data-question-type="fill"]') &&
        !box.querySelector('[placeholder*="第"][placeholder*="空"],.fillblank,.fillBlank,.blank-input')) return [];
    const slots=numberedSlots(box);
    if (slots.length) {
      for (const field of slots) {
        if (!currentField(field) && (!activatedSlots.has(field.group) || writableFields(field.group).length)) return [];
      }
      return slots;
    }
    const fields=writableFields(box);
    return fields.length<=12?fields:[];
  }
  // Some pages display readable type while the text API returns clusters of
  // unrelated glyphs. Treat this as a hint, not a character substitution table.
  function suspectText(s) {
    if (/[\uFFFD\uE000-\uF8FF]|锟斤拷|(?:Ã.|Â.){2}/u.test(s)) return true;
    const rare=s.replace(/[合吉同名向后各否含听启吸告吹周命和品响哈咨哪唤唯唱商啊问啮善喜喝喷器噪]/gu,' ');
    if (/[\u54e0-\u56a6].{0,8}[\u54e0-\u56a6]/u.test(rare)) return true;
    // Look for unusually concentrated runs across CJK, ignoring numbering
    // and embedded formulas. No attempt to map or modify the site's text.
    const chars=s.slice(0,1800).replace(/\[图\d+\]|(?:多选|单选|判断|填空)题/g,'')
      .replace(/[^\u3400-\u9fff]/gu,'').replace(/[一二三四五六七八九十百千万上下左右大小多少年月日东西南北高中低长短甲乙丙丁]/gu,'');
    for (let i=0;i+2<chars.length;i++) {
      const points=Array.from(chars.slice(i,i+9),ch=>ch.charCodeAt(0)).sort((a,b)=>a-b);
      for (let j=2;j<points.length;j++) {
        if (points[j]-points[j-2]<=40 && points[j-2]<points[j-1] && points[j-1]<points[j]) return true;
        if (j>=3 && points[j]-points[j-3]<=160 && points[j-3]<points[j]) return true;
      }
    }
    return false;
  }
  function permutationEvidence(stem) {
    const parts=stem.normalize('NFKC').match(/[0-9]{4,}/g);
    if (!parts || parts.length>12 || !parts.every(p=>p.length<=9 &&
        [...p].sort().join('')==='123456789'.slice(0,p.length))) return;
    return parts;
  }
  function optionText(q,c,i) {
    if (!q.visual) return c.name.slice(0,500);
    const math=c.name.normalize('NFKC').replace(/\s/g,'');
    return /^(?:\d{1,2}|n=4k(?:[+-][0-3])?)$/.test(math)?math:'见配图选项 '+String.fromCharCode(65+i);
  }
  // Copy text and inline formula references in reading order. Never serialize markup or image URLs.
  function questionText(root,pictures,blanks=false,skip,runs) {
    if (!root) return '';
    if (!runs && !blanks && !root.matches('img,canvas,[data-latex],[data-formula]') && !root.querySelector('img,canvas,math,mjx-container,[data-latex],[data-formula],textarea,[contenteditable],sup,sub')) return text(root);
    const parts=[];
    function add(value,node,picture) {
      parts.push(value);
      if (!runs) return;
      const style=node && getComputedStyle(node);
      if (style && (style.visibility!=='visible' || style.opacity==='0' || style.fontSize==='0px')) return;
      runs.push({value,font:style?.fontFamily,picture});
    }
    function visit(el) {
      if (el.nodeType===3) {add(el.nodeValue,el.parentElement);return;}
      if (el.nodeType!==1 || skip?.has(el) || el.matches('script,style,.edui-editor-toolbarbox,.correct-answer,.right-answer,.analysis,[hidden],[inert]') ||
          el.matches('[aria-hidden="true"]') && !painted(el) ||
          el!==root && (el.matches('button') || getComputedStyle(el).display==='none')) return;
      if (runs && (getComputedStyle(el).opacity==='0' || getComputedStyle(el).visibility!=='visible')) return;
      if (el.matches(blankSelector)) {if (blanks) add(' ____ ');return;}
      if (el.matches('input,iframe,select,[contenteditable]:not([contenteditable="false"])')) return;
      if (el.matches('img,canvas,math,mjx-container,[data-latex],[data-formula]')) {
        const alt=clean(el.dataset.latex || el.getAttribute('data-formula') ||
          el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
          el.getAttribute('aria-label') || el.alt || el.getAttribute('title'));
        if (alt && !/^(?:图片\d*|公式\d*|图像|image|equation|\S+\.(?:gif|jpe?g|png|webp)(?:\?.*)?)$|https?:|data:image/i.test(alt)) {
          add(' '+alt+' ');return;
        }
        if (el.matches('img,canvas')) {
          if (painted(el)) add(' [图'+pictures.push(el)+'] ',null,pictures.length-1);
          return;
        }
      }
      // innerText flattens x² and x₂ into the same x2. Mark the operation
      // explicitly in text and in the rebuilt question-only image.
      const script=el.matches('sup,sub');
      if (script) add((el.matches('sup')?'^':'_')+'{');
      if (el.matches('br,p,div,li')) add(' ');
      for (const child of el.childNodes) visit(child);
      if (script) add('}');
      if (el.matches('p,div,li')) add(' ');
    }
    visit(root);
    return clean(parts.join(''));
  }
  function blankQuestion(box,title,fields) {
    const headingOnly=!title || (!title.querySelector('img,canvas') &&
      !text(title).replace(/填空题|共\d+题|[\d.、（）：:【】_\s]/g,''));
    const root=headingOnly?box:title;
    const pictures=[];
    const groups=new Set(fields.map(f=>f.group).filter(Boolean));
    const stem=questionText(root,pictures,true,groups).replace(/第\s*\d+\s*空\s*[:：]?\s*____/g,'').trim();
    if (!stem || !stem.replace(/填空题|第\d+空|[\d.、（）：:【】_\s]/g,'')) return null;
    return {box,stem,fields,pictures,choices:[],multi:false,visual:suspectText(stem),roots:[root]};
  }
  // Use the same question-only traversal for visual input. The renderer never
  // captures a tab, the answer editor, the user's entries or the surrounding page.
  function layoutQuestion(q,ctx,sizes) {
    const pictures=[],lines=[[]],skip=new Set(q.fields?.map(f=>f.group).filter(Boolean));
    for (const root of q.roots) questionText(root,pictures,!!q.fields,skip,lines[0]);
    for (const [i,option] of q.choices.entries()) {
      const runs=[];
      if (!q.judge && !option.source.matches('input')) questionText(option.source,pictures,false,null,runs);
      if (!runs.length) runs.push({value:option.name});
      const letter=String.fromCharCode(65+i),first=runs.find(run=>run.value.trim());
      if (first?.value.trimStart().startsWith(letter) && runs.map(r=>r.value).join('').trim().length>1)
        first.value=first.value.replace(/^\s*[A-L](?:[.、．:：)）]\s*|\s+|$)/,'');
      lines.push([{value:letter+'.  ',label:true},...runs]);
    }
    if (pictures.length!==(q.pictures?.length || 0) || pictures.some((p,i)=>q.pictures[i]!==p)) return null;
    const chunks=[];
    let top=8,x=12,height=32,start=0,width=0;
    function flush() {
      for (let i=start;i<chunks.length;i++) chunks[i].y=top+height/2;
      width=Math.max(width,x+10);
      top+=height+6;
      start=chunks.length;x=12;height=32;
    }
    for (const line of lines) {
      for (const run of line) {
        if (run.picture!=null) {
          const [w,h]=sizes[run.picture],s=Math.min(2,890/w,450/h);
          const tw=Math.ceil(w*s),th=Math.ceil(h*s);
          if (x+tw+10>985) flush();
          chunks.push({picture:run.picture,x:x+5,w:tw,h:th});
          height=Math.max(height,th+8);
          x+=tw+10;
          continue;
        }
        const font='23px '+(run.font || 'sans-serif');
        ctx.font=font;
        for (const char of run.value.replace(/\s+/g,' ')) {
          const w=ctx.measureText(char).width;
          if (x+w>985) flush();
          if (top>1800 || chunks.length>=4000) return null;
          chunks.push({char,font,x,label:run.label});
          x+=w;
        }
      }
      if (x===12) return null;
      flush();
    }
    return top<=1800?{chunks,height:top,width}:null;
  }
  const decodedPictures=new WeakMap();
  async function formulaImage(q,withLayout=false) {
    let list=q.pictures || [];
    if ((!list.length && !q.visual) || list.length>40) return null;
    // A displayed CDN image may not have requested CORS access. Only use it if
    // the source permits anonymous canvas reads. No account cookies are sent.
    const load=async el=>{
      if (el.tagName!=='IMG') return el;
      if (!el.complete) await el.decode();
      if (!el.naturalWidth) return null;
      const src=el.currentSrc || el.src;
      if (!src) return null;
      const url=new URL(src,location.href);
      if (url.protocol!=='https:' || url.origin===location.origin || el.crossOrigin==='anonymous') return el;
      const cached=decodedPictures.get(el);
      if (cached?.src===url.href && cached.naturalWidth) return cached;
      const img=new Image();
      img.crossOrigin='anonymous';img.referrerPolicy='no-referrer';img.src=url.href;
      await img.decode();
      decodedPictures.set(el,img);
      return img;
    };
    let timer;
    try {
      list=await Promise.race([Promise.all(list.map(load)),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),3000);})]);
      if (!list || list.some(el=>!el)) return null;
    } catch {return null;}
    finally {clearTimeout(timer);}
    const sizes=list.map(el=>[el.naturalWidth||el.width,el.naturalHeight||el.height]);
    if (sizes.some(([w,h])=>!w || !h)) return null;
    // Number and wrap short formulas so a sheet with many small inline images stays legible.
    const tiles=[],canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    if ((q.visual || withLayout) && document.fonts.status==='loading') {
      await Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,1600))]);
      if (document.fonts.status==='loading') return null;
    }
    const layout=q.visual || withLayout?layoutQuestion(q,ctx,sizes):null;
    if ((q.visual || withLayout) && !layout) return null;
    let x=0,y=0,row=0,width=layout?.width || 0;
    for (const [w,h] of layout?[]:sizes) {
      const scale=Math.min(sizes.length<=8?2.5:1.5,1210/w,1550/h);
      const tw=Math.ceil(w*scale),th=Math.ceil(h*scale);
      if (x && x+tw+46>1280) {y+=row;row=x=0;}
      tiles.push([x,y,tw,th]);
      x+=tw+46;width=Math.max(width,x);row=Math.max(row,th+12,36);
    }
    const height=layout?.height || y+row,scale=Math.min(layout?1.3:1,1600/height,1280/width);
    canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
    ctx.imageSmoothingQuality='high';
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.scale(scale,scale);
    try {
      if (layout) {
        ctx.textBaseline='middle';
        for (const part of layout.chunks) {
          if (part.picture!=null) ctx.drawImage(list[part.picture],part.x,part.y-part.h/2,part.w,part.h);
          else {
            ctx.font=part.label?'bold '+part.font:part.font;
            ctx.fillStyle=part.label?'#124a88':'#142334';
            ctx.fillText(part.char,part.x,part.y);
          }
        }
      }
      ctx.font='bold 16px sans-serif';ctx.fillStyle='#143960';
      for (const [index,tile] of tiles.entries()) {
        const [left,top,w,h]=tile;
        ctx.fillText('['+(index+1)+']',left+2,top+19);
        ctx.drawImage(list[index],left+38,top+5,w,h);
      }
      // Preserve tiny subscripts and signs. Keep the existing transport cap
      // for photographs and other inputs that compress poorly as PNG.
      const png=canvas.toDataURL('image/png');
      if (png.startsWith('data:image/png;') && png.length<1200000) return png;
      const data=canvas.toDataURL('image/jpeg',0.95);
      return data.startsWith('data:image/jpeg;') && data.length<1200000?data:null;
    } catch {return null;}
  }
  function blankProblem(field,expected,saved) {
    const actual=fieldText(field);
    if (!actual) return 'empty';
    if (actual!==expected) return 'changed';
    if (currentField(field)?.validity?.valid===false) return 'invalid';
    const submit=submitField(field,saved);
    if (submit) {
      const value=plainAnswer(submit.value);
      if (!value) return 'sync';
      if (value!==expected) return 'different';
    }
  }
  // Blurring a contenteditable body can leave the iframe itself focused.
  // Editors which flush on window blur then save only when the next field
  // gets focus. The final blank doesn't necessarily have a successor.
  function finishEditing(el) {
    const frame=el.ownerDocument!==document && el.ownerDocument.defaultView?.frameElement;
    el.blur();
    if (frame && document.activeElement===frame) frame.blur();
  }
  function writeAnswer(el,value) {
    const win=el.ownerDocument.defaultView;
    const init={bubbles:true,composed:true,data:value,inputType:'insertText'};
    if (!el.dispatchEvent(new win.InputEvent('beforeinput',{...init,cancelable:true})) ||
        !el.isConnected || valueOfField(el) || el.readOnly || el.disabled) return false;
    if (el.isContentEditable || el.ownerDocument.designMode==='on') {
      const line=el.querySelector(':scope > p:only-child');
      (line || el).textContent=value;
    } else {
      const proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:win.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
    }
    el.dispatchEvent(new win.InputEvent('input',init));
    el.dispatchEvent(new win.Event('change',{bubbles:true}));
    finishEditing(el);
    return true;
  }
  // Retry only an empty slot we wrote in this session. For an intact editor
  // with an empty form value, ask the page to sync it without replacing text.
  async function repairBlank(q,token) {
    const saved=filledRows.get(q.box);
    if (!q.repair || !saved || saved.token!==token || saved.key!==signature(q)) return false;
    const i=q.repair.index,field=q.fields[i],expected=saved.values[i];
    const problem=blankProblem(field,expected,saved);
    if (!problem) return 'ok';
    const fail=reason=>{
      saved.failed={slot:i+1,problem:reason};
      deferredRows.set(q.box,saved.key);
      return reason;
    };
    if (editedFields.has(field.group || field)) return false;
    if (!saved.owned[i] || saved.retried.has(i) || !['empty','sync'].includes(problem)) return fail(problem);
    const el=await openSlot(field,Date.now()+700);
    if (!el) return fail('editor');
    if (token && (token!==sessionToken || await chrome.runtime.sendMessage({type:'checkSession',token}).catch(()=>false)!==true)) return false;
    if (handsOn() || editedFields.has(field.group || field) || !q.box.isConnected || !el.isConnected || !frameVisible() || needsUser() ||
        currentField(field)!==el || !painted(q.box) || el.disabled || el.readOnly) return false;
    const other=plainAnswer(submitField(field,saved)?.value || '');
    if (other && other!==expected) return fail('different');
    saved.retried.add(i);
    el.focus({preventScroll:true});
    const current=valueOfField(el);
    if (current && current!==expected) return fail('changed');
    if (!current) {
      if (!writeAnswer(el,expected)) return fail('invalid');
    } else {
      const win=el.ownerDocument.defaultView;
      el.dispatchEvent(new win.InputEvent('input',{bubbles:true,composed:true,inputType:'insertReplacementText',data:expected}));
      el.dispatchEvent(new win.Event('change',{bubbles:true}));
      finishEditing(el);
    }
    // Re-read on a later scan, after asynchronous editor callbacks have run.
    return 'retry';
  }
  async function fillBlank(q,payload,token) {
    const fields=q.fields,values=payload.values;
    const before=fields.map(fieldText);
    if (payload.keep && !before.every(Boolean)) return 'changed';
    if (!payload.keep && (!Array.isArray(values) || fields.length!==values.length ||
        values.some((v,i)=>typeof v!=='string' || !v.trim() || v.length>180 ||
          (fields[i].maxLength>0 && v.length>fields[i].maxLength)))) return 'unselected';
    if (payload.strict && !payload.keep && before.some((v,i)=>v && v!==values[i].trim())) return 'changed';
    if (!animate()) q.box.scrollIntoView({block:'center',behavior:'instant'});
    const stamp=epoch;
    const until=Date.now()+3600;
    for (const [i,field] of fields.entries()) {
      if (before[i]) continue;
      // Keep the entire sequence within the extension's existing action deadline.
      if (stamp!==epoch || handsOn() || stopped) return false;
      const needsActivation=!currentField(field);
      const el=await openSlot(field,until);
      if (stamp!==epoch || handsOn() || stopped) return false;
      if (!el) return 'unselected';
      if ((needsActivation || animate()) && !await stillMine(token,stamp)) return false;
      if (!q.box.isConnected || !el.isConnected || fieldText(el) || el.disabled || el.readOnly ||
          token && token!==sessionToken || !frameVisible() || needsUser()) return 'changed';
      const value=values[i].trim();
      if (el.maxLength>0 && value.length>el.maxLength) return 'unselected';
      if (animate() && el.ownerDocument===document) {
        const budget=Math.floor((until-Date.now()-180)/(fields.length-i));
        if (budget>620 && !await guide(el)) return false;
        if (!await ink(el,value,Math.min(890,budget-(budget>620?520:0)))) return false;
        if (!await stillMine(token,stamp) || currentField(field)!==el || !q.box.isConnected ||
            el.disabled || el.readOnly || fieldText(el)) return false;
      }
      el.focus({preventScroll:true});
      if (fieldText(el) || !el.isConnected) return 'changed';
      if (!writeAnswer(el,value)) return 'unselected';
      accent(el);
    }
    const expected=before.map((v,i)=>v || values[i].trim());
    fields.forEach(trackBlank);
    filledRows.set(q.box,{key:signature(q),values:expected,token,owned:before.map(v=>!v),retried:new Set()});
    return payload.keep?'preserved':'filled';
  }
  const optionSelector='input[type="radio"],input[type="checkbox"],[role="radio"],[role="checkbox"]';
  const listOption='.Zy_ulTop>li,.Zy_ulBottom>li,.mark_letter>li,.mark_answer>ul>li,.answerList>li,.optionList>li,.answer_list>li,.judge>li,.judge-option,.option-item,[data-option]';
  const formulaSelector='img,canvas,math,mjx-container,[data-latex],[data-formula]';
  const typePattern=/单选题|单项选择题|多选题|多项选择题|判断题|是非题|正误题/;
  const markerOnly=/^[A-L]?[.、．:：)）\s]*$/i;
  const rendered=el=>painted(el) || !!(el && getComputedStyle(el).display==='contents' && [...el.children].some(painted));
  function questionTitle(box) {
    const title=box.querySelector(titleSelector);
    if (title && rendered(title) && (text(title) || title.querySelector(formulaSelector))) return title;
    if (title) {
      const alternative=all(box,titleSelector).find(el=>el!==title && rendered(el) && (text(el) || el.querySelector(formulaSelector)));
      if (alternative) return alternative;
    }
    return [...box.children].find(el=>!el.matches(optionSelector) && !el.querySelector(optionSelector+','+listOption) &&
      rendered(el) && /【(?:单选|多选|判断|填空)题】|[（(](?:单选|多选|判断|填空)题[）)]/.test(text(el))) || title;
  }
  function truthName(el,value) {
    const label=el.querySelector('[aria-label],[title],img[alt]');
    for (const token of [value,el.getAttribute('aria-label'),el.title,label?.getAttribute('aria-label'),
      label?.title,label?.alt,el.dataset.value,el.getAttribute('value')]) {
      const word=clean(token).replace(/^[A-B][.、．:：)）\s]+/i,'').replace(/\s/g,'');
      if (/^(?:正确|对|是|√|✓|✔|true|right|对的|1)$/i.test(word)) return '正确';
      if (/^(?:错误|错|否|×|✗|✘|false|wrong|错的|0)$/i.test(word)) return '错误';
    }
    if (el.matches('.icon-dui,.icon-correct,.judge-true') || el.querySelector('.icon-dui,.icon-correct,.judge-true')) return '正确';
    if (el.matches('.icon-cuo,.icon-wrong,.judge-false') || el.querySelector('.icon-cuo,.icon-wrong,.judge-false')) return '错误';
    return '';
  }
  // A control, its visible hit area and the text/formulas may be three different nodes.
  // Walk only inside this question and stop where two different options meet.
  function optionRows(box,inputs,title) {
    const owner=new Map();
    for (const el of inputs) {
      for (let p=el.parentElement;p && p!==box && !p.contains(title);p=p.parentElement)
        owner.set(p,owner.has(p)?null:el);
    }
    return inputs.map(el=>{
      let row=el;
      while (owner.get(row.parentElement)===el) row=row.parentElement;
      return row;
    });
  }
  // A detached group can also use explicit letter keys instead of label[for].
  // Require a bijection, so extra rows or repeated letters cannot shift a choice.
  function detachedRows(box,inputs) {
    if (!inputs.every(el=>el.localName==='input' && /^[A-L]$/i.test(el.value) && !visible(el) && !el.labels?.length)) return;
    const controls=new Map(inputs.map(el=>[el.value.toUpperCase(),el]));
    if (controls.size!==inputs.length) return;
    const rows=all(box,listOption).filter(row=>rendered(row) && !row.querySelector(optionSelector));
    if (rows.length!==inputs.length) return;
    const ordered=[];
    for (const row of rows) {
      const letter=clean(row.dataset.option || text(row.querySelector('.num_option,.option-letter,.letter'))).replace(/[.、．:：)）]$/,'').toUpperCase();
      if (!controls.has(letter)) return;
      ordered.push(controls.get(letter));
      controls.delete(letter);
    }
    return {rows,ordered};
  }
  function choiceParts(el,row,box,custom) {
    if (row.localName==='label' && row===el.parentElement && painted(row)) return {target:row,source:row};
    const native=!custom && el.localName==='input';
    const label=native && [...(el.labels || [])].find(node=>box.contains(node) && painted(node));
    if (label && !row.contains(label)) {
      // Some sites keep all radios in a hidden strip. Link the visible list by
      // the browser's actual label association, never by unrelated row indices.
      const item=label.closest('li,dd,.answer-row,.option,.option-item,[data-option]');
      if (item && box.contains(item) && item.querySelectorAll('label').length===1 && !item.querySelector(optionSelector)) row=item;
    }
    const sameRow=row!==el && rendered(row);
    let source=sameRow?row:label || el;
    // Keep an explicit label for interaction even if its content is only "A".
    let target=label || (painted(el)?el:null);
    if (!target && (sameRow || custom)) {
      target=all(row,'label,[onclick],.num_option,.check_answer,.mark_letter_radio,[role="button"]').find(node=>
        painted(node) && !node.matches('a,button,input[type="submit"]') && (!node.matches('label') || node.control===el));
      if (!target && painted(row)) target=row;
    }
    if (native && !sameRow) {
      const next=el.nextElementSibling;
      if (!label && next && !next.matches(optionSelector+',label,button,a,input') && !next.querySelector(optionSelector) && rendered(next)) {
        source=next;
        if (!target && next.matches('.num_option,.check_answer,[role="button"],[onclick]')) target=next;
      }
      const detail=source.nextElementSibling;
      if (source!==el && detail?.matches('.answer_p,.option-content,.option-text,.answer-text,[data-option-text]') &&
          !detail.querySelector(optionSelector+',label') && markerOnly.test(text(source)) &&
          !source.querySelector(formulaSelector) && rendered(detail)) source=detail;
    }
    return {target,source};
  }
  // A strip of hidden radios and a separate visual list may not share a
  // label[for] or any class names. Only join on a complete set of unique keys.
  const letterCode=el=>clean(el.dataset.option || el.getAttribute('data-letter') || el.textContent)
    .replace(/[.、．:：)）]$/,'').toUpperCase();
  function visualOptions(box,title,inputs) {
    if (!inputs.every(el=>!painted(el) && !el.matches(':disabled,[aria-disabled="true"]'))) return;
    const letters=Array.from({length:inputs.length},(_,i)=>String.fromCharCode(65+i));
    const buttons=all(box,'span,i,b,em,strong,div,label,li,dt,dd,button[type="button"],[role="button"],[data-letter],[data-option]')
      .filter(el=>!title?.contains(el) && !el.contains(title) && !el.closest('a,[aria-disabled="true"],[disabled]') &&
        (el.childElementCount===0 || el.hasAttribute('data-option')) && letters.includes(letterCode(el)) && painted(el));
    if (buttons.length!==letters.length || new Set(buttons.map(letterCode)).size!==letters.length) return;
    const markers=letters.map(l=>buttons.find(el=>letterCode(el)===l));
    const rows=markers.map(node=>{
      let row=node;
      while (row.parentElement && row.parentElement!==box && !row.parentElement.contains(title) &&
        !markers.some(other=>other!==node && row.parentElement.contains(other))) row=row.parentElement;
      return row;
    });
    const byLetter=new Map(inputs.map(el=>[clean(el.dataset.letter || el.dataset.option || el.dataset.value || el.value).toUpperCase(),el]));
    const numeric=[0,1].find(start=>letters.every((_,i)=>byLetter.has(String(i+start))));
    const used=new Set(),parts=[];
    for (let i=0;i<letters.length;i++) {
      const row=rows[i],marker=markers[i];
      const local=inputs.filter(el=>row.contains(el) || [...(el.labels||[])].some(label=>row.contains(label)));
      if (local.length>1) return;
      const el=local[0] || byLetter.get(letters[i]) || (numeric!=null && byLetter.get(String(numeric+i)));
      if (!el || used.has(el)) return;
      used.add(el);
      const adjacent=row.nextElementSibling;
      const split=markerOnly.test(text(row)) && !row.querySelector(formulaSelector) && adjacent &&
        rendered(adjacent) && !adjacent.matches('a,button,input,select,textarea') &&
        !adjacent.querySelector(optionSelector+',button,textarea') && !markers.some(m=>adjacent.contains(m));
      const source=split?adjacent:row;
      if (!rendered(source)) return;
      const target=marker.closest('label,[onclick],[role="button"],button[type="button"]');
      parts.push({el,target:target && row.contains(target) && painted(target)?target:marker,source});
    }
    return parts;
  }
  function readQuestion(box,failures) {
    const fail=(reason,option)=>{failures.set(box,{reason,option});return null;};
    const title=questionTitle(box);
    let inputs=all(box,optionSelector);
    if (!inputs.length) {
      const fields=blankFields(box);
      if (fields.length) {
        const numbers=[...text(box).matchAll(/第\s*(\d+)\s*空/g)].map(m=>Number(m[1]));
        if (numbers.length && Math.max(...numbers)>fields.length) return fail('fields');
        return blankQuestion(box,title,fields) || fail('stem');
      }
      if (/填空题|第\s*\d+\s*空/.test(text(box)) && !box.querySelector(listOption))
        return fail(box.querySelector(editorSelector)?'editor':'fields');
    }
    const pictures=[],roots=[title];
    let stem=questionText(title,pictures);
    if (!stem || !stem.replace(typePattern,'').replace(/[\d\s.、（）()【】]/g,'')) {
      const body=all(box,'.question-content,.questionContent,.stem,.mark_name,.Zy_TItle,.question-stem,.question-title,[data-question],.qtContent')
        .find(node=>node!==title && !title?.contains(node) && !node.contains(title) && rendered(node) &&
          !node.closest(listOption) && !node.querySelector(optionSelector+','+listOption+','+blankSelector));
      if (body) {roots.push(body);stem=clean(stem+' '+questionText(body,pictures));}
    }
    if (!stem) return fail('stem');
    const type=stem.match(typePattern)?.[0] || box.textContent.slice(0,60).match(typePattern)?.[0];
    const judge=type?/判断题|是非题|正误题/.test(type):box.matches('[data-question-type="judge"]') ||
      !!box.querySelector('.judge,.judge-option,.check_answer_pd');
    const custom=!inputs.length;
    if (custom) {
      const items=all(box,listOption).filter(rendered);
      const found=new Set(items);
      inputs=items.filter(el=>!found.has(el.parentElement.closest(listOption)));
      if (!inputs.length && judge) {
        const possible=all(box,'li,.check_answer,.check_answer_pd,button,[role="button"],label').filter(el=>visible(el) && truthName(el,text(el)));
        inputs=possible.filter(el=>!possible.some(other=>other!==el && el.contains(other)));
      }
      if (!inputs.length && /[单多]选题/.test(stem)) inputs=all(box,'li[onclick],li.option,.check_answer').filter(visible);
    } else if (inputs.some(el=>el.matches('input'))) {
      inputs=inputs.filter(el=>el.matches('input') || !el.querySelector('input[type="radio"],input[type="checkbox"]'));
    }
    if (inputs.length<2 || inputs.length>12) return fail('count');
    if (judge && inputs.length!==2) return fail('judge');
    const detached=!custom && !judge && detachedRows(box,inputs);
    if (detached) inputs=detached.ordered;
    const rows=detached?.rows || optionRows(box,inputs,title);
    let parts=inputs.map((el,i)=>({el,...choiceParts(el,rows[i],box,custom)}));
    if (!judge && parts.some(p=>!p.target || p.source===p.el && p.el.matches('input'))) {
      parts=visualOptions(box,title,inputs) || parts;
    }
    const choices=[];
    for (const [i,{el,target,source}] of parts.entries()) {
      if (!target) return fail('target',i+1);
      let name;
      if (judge) name=truthName(source,text(source)) || truthName(el,text(el));
      else {
        const aria=clean(el.getAttribute('aria-label'));
        name=source.matches('input')?'':questionText(source,pictures);
        if (!name || markerOnly.test(name) && aria.length>1) name=aria || (el.nextSibling?.nodeType===3?clean(el.nextSibling.nodeValue):'');
        name=name.replace(/^[A-L](?:[.、．:：)）]\s*|\s+(?=\S))/,'').trim();
      }
      if (!name) return fail('content',i+1);
      if (choices.some(c=>c.label===target)) return fail('shared',i+1);
      choices.push({el,label:target,name,source});
    }
    if (judge && choices[0].name===choices[1].name) return fail('judge');
    const multi=!judge && (type?/多选|多项选择/.test(type):inputs.some(el=>el.type==='checkbox' || el.getAttribute('role')==='checkbox'));
    const visual=suspectText(stem) || choices.some(c=>suspectText(c.name));
    return {box,stem,choices,multi,judge,visual,roots,pictures:pictures.length?pictures:undefined};
  }
  const sheetSubmitPattern=/^(?:提交(?:答案|作业|练习|试卷|全部答案|测验)?|交卷|完成作答|submit)$/i;
  // Only a positively identified choice question with real, distinct controls
  // can use the final, text-independent fallback. Never infer positions from
  // decorative letters, disabled rows or a partially rendered image grid.
  function nativeChoices(box,reason) {
    if (!['stem','content','judge'].includes(reason) || box.querySelector(blankSelector) ||
        box.closest('[role="dialog"],.modal') || !typePattern.test(text(box))) return;
    const inputs=all(box,optionSelector);
    const multi=/多选题|多项选择题/.test(text(box)),judge=/判断题|是非题|正误题/.test(text(box));
    if (inputs.length<2 || inputs.length>12 || judge && inputs.length!==2 ||
        inputs.some(el=>!el.matches(multi?'input[type=checkbox]':'input[type=radio]') ||
          !active(el) || el.closest('[disabled],[inert]') || !el.name || !multi && el.name!==inputs[0].name)) return;
    if (!multi && all(document,'input[type=radio]').some(el=>el.name===inputs[0].name &&
        el.form===inputs[0].form && !box.contains(el))) return;
    const choices=inputs.map((el,i)=>({el,label:el,name:'选项 '+(i+1)}));
    return {box,choices,multi,judge,controlsOnly:true,stem:text(box).slice(0,1500),roots:[box]};
  }
  function rejectedSubmission() {
    const notices=all(document,'[role=alert],[role=status],.submit-result,.layui-layer-msg,.ant-message-error,.error-message')
      .filter(el=>visible(el) && !el.closest(quizSelector) &&
        /^(?:本次|作业|试卷|练习)?(?:提交失败|交卷失败|未提交成功)[，,。！!\s]*(?:请(?:稍后)?(?:重新提交|重新交卷|重试))[。！!]*$/.test(text(el)));
    return notices.length===1?id(notices[0]):undefined;
  }
  const submitSelector=buttonSelector+',.jb_btn,.btnBlue,.bluebtn,span[onclick],div[onclick]';
  // Check raw controls even if a completed parent has already hidden the
  // worksheet from the answering code. A previous attempt can still show a score.
  function hasAttemptControls() {
    return all(document,blankSelector+','+optionSelector).some(el=>!el.readOnly && active(el) &&
      (el.closest(quizSelector+',form,.workArea,.mark_table') || /work|quiz|exercise|testpaper/i.test(location.pathname))) ||
      all(document,listOption).some(el=>active(el) && el.matches('[onclick],[tabindex],[role="button"],[aria-checked]')) ||
      all(document,submitSelector).some(el=>visible(el) && sheetSubmitPattern.test(text(el).replace(/\s/g,'')));
  }
  const dialogs='dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],.layui-layer,.modal,.dialog,.popDiv,#popDiv,.popBox,.ant-modal,.el-message-box,.cx_alert,.confirm-dialog,.alertDialog,.ui-dialog,.artDialog,.popWindow,.popCon,.popWrap,.popAlert,.popbox,.alertBox,.alertWin,.pop_up,.popLayer,.submitConfirm,#confirmSubWin,#submitConfirm,.sweet-alert,.swal2-popup,.layer-anim';
  const confirmControls=buttonSelector+',.jb_btn,.layui-layer-btn0,.btnConfirm,.btnBlue,.bluebtn,.popConfirm,span[onclick],div[onclick],.popBottom>span,.popBottom>div,.popBtn>span,.popBtn>div';
  const enabledButton=el=>active(el) && !el.closest('.disabled,.is-disabled,.btnDisabled,.btn-disabled,[disabled],[aria-disabled="true"],[inert]') &&
    getComputedStyle(el).pointerEvents!=='none';
  // Only react to an explicit grade rejection. A review page with an optional
  // "try again", network error or unrelated confirmation is not permission.
  function failedAttempt() {
    const prompts=[];
    for (const box of all(document,dialogs+',.workResult,.test-result,.submit-result,[role="alert"]')) {
      if (!visible(box)) continue;
      const message=text(box).replace(/\s/g,'');
      if (message.length>450 || !/不合格|未达(?:到|标)|未通过|未及格|不及格|正确率.{0,12}低于/.test(message) ||
          !/答题|作答|正确率|成绩|得分|分数|测验|测试|练习|试卷|重做|及格/.test(message)) continue;
      const barred=/删除|支付|购买|扣费|验证码|人脸|身份验证|未答完|漏答|次数(?:已)?用完|不能再|不可重|(?:剩余|还可|可再)(?:作答|答题|重做)?(?:次数?)?[:：]?0(?!\d)|已达.{0,5}上限/.test(message);
      const choices=all(box,confirmControls).filter(b=>visible(b) &&
        /^(?:重新作答|重新答题|重新测验|重新测试|重做|重新做题|再做一次|再次作答|再答一次|再试一次|返回修改|修改答案)$/.test(text(b).replace(/\s/g,'')));
      const buttons=[...new Set(choices.filter(b=>!choices.some(other=>other!==b && other.contains(b))))];
      if (!buttons.length && /请重新(?:作答|答题|测验|测试)|请重做|返回修改/.test(message)) {
        buttons.push(...all(box,'button,[role="button"],.layui-layer-btn0').filter(b=>visible(b) && /^(确定|确认|知道了)$/.test(text(b))));
      }
      const button=buttons.length===1 && buttons[0];
      prompts.push({box,button:!barred && button && enabledButton(button) && !button.matches('[target="_blank"]')?button:null,barred});
    }
    const leaves=prompts.filter(p=>!prompts.some(other=>other!==p && p.box.contains(other.box)));
    if (leaves.length===1) return leaves[0];
    if (leaves.length) return {box:leaves[0].box,button:null};
  }
  function submitConfirmation() {
    const candidates=[],seen=[];
    let state='';
    for (const el of all(document,confirmControls)) {
      if (!visible(el) || el.closest('a[href]:not([href="#"]):not([href=""]):not([href^="javascript:"])') ||
          el.parentElement?.closest('button,a,[role="button"]') || (el.matches('span,div') && el.querySelector('button,a,input,[role="button"]'))) continue;
      const raw=text(el).replace(/\s+/g,'');
      const label=raw.replace(/[（(]?\d+(?:s|秒)[)）]?$/i,'');
      const explicit=/^(?:确认|确定|继续|立即)(?:提交(?:答案|作业|练习|测验|试卷|全部答案)?|交卷)$/.test(label);
      if (!explicit && !/^(?:确定|确认|好|好的|是|提交|交卷|提交作业|提交答案)$/.test(label)) continue;
      let dialog=el.closest(dialogs);
      // Custom course popups may only have a positioned wrapper and two buttons.
      for (let p=el.parentElement;!dialog && p && p!==document.body && p!==document.documentElement;p=p.parentElement) {
        if (p.matches('form,.TiMu,.mark_item,fieldset')) break;
        if (/^(fixed|absolute)$/.test(getComputedStyle(p).position) && /提交|交卷/.test(text(p))) dialog=p;
      }
      if (!dialog && !explicit) continue;
      const message=text(dialog || el.parentElement).replace(/\s+/g,'')
        .replace(/(?:^|[^\d])0(?:道|个)?题(?:目)?(?:尚)?未(?:作答|答完|完成|答|做)/g,'')
        .replace(/(?:未答题数|未答|未作答|未完成)[:：]?0(?!\d)(?:道|个)?(?:题)?/g,'');
      if (!explicit && !/(?:是否|确认|确定|要|即将|请问|确定要).{0,24}(?:提交|交卷)|(?:提交|交卷)(?:后|吗|么|确认|[？?])|(?:提交作业|提交答案|交卷)[？?]/.test(message)) continue;
      if (dialog && /意见|反馈|评价|举报|评论|申诉|留言|问卷调查|讨论|笔记/.test(message)) continue;
      seen.push(id(el));
      if (/删除|付款|支付|订单|授权|退出|验证码|实名|人脸|安全验证|未[答做填选]|未完成|未作答|没有(?:作答|完成|答)|漏[答做]|未全部|未提交的|(?:尚有|还有)[1-9]\d*道?题/.test(message)) {
        state='warning';continue;
      }
      if (!enabledButton(el) || label!==raw && !/(?:^|\D)0(?:s|秒)[)）]?$/i.test(raw)) {
        state||='disabled';continue;
      }
      candidates.push(el);
    }
    if (candidates.length>1 || candidates.length && state && state!=='warning') state='multiple';
    return {state:state || (candidates.length?'ready':''),seen,button:state?null:candidates[0]};
  }
  // Stable document IDs are checked in the worker. Indices only identify ancestors
  // in this one scan, including a cross-origin parent that owns the modal.
  function framePath() {
    const path=[];
    for (let win=window;win!==win.top;win=win.parent) {
      const parent=win.parent;
      let i=0;
      while (i<parent.length && parent[i]!==win) i++;
      if (i===parent.length || path.length>=32) return null;
      path.unshift(i);
    }
    return path;
  }
  // Keep full signatures inside the frame. Only the compact revision goes to the worker.
  let sheetRevision=0,previousRows=[],manualRevision=0,lastManual='',issuedSheet,previousWork;
  function sheetKey(rows) {
    const keys=rows.map(row=>row && signature(row));
    if (keys.length!==previousRows.length || keys.some((key,i)=>key!==previousRows[i])) {
      previousRows=keys;
      sheetRevision++;
    }
    return doc+':sheet:'+sheetRevision;
  }
  // Diagnostics retain counts only. Do not copy field values, DOM text,
  // arbitrary attributes or HTML into the report.
  function controlLayout(el,controls,fields) {
    if (!controls.length && !fields.length) return;
    const editors=fields.filter(node=>node.tagName==='IFRAME');
    const slots=fields.length?numberedSlots(el):[];
    const visibleLetters=controls.length?all(el,'span,em,i,b,strong,label,button,div,li')
      .filter(n=>!n.childElementCount && /^[A-L]$/.test(letterCode(n)) && painted(n)):[];
    const nodes=controls.concat(fields);
    return {
      slots:slots.length,opened:slots.filter(s=>activatedSlots.has(s.group)).length,
      editors:editors.length,readable:editors.filter(node=>node.contentDocument?.body).length,
      writable:fields.length?writableFields(el).length:0,
      painted:nodes.filter(painted).length,
      aria:nodes.filter(n=>n.closest('[aria-hidden="true"]') && painted(n)).length,
      labels:controls.filter(n=>[...(n.labels||[])].some(painted)).length,
      letters:visibleLetters.length,keys:controls.filter(n=>/^[A-L]$|^\d{1,2}$/i.test(n.dataset.letter || n.dataset.option || n.dataset.value || n.value)).length,
      native:controls.filter(n=>n.tagName==='INPUT').length
    };
  }
  function quizPage(media) {
    const blocks=all(document,quizSelector).filter(el=>visible(el) && !completedTask(el) &&
      (!el.matches('[role="dialog"]') || el.querySelector(optionSelector+','+blankSelector+','+listOption)) &&
      (el.querySelector(titleSelector) || el.matches('.TiMu,.questionLi,.quiz-question,[data-quiz],[data-question-type="fill"],[data-question-type="judge"]') ||
        (el.querySelector(optionSelector+','+listOption) && questionTitle(el)) ||
        (el.querySelector(blankSelector) && /填空题/.test(text(el)))));
    // Some embedded worksheets have numbered fields without a question class.
    for (const field of all(document,blankSelector)) {
      if (field.closest(quizSelector) || !visible(field) || completedTask(field)) continue;
      let el=field.parentElement;
      for (let depth=0;el && depth<7 && !el.matches('form,main,body,html');depth++,el=el.parentElement) {
        const label=text(el);
        if (!/填空题/.test(label) || !/第\s*\d+\s*空/.test(label)) continue;
        if (!blocks.includes(el) && (label.match(/第\s*1\s*空/g)||[]).length===1) blocks.push(el);
        break;
      }
    }
    const leafSet=new Set(blocks);
    for (const el of blocks) for (let p=el.parentElement;p;p=p.parentElement) leafSet.delete(p);
    const leaves=[...leafSet];
    if (leaves.length) {
      // SPA navigation can reuse the question nodes and text. Ignore tracking
      // parameters, but discard old verification when the worksheet ID changes.
      const work=JSON.stringify([...new URLSearchParams(location.search)]
        .filter(([k])=>/^(workid|workanswerid|quizid|paperid|testid)$/i.test(k))
        .map(([k,v])=>[k.toLowerCase(),v]).sort());
      if (previousWork!==undefined && previousWork!==work) {
        previousRows=[];issuedSheet=null;
        filledRows=new WeakMap();deferredRows=new WeakMap();
        for (const box of leaves) {retryable.delete(box);retried.delete(box);recoveredChoices.delete(box);}
      }
      previousWork=work;
    }
    const failures=new Map();
    const rows=leaves.map(el=>{
      try {
        return readQuestion(el,failures) ||
          (recoveredChoices.get(el)===sessionToken && sessionToken?nativeChoices(el,failures.get(el)?.reason):null);
      } catch (error) {
        // A detached editor must not discard every other recognized question.
        if (!(error instanceof DOMException || error instanceof TypeError)) throw error;
        failures.set(el,{reason:'target'});
        return null;
      }
    });
    if (resumeToken) for (const row of rows) {
      if (!row) continue;
      const saved=filledRows.get(row.box);
      if (saved?.token===resumeToken && saved.key===signature(row)) {
        saved.token=sessionToken;
        if (saved.retryToken===resumeToken) saved.retryToken=sessionToken;
      }
      if (retryable.get(row.box)===resumeToken) retryable.set(row.box,sessionToken);
    }
    const receipts=all(document,'[role="status"],.submit-result,.workResult,.result-title,.test-result,.layui-layer-msg,.ant-message-success,[role="alert"]').filter(el=>visible(el) && /^(?:作业|练习|测验|试卷|恭喜[，,]?)?(?:已提交|提交成功|交卷成功|作答完成|本次练习已完成)[！!。]?$/.test(text(el)));
    let receipt=receipts.find(el=>!issuedSheet?.prior.has(el));
    // Graded pages can drop all the old question wrappers or retain static
    // option lists. Require both visible grade and answer text, never full marks alone.
    const body=document.body;
    const gradeText=body?.textContent.includes('本次成绩')?body.innerText:'';
    const resultView=!!gradeText && /本次成绩\s*[:：]?\s*\d+(?:\.\d+)?\s*分/.test(gradeText) &&
      /我的答案\s*[:：]/.test(gradeText) && !hasAttemptControls();
    if (resultView) receipt ||= body;
    const sheet=resultView || leaves.length>1 || rows[0]?.fields || ((leaves.length || receipt) && !(media || videos()).length &&
      (/work|quiz|exercise|testpaper/i.test(location.pathname) || leaves.some(el=>el.closest('form,.mark_table,.workArea')) || !!findButton(document,nextPattern)));
    if (!sheet && !(leaves.length===1 && !rows[0] && /填空题/.test(text(leaves[0]))))
      return {q:rows.find(Boolean),sheet:null,receipt};
    const editedRows=[];
    for (const [index,row] of rows.entries()) {
      const saved=row && filledRows.get(row.box);
      if (!row?.fields || !saved?.values || saved.token!==sessionToken || saved.key!==signature(row)) continue;
      if (row.fields.some((field,i)=>editedFields.has(field.group || field) && fieldText(field)!==saved.values[i])) {
        userEdits.add(row.box);
        saved.edited=true;
        delete saved.failed;
        deferredRows.set(row.box,saved.key);
        retryable.delete(row.box);
        editedRows.push(index);
      }
    }
    const verified=q=>{
      const saved=filledRows.get(q.box);
      if (q.fields) {
        if (saved?.key!==signature(q) || saved.token!==sessionToken) return false;
        if (saved.edited) return false;
        // Some rich editors use unnamed mirrors. Trust them only when another
        // slot on this question has actually propagated one of our answers.
        saved.mirrors ||= q.fields.some((field,i)=>{
          const mirror=saved.owned[i] && pairedTextarea(field);
          return mirror && !mirror.name && plainAnswer(mirror.value)===saved.values[i];
        });
        for (const [index,field] of q.fields.entries()) {
          const reason=blankProblem(field,saved.values[index],saved);
          if (reason) {q.repair={index,reason};return false;}
        }
        if (saved.failed) {deferredRows.delete(q.box);delete saved.failed;}
        return true;
      }
      return saved?.key===signature(q) && saved.token===sessionToken && q.choices.every(({el},i)=>checked(el)===saved.indices.includes(i));
    };
    const deferred=q=>q && deferredRows.has(q.box) && deferredRows.get(q.box)===signature(q);
    const index=rows.findIndex(q=>q && !verified(q) && !deferred(q));
    let q=index>=0 && !resultView?rows[index]:null;
    if (q) q.row=index;
    const candidates=all(document,submitSelector).filter(el=>
      visible(el) && sheetSubmitPattern.test(text(el).replace(/\s/g,'')) && !el.closest(dialogs));
    // Some pages place the only whole-paper submit inside a question.
    // Never treat ambiguous per-question controls as permission to submit.
    const submitControl=candidates.find(el=>!leaves.some(box=>box.contains(el))) ||
      (candidates.length===1 && candidates[0]);
    const submit=enabledButton(submitControl)?submitControl:null;
    const nextQuestion=findButton(document,/^下一题[›>»→]?$/);
    const total=all(document,'[data-question-count],.question-total,.totalNum,.mark_info,.mark_summary,.work-info,.test-info').filter(visible)
      .map(el=>Number(el.getAttribute('data-question-count') || text(el).match(/(?:共\s*|题量\s*[:：]?\s*)(\d+)(?=\s*题|\s|$)/)?.[1])).find(n=>n>0);
    const missing=nextQuestion?0:Math.max(0,(total||0)-rows.length);
    const pendingRows=[],retryRows=[],manualRows=[];
    rows.forEach((row,i)=>{
      if (!deferred(row)) return;
      pendingRows.push(i+1);
      if (filledRows.get(row.box)?.failed) return;
      const selected=row.choices.filter(c=>checked(c.el)).length;
      const values=row.fields?.map(fieldText);
      if (values?values.every((value,k)=>value && !blankProblem(row.fields[k],value,filledRows.get(row.box)||{})):
          selected>0 && (row.multi || selected===1)) manualRows.push(i+1);
      else if (!selected && !values?.some(Boolean) && retryable.get(row.box)===sessionToken) retryRows.push(i+1);
    });
    const pending=pendingRows.length;
    const manual=JSON.stringify(manualRows.map(n=>{
      const row=rows[n-1];
      return [n,row.fields?row.fields.map(fieldText):row.choices.map(c=>checked(c.el))];
    }));
    if (lastManual!==manual) {lastManual=manual;manualRevision++;}
    const failed=pending?rows.findIndex(row=>deferred(row) && filledRows.get(row.box)?.failed):-1;
    const syncIssue=failed<0?undefined:{row:failed+1,...filledRows.get(rows[failed].box).failed};
    // Only revisit our own unchanged draft choices, after the first pass.
    const unreadable=rows.filter(x=>!x).length;
    const issues=unreadable?leaves.flatMap((el,i)=>{
      if (rows[i]) return [];
      const title=questionTitle(el);
      const controls=all(el,optionSelector),fields=all(el,blankSelector);
      return [{row:i+1,type:text(el).match(/判断题|单选题|多选题|填空题|简答题|论述题|计算题/)?.[0] || '未知题型',
        ...failures.get(el),hidden:controls.filter(c=>!painted(c)).length,
        title:!!title,options:controls.length || all(el,listOption).length,
        layout:controlLayout(el,controls,fields),pictures:all(el,'img,canvas').length,fields:fields.length}];
    }).slice(0,8):undefined;
    const complete=!q && !pending && !unreadable && rows.length>0;
    const key=sheetKey(rows);
    if (receipt && !resultView && (q || pending || unreadable || missing ||
        hasAttemptControls() && issuedSheet?.key!==key)) receipt=null;
    // The content script rechecks the DOM before navigation. Keep a brief
    // success toast valid for this unchanged, fully read-back attempt only.
    if (issuedSheet?.key===key) {
      if (!complete || missing) issuedSheet=null;
      else if (receipt) issuedSheet.ack=id(receipt);
    }
    const ack=issuedSheet?.key===key && issuedSheet.ack;
    if (!q && !receipt && !ack && !missing && sessionToken) {
      const retry=rows.findIndex(row=>row && !deferred(row) && filledRows.get(row.box)?.retryToken===sessionToken);
      if (retry>=0) {
        q=rows[retry];q.row=retry;q.recheck=true;
      }
    }
    return {q,rows,submit,nextQuestion,leaves,receipt,receipts,ack,sheet:{count:rows.length,missing,unreadable,issues,pending,syncIssue,
      pendingRows,retryRows,manualRows,manualRevision,resultView,editedRows,
      ready:complete && !q,receipt:!!(receipt || ack),
      hasSubmit:!!submitControl,submit:submit && id(submit),nextQuestion:nextQuestion && id(nextQuestion),
      key}};
  }
  const question=()=>quizPage().q;
  function videos() { return all(document,'video,audio[controls],.ans-attach-ct audio').filter(v=>visible(v) && !completedTask(v)); }
  const speedMenus='.vjs-playback-rate,.vjs-playback-rate-menu,.playback-rate,.playback-speed,.speed-list,.speed-menu,.rate-list,.xt_video_player_speed,'+
    '.xgplayer-playbackrate,.prism-setting-speed,.dplayer-setting-speed,.plyr__menu__container [id$="-speed"],[data-speed-menu],'+
    '.vjs-playback-rate-menu-button,.bpx-player-ctrl-playbackrate-menu,.art-setting-playbackRate,.speedList,.rateList,.speedMenu';
  const speedAttempts=new WeakMap();
  function readRate(el) {
    const values=[el.dataset.rate,el.dataset.speed,el.dataset.playbackRate,el.dataset.playrate,el.dataset.playbackrate,
      el.querySelector('.vjs-menu-item-text,.rate-text,.speed-text')?.textContent,el.getAttribute('aria-label'),el.title,
      text(el),el.textContent,el.dataset.value,el.tagName==='OPTION'?el.value:null];
    for (const raw of values) {
      if (!raw) continue;
      const value=clean(raw).normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]/g,'')
        .replace(/[,，]?(?:已选中|已选择|当前选中|selected|checked|✓|✔)$/i,'');
      if (/^(?:正常(?:速度)?|原速|普通|normal)$/i.test(value)) return 1;
      const match=value.match(/^(?:(?:播放)?(?:倍速|速度|速率)|playbackrate|speed)?[:：]?(\d+(?:\.\d+)?)[x×]?(?:倍速?(?:播放)?|播放速度)?$/i);
      if (match) return Number(match[1]);
    }
    return 0;
  }
  function chooseSpeed(video,limit) {
    if (!limit || video.ended || video.error || video.controlsList?.contains('noplaybackrate')) return;
    const scope=video.parentElement?.closest('.video-js,.xgplayer,.prism-player,.dplayer,.plyr,[data-player],.video-player') ||
      (videos().length===1?document:video.parentElement);
    const menus=all(scope,speedMenus);
    const items=menus.flatMap(menu=>all(menu,'li,button,a,[role^="menuitem"],[role="option"],.vjs-menu-item,.speed-item,.rate-item,'+
      '[data-rate],[data-speed],[data-playback-rate],[data-playbackrate],[data-playrate],[data-value]'));
    for (const select of all(scope,'select')) {
      const label=[select.name,select.id,select.className,select.getAttribute('aria-label')].join(' ');
      if (/speed|playback.?rate|倍速|播放速度/i.test(label) || select.closest(speedMenus)) {
        menus.push(select);
        items.push(...select.options);
      }
    }
    items.push(...all(scope,'[data-playback-rate],[data-playbackrate],[data-playrate],[data-speed][role="menuitem"],button[data-speed],.vjs-playback-rate-menu-item'));
    const usable=[...new Set(items)].filter(el=>!el.closest('[disabled],[aria-disabled="true"],.disabled,.locked,.vjs-disabled,.is-disabled,[data-locked="true"]') &&
      !el.matches('a[href]:not([href="#"]):not([href=""]),[aria-haspopup="menu"],.vjs-menu-button') &&
      !/开通|仅限|解锁|会员专享/.test(text(el)));
    const options=usable.map(el=>({el,rate:readRate(el)})).filter(item=>item.rate>=1 && item.rate<=limit);
    options.sort((a,b)=>b.rate-a.rate);
    const option=options[0];
    // Native controls have no site-specific rate menu to inspect.
    const native=video.controls && !menus.length && !items.length && !video.closest('.video-js,.xgplayer,.prism-player,.dplayer,.plyr');
    const rate=option?.rate || (native?Math.min(2,limit):0);
    if (rate===video.playbackRate) {speedAttempts.delete(video);return rate;}
    if (!rate || (rate<video.playbackRate && video.playbackRate<=limit)) return;
    const key=JSON.stringify([video.currentSrc,limit,rate]);
    const attempt=speedAttempts.get(video);
    const repeat=attempt?.key===key && attempt.el===option?.el;
    if (repeat && Date.now()-attempt.at<(attempt.count>=3?30000:2500)) return rate;
    speedAttempts.set(video,{key,el:option?.el,at:Date.now(),count:repeat?attempt.count+1:1});
    if (native) {video.defaultPlaybackRate=rate;video.playbackRate=rate;}
    else if (option.el.tagName==='OPTION') {
      const select=option.el.closest('select');
      select.selectedIndex=option.el.index;
      select.dispatchEvent(new Event('input',{bubbles:true}));
      select.dispatchEvent(new Event('change',{bubbles:true}));
    } else (option.el.querySelector('.vjs-menu-item-text,.rate-text,.speed-text') || option.el).click();
    // Some players mark a menu item selected but leave the media clock at the old rate.
    // Only sync an explicitly offered and selected rate, never an unavailable menu entry.
    if (repeat && video.playbackRate!==rate && option?.el.matches(
      'option:checked,[aria-checked="true"],[aria-selected="true"],.vjs-selected,.is-selected')) {
      video.playbackRate=rate;
    }
    if (video.playbackRate===rate) speedAttempts.delete(video);
    return rate;
  }
  const mediaKey = v => id(v) + ':' + (v.currentSrc || v.src || '').slice(-320);
  function frameVisible() {
    let win = window;
    while (win.frameElement) {
      if (!visible(win.frameElement)) return false;
      win = win.parent;
    }
    return true;
  }
  // The parent can tell which cross-origin children are displayed. A same-origin
  // editor is inspected as a field by its parent, never as a separate exercise.
  function childFrames() {
    const children=[];
    for (const el of all(document,'iframe,frame')) {
      if (!el.contentWindow || !visible(el) || !el.clientWidth || !el.clientHeight) continue;
      let i=0;
      while (i<window.length && window[i]!==el.contentWindow) i++;
      if (i===window.length) continue;
      const editor=el.matches(editorSelector) && !!el.contentDocument?.body;
      const role=editor?'editor':/work|testpaper|exercise|quiz/i.test(el.src)?'quiz':
        /knowledge|cards|chapter/i.test(el.src) || el.id==='iframe'?'cards':'other';
      const owner=el.closest('.ans-attach-ct,[data-task-state]');
      children.push({i,role,done:completedTask(el),task:owner && id(owner)});
    }
    return children;
  }
  function probe(page) {
    const fields=all(document,blankSelector).filter(painted);
    const children=childFrames();
    return {ready:document.readyState,children,hiddenChildren:document.querySelectorAll('iframe,frame').length-children.length,
      blocks:page.leaves?.length || Number(!!page.q),
      loading:all(document,'[aria-busy="true"],.loading,.loading-mask').some(visible),
      fields:fields.length,editors:fields.filter(el=>el.tagName==='IFRAME').length,
      images:all(document,'img,canvas').filter(img=>visible(img) || img.closest(quizSelector) && painted(img)).length,
      quizHint:!!(page.sheet || page.q || /(?:【|\()\s*(?:填空|判断|单选|多选)题|第\s*1\s*空|题量\s*[:：]\s*\d+/.test(document.body?.innerText || ''))};
  }
  // Only one action is in flight for a frame. Never accumulate old attempts on a long-lived page.
  let submitted;
  const pictureKeys=new WeakMap();
  function pictureKey(el) {
    const src=el.currentSrc || el.src || '';
    const last=pictureKeys.get(el);
    if (last?.src===src) return last.key;
    const key=doc+':image:'+(++serial);
    pictureKeys.set(el,{src,key});
    return key;
  }
  const signature = q => q.signature ??= JSON.stringify([q.stem,q.multi,q.choices.map(c=>c.name),q.fields?.length,q.pictures?.map(pictureKey)]);
  // A compact ordered row identity lets a redrawn form be checked without
  // persisting the text, picture URLs, or user-entered blanks.
  function rowTag(row) {
    const data=JSON.stringify([row.stem,row.multi,row.judge,row.choices.map(c=>c.name),row.fields?.length,
      row.pictures?.map(el=>el.currentSrc || el.src || pictureKey(el))]);
    let tag=2166136261;
    for (let i=0;i<data.length;i++) tag=Math.imul(tag^data.charCodeAt(i),16777619);
    return tag;
  }
  function attemptRow(row) {
    if (!row) return null;
    const tag=rowTag(row);
    if (row.fields) return {tag,size:0};
    const saved=filledRows.get(row.box);
    const selected=row.choices.flatMap((c,i)=>checked(c.el)?[i]:[]);
    const owned=saved?.token===sessionToken && saved.key===signature(row) && saved.indices?.join(',')===selected.join(',');
    const answers=confirmed(row);
    const published=answers.length?row.choices.flatMap((c,i)=>answers.includes(c.name)?[i]:[]):undefined;
    const marks=all(row.box,'.answer-result,.judge-result,[data-answer-result],.mark_result')
      .filter(visible).map(text).filter(v=>/^(?:回答|作答|答案)(?:正确|错误)$/.test(v));
    const correct=published?selected.join(',')===published.join(','):marks.length===1?marks[0].endsWith('正确'):undefined;
    return {tag,size:row.choices.length,multi:row.multi,selected,owned,correct,published,
      weak:owned?saved.weak||0:0,manual:!!saved?.manual};
  }
  const visualKeys=new WeakMap();
  function questionKey(q) {
    let key=signature(q);
    if (q.visual) {
      if (visualKeys.get(q.box)?.signature!==key) visualKeys.set(q.box,{signature:key,id:doc+':visual:'+(++serial)});
      key=visualKeys.get(q.box).id;
    }
    return JSON.stringify([q.row??null,key,!!q.recheck,q.fields?.map(el=>!!fieldText(el))]);
  }
  function confirmed(q) {
    if (q.visual || q.pictures?.length || q.fields) return [];
    const el=all(q.box,'.correct-answer,.right-answer,[data-correct-answer]').find(visible);
    const match=text(el).match(/^(?:正确答案|参考答案)\s*[:：]\s*(.+)$/);
    if (!match) return [];
    let parts=match[1].split(/[、|；;]/).map(clean);
    if (/^[A-L](?:[、,， ]*[A-L])*$/.test(match[1]) && !q.choices.some(c=>/^[A-L]$/.test(c.name))) {
      parts=match[1].match(/[A-L]/g).map(letter=>q.choices[letter.charCodeAt(0)-65]?.name);
      if (parts.some(x=>!x) || new Set(parts).size!==parts.length) return [];
    }
    return parts.length && (q.multi || parts.length===1) && parts.every(p=>q.choices.filter(c=>c.name===p).length===1) ? parts : [];
  }
  function resourceRetry() {
    const boxes=all(document,'.video-js,.xgplayer,.dplayer,.prism-player,[data-player],.video-player,[data-document-viewer],#viewerContainer,.docViewer,.reader-container');
    for (const box of boxes) {
      const button=buttons(box).find(el=>el.matches('button,[role="button"]') &&
        !el.closest('form,[role="dialog"],.disabled,[aria-disabled="true"],.locked') &&
        /^(?:重新加载(?:视频|课件)?|重试播放|点击重试|重试加载|retry|reload video)$/i.test(text(el)));
      if (button) return button;
    }
  }
  function unsavedInput() {
    return all(document,'textarea,input:not([type="hidden"]),[contenteditable="true"]').some(el=>
      el.isContentEditable ? !!text(el) : /^(?:checkbox|radio)$/.test(el.type) ? el.checked!==el.defaultChecked :
        el.type==='file' ? !!el.files.length : el.value!==el.defaultValue && !/^(?:button|submit|range|color)$/.test(el.type));
  }
  function outsideDraft(page) {
    // Exclude worksheet fields (including rich editor mirrors) and player controls.
    return all(document,'textarea,input:not([type]),input[type=text],input[type=file],[contenteditable=true],[contenteditable=""]').some(el=>{
      if (el.disabled || el.readOnly || page.leaves?.some(box=>box.contains(el)) ||
          el.closest('[role=search],.video-js,.vjs-control-bar') || !painted(el)) return false;
      return el.isContentEditable?!!text(el):el.type==='file'?!!el.files.length:!!el.value && el.value!==el.defaultValue;
    });
  }
  function brokenResource() {
    return all(document,'.video-js,.video-player,[data-player],.docViewer,#viewerContainer,[data-document-viewer],.load-error,.error-page')
      .some(box=>visible(box) && /(?:视频|文档|课件|资源|页面|网络|内容)?(?:加载失败|加载异常|无法加载|连接失败|连接超时)|网络异常|failed to load/i.test(text(box).slice(0,160)));
  }
  function snapshot(site,token,checkConfirmation=true,resume) {
    if (token && token!==sessionToken) {
      resumeToken=resume && resume===sessionToken?resume:null;
      interrupt();
      stopped=false;manualUntil=0;manualField=null;lastSignal=0;previousFocus=null;
      sessionToken=token;
      if (!resumeToken) deferredRows=new WeakMap();
    }
    profile=site || {};
    if (!frameVisible()) return null;
    const panes=readers(),media=videos(),timed=timedPage();
    const nav=navigation(panes),page=quizPage(media),q=page.q;
    const prompt=checkConfirmation?submitConfirmation():null;
    const failure=checkConfirmation && failedAttempt();
    if (checkConfirmation && page.sheet && !page.sheet.unreadable && !page.sheet.missing)
      page.sheet.attempt=page.rows.map(attemptRow);
    const {feedback,retry}=quizControls(),resource=resourceRetry();
    return {
      resourceRetry:resource && id(resource),confirm:prompt?.button && id(prompt.button),
      dialogState:prompt?.state || undefined,priorButtons:prompt?.seen.length?prompt.seen:undefined,
      failedAttempt:failure?{id:id(failure.box),button:failure.button && id(failure.button),barred:failure.barred}:undefined,
      receiptId:page.receipt?id(page.receipt):page.ack || undefined,rejection:checkConfirmation && rejectedSubmission(),
      attemptOpen:checkConfirmation && hasAttemptControls(),
      ancestry:framePath(),probe:probe(page),local:nav.local,partFooter:nav.partFooter,
      outline:outline(nav),jobs:taskList(),dirty:unsavedInput(),outsideDraft:outsideDraft(page),broken:brokenResource(),
      folds:nav.strict?collapsedGroups().map(({target,index,pending})=>({target,index,pending})):[],
      timed:timed && {key:timed.key,index:timed.index,count:timed.count,delay:timed.delay},
      part:nav.part?{index:nav.part.index,count:nav.part.count,label:nav.part.label,
        target:nav.part.button && id(nav.part.button)}:null,
      href:window===window.top?location.href:undefined,catalog:nav.catalog,
      needsUser:needsUser(),skipTarget:nav.skip && id(nav.skip),altTarget:nav.alternate && id(nav.alternate),
      directory:nav.directory && id(nav.directory),
      doc, origin:location.origin,path:location.pathname + location.search, chapter:nav.chapter, next:!!nav.next, explicit:nav.explicit,last:nav.last,strict:nav.strict,mooc:!!profile.next,
      progress:progress(nav),sheet:page.sheet, readers:panes.map(el=>({key:id(el),position:Math.round(el.scrollTop),
        height:el.scrollHeight-el.clientHeight,bottom:el.scrollTop+el.clientHeight>=el.scrollHeight-2})),
      foreground:!document.hidden,editing:handsOn(),offline:!navigator.onLine,privateForm:!!document.querySelector('input[type="password"],[autocomplete="one-time-code"],[autocomplete^="cc-"]'),
      feedback:feedback && id(feedback), retry:retry && id(retry), login:all(document,'input[type="password"]').some(visible),
      videos:media.map(v=>({key:mediaKey(v),ended:v.ended,paused:v.paused,time:v.currentTime,rate:v.playbackRate,
        duration:Number.isFinite(v.duration)?Math.floor(v.duration):null,ready:v.readyState,error:!!v.error,errorCode:v.error?.code})),
      q:q && {key:questionKey(q),tag:rowTag(q),entered:!!q.fields?.some(el=>fieldText(el)),controlsOnly:!!q.controlsOnly,
        userEdited:userEdits.has(q.box),
        visual:q.visual,stem:q.visual?'题干见配图上方':q.stem.slice(0,1800),
        options:q.choices.map((c,i)=>optionText(q,c,i)),multi:q.multi,
        sequences:q.visual?permutationEvidence(q.stem):undefined,
        blanks:q.fields?.length,judge:q.judge || undefined,hasPictures:q.visual || !!q.pictures?.length,complete:!!q.fields?.every(el=>fieldText(el)),
        row:q.row,repair:q.repair,recheck:!!q.recheck,retrying:retried.get(q.box)===sessionToken,
        chosen:q.choices.flatMap((c,i)=>checked(c.el)?[i]:[]),truncated:q.stem.length>1800 || q.choices.some(c=>c.name.length>500),
        confirmed:q.visual?[]:confirmed(q),skip:!!findButton(q.box,/^(?:跳过(?:此题|本题)?|稍后作答)$/)},
    };
  }
  function quizControls() {
    let feedback=all(document,'#videoquiz-continue').find(active),retry;
    for (const el of all(document,':is('+quizSelector+') :is('+buttonSelector+')')) {
      if (!active(el)) continue;
      const label=text(el);
      if (!feedback && /^(继续播放|继续学习|继续观看|返回视频)$/.test(label)) feedback=el;
      if (!retry && /^(重新作答|重新答题|重试提交|重试)$/.test(label) &&
          /回答错误|答错|提交失败|答案错误/.test(text(el.closest(quizSelector)))) retry=el;
    }
    return {feedback,retry};
  }
  function materials() {
    const blocks = all(document,'.transcript,.subtitle-list,.course-notes,[data-course-notes],.ans-cc,.lecture-notes');
    const parts = blocks.filter(visible).map(el=>text(el).slice(0,5000));
    for (const v of videos()) for (const track of Array.from(v.textTracks || [])) {
      const cues = Array.from(track.cues || []).filter(c=>c.startTime <= v.currentTime && c.startTime > v.currentTime-180);
      parts.push(cues.map(c=>c.text).join(' '));
    }
    return parts.join('\n').slice(-6500);
  }
  function scrollCourseEnd(nav) {
    const moves=[];
    // The study column can have its own vertical scrollbar alongside the catalog.
    const anchor=nav.part?.group || all(document,'#iframe,iframe[src*="cards"],.ans-attach-ct').find(visible);
    for (let el=anchor?.parentElement;el && el!==document.body;el=el.parentElement) {
      if (el.clientHeight>=160 && el.scrollHeight>el.clientHeight+2 &&
          /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) {
        moves.push([el,el.scrollHeight]);
        break;
      }
    }
    if (window===window.top || anchor) {
      const root=document.scrollingElement;
      if (root && !moves.some(([el])=>el===root)) moves.push([root,root.scrollHeight]);
    }
    return glide(moves);
  }
  // Minimum-jerk travel: zero velocity and acceleration at both ends.
  const ease=t=>t*t*t*(10+t*(-15+6*t));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let enabled=true,epoch=0,manualUntil=0,manualField=null,lastSignal=0,stopped=false;
  const cancelers=new Set();
  const animate=()=>enabled && !document.hidden && !reduced.matches;
  const editing=()=>!!(manualField?.isConnected && document.activeElement===manualField && document.hasFocus());
  const handsOn=()=>Date.now()<manualUntil || editing();
  function interrupt(manual=false) {
    epoch++;
    if (manual) manualUntil=Date.now()+6000;
    for (const cancel of [...cancelers]) cancel();
  }
  function takeOver(e) {
    if (!sessionToken || stopped || !e.isTrusted || document.hidden) return;
    if (e.type==='beforeinput' || e.type==='compositionstart' ||
        e.type==='pointerdown' && e.target.closest?.('label,input,textarea,[role=radio],[role=checkbox]')) {
      const row=e.target.closest?.(quizSelector);
      if (row) userEdits.add(row);
    }
    if (e.type==='keydown' && (e.ctrlKey || e.metaKey || e.altKey || ['Control','Meta','Alt','Shift'].includes(e.key))) return;
    const field=e.target.closest?.('textarea,input:not([type=radio],[type=checkbox],[type=button],[type=submit]),[contenteditable=true],[contenteditable=""]');
    if (field) manualField=field;
    if (e.type==='keydown' && e.key==='Tab') setTimeout(()=>{
      const focused=document.activeElement;
      if (focused?.matches('input,textarea,[contenteditable=true]')) manualField=focused;
    },0);
    interrupt(true);
    if (Date.now()-lastSignal<150) return;
    lastSignal=Date.now();
    void chrome.runtime.sendMessage({type:'handoff',token:sessionToken}).catch(()=>{});
  }
  for (const event of ['pointerdown','wheel','keydown','beforeinput','compositionstart'])
    addEventListener(event,takeOver,{capture:true,passive:true});
  chrome.runtime.onMessage.addListener(m=>{
    if (m.type==='cancelMotion' && m.token===sessionToken) {
      if (!m.manual) stopped=true;
      interrupt(m.manual);
    }
  });
  // requestAnimationFrame can stop in hidden tabs. Settle the wait on visibility
  // change or deadline. On user intervention leave the scroll at its current position.
  function travel(ms,frame,linear=false) {
    if (!animate() || !ms) {frame(1);return Promise.resolve(true);}
    return new Promise(resolve=>{
      const start=performance.now();
      let raf,timer,done=false;
      function finish(ok) {
        if (done) return;
        done=true;
        clearTimeout(timer);
        cancelAnimationFrame(raf);
        cancelers.delete(cancel);
        document.removeEventListener('visibilitychange',settle);
        if (ok) frame(1);
        resolve(ok);
      }
      const cancel=()=>finish(false),settle=()=>finish(!handsOn() && !stopped);
      const tick=now=>{
        const t=Math.max(0,(now-start)/ms);
        if (t>=1 || !animate()) return settle();
        frame(linear?t:ease(t));
        raf=requestAnimationFrame(tick);
      };
      cancelers.add(cancel);
      document.addEventListener('visibilitychange',settle);
      timer=setTimeout(settle,ms+140);
      raf=requestAnimationFrame(tick);
    });
  }
  function glide(moves,reading=false) {
    const paths=moves.map(([el,delta])=>({el,from:el.scrollTop,
      delta:Math.min(el.scrollHeight-el.clientHeight,Math.max(0,el.scrollTop+delta))-el.scrollTop}))
      .filter(p=>Math.abs(p.delta)>=1);
    if (!paths.length) return Promise.resolve(true);
    const dist=Math.max(...paths.map(p=>Math.abs(p.delta)));
    const duration=reading?Math.min(1200,320+Math.sqrt(dist)*27):Math.min(590,130+Math.sqrt(dist)*13);
    return travel(duration,t=>{
      for (const {el,from,delta} of paths) if (el.isConnected)
        el.scrollTo({top:from+delta*t,behavior:'instant'});
    });
  }
  function bring(el,block='nearest') {
    if (!el?.isConnected) return Promise.resolve(false);
    if (!animate()) {el.scrollIntoView({block,behavior:'instant'});return Promise.resolve(true);}
    const moves=[];
    const rect=el.getBoundingClientRect();
    let top=rect.top,bottom=rect.bottom;
    for (let box=el.parentElement;box;box=box.parentElement) {
      const root=box===document.scrollingElement;
      if (!root && !/auto|scroll|overlay/.test(getComputedStyle(box).overflowY)) continue;
      const height=root?innerHeight:box.clientHeight;
      if (!height || box.scrollHeight<=height+1) continue;
      const edge=root?0:box.getBoundingClientRect().top+box.clientTop;
      const gap=Math.min(28,height*.1);
      const start=top-edge,end=bottom-edge;
      if (start>=gap && end<=height-gap) continue;
      let delta=start<gap?start-gap:end-height+gap;
      if (rect.height>height-2*gap) delta=start-gap;
      else if (block==='center') delta=(start+end-height)/2;
      delta=Math.min(box.scrollHeight-height-box.scrollTop,Math.max(-box.scrollTop,delta));
      moves.push([box,delta]);
      top-=delta;bottom-=delta;
    }
    return glide(moves);
  }
  // A transient focus guide, not a cursor. All timings below affect presentation only.
  let previousFocus;
  function layer() {
    const node=document.createElement('div');
    node.setAttribute('aria-hidden','true');
    node.style.cssText='all:initial;position:fixed;pointer-events:none;z-index:2147483646;overflow:hidden;box-sizing:border-box;contain:strict';
    document.documentElement.append(node);
    return node;
  }
  async function guide(el,choices=0,precise=false) {
    if (!animate() || !el?.isConnected) return true;
    const rect=el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom<0 || rect.top>innerHeight) return true;
    const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
    const prev=previousFocus?.el?.isConnected && performance.now()-previousFocus.at<5500?
      previousFocus.el.getBoundingClientRect():null;
    const sx=prev?prev.left+prev.width/2:x,sy=prev?prev.top+prev.height/2:y;
    const distance=Math.hypot(sx-x,sy-y);
    const width=Math.max(16,Math.min(rect.height,rect.width));
    const aim=Math.min(440,105+59*Math.log2(1+distance/width));
    const decide=choices?Math.min(310,88*Math.log2(choices+1)):0;
    const close=precise?145:55;
    const fromX=x+Math.max(-180,Math.min(180,sx-x));
    const fromY=y+Math.max(-190,Math.min(190,sy-y));
    if (decide && !await travel(decide,()=>{})) return false;
    const cue=layer();
    Object.assign(cue.style,{border:'2px solid #269575',borderRadius:'9px',boxShadow:'0 0 0 3px #30a87a19',background:'#31af8410'});
    try {
      const arrived=await travel(aim,t=>{
        const w=14+(rect.width-8)*t,h=14+(rect.height-8)*t;
        Object.assign(cue.style,{left:(fromX+(x-fromX)*t-w/2)+'px',top:(fromY+(y-fromY)*t-h/2)+'px',
          width:w+'px',height:h+'px',opacity:String(.26+.60*t)});
      });
      if (!arrived || !el.isConnected) return false;
      previousFocus={el,at:performance.now()};
      return await travel(close,t=>cue.style.opacity=String(.86-.65*t));
    } finally {cue.remove();}
  }
  // Preview grapheme clusters in a closed shadow root, never intermediate form
  // values. A cancelled preview is removed before any input event is sent.
  async function ink(el,value,budget) {
    if (!animate() || el.ownerDocument!==document || budget<80 ||
        !el.matches('input[type=text],input:not([type]),textarea') || el.value) return true;
    const rect=el.getBoundingClientRect(),css=getComputedStyle(el);
    if (!rect.width || !rect.height || rect.bottom<0 || rect.top>innerHeight || css.direction!=='ltr') return true;
    const glyphs=Intl.Segmenter?Array.from(new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(value),p=>p.segment):Array.from(value);
    const stops=[];
    let sum=0;
    for (const [i,c] of glyphs.entries()) {
      sum+=i===0?94:/[，。 、,;:]/.test(glyphs[i-1])?140:/[+−=\/()]/.test(c)?98:/[0-9a-z]/i.test(c)?48:76;
      stops.push(sum);
    }
    const node=layer(),content=document.createElement('div');
    node.attachShadow({mode:'closed'}).append(content);
    Object.assign(node.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',
      borderRadius:css.borderRadius,border:'1px solid #2d9879',background:css.backgroundColor==='rgba(0, 0, 0, 0)'?'#fff':css.backgroundColor});
    Object.assign(content.style,{font:css.font,color:css.color,display:'flex',height:'100%',alignItems:'center',
      whiteSpace:'pre',paddingLeft:css.paddingLeft,letterSpacing:css.letterSpacing});
    const textNode=document.createTextNode(''),caret=document.createElement('span');
    caret.style.cssText='display:inline-block;width:2px;height:1.08em;background:#198564;margin-left:1px;flex-shrink:0';
    content.append(textNode,caret);
    try {
      let n=0;
      return await travel(Math.min(budget,sum+110),t=>{
        while(n<stops.length && stops[n]<=t*(sum+110)) textNode.appendData(glyphs[n++]);
        node.scrollLeft=node.scrollWidth;
      },true);
    } finally {node.remove();}
  }
  function accent(el,delay=0,ink=false) {
    if (!animate() || !el?.animate || !el.isConnected) return;
    const first={outline:'2px solid rgba(17,131,94,.64)',outlineOffset:'2px'};
    if (ink) first.color='transparent';
    const effect=el.animate([first,{outline:'2px solid rgba(17,131,94,.32)',outlineOffset:'4px',offset:.35},
      {outline:'2px solid rgba(17,131,94,0)',outlineOffset:'6px'}],
      {duration:540,delay,easing:'cubic-bezier(.22,.68,.3,1)'});
    const cancel=()=>effect.cancel();
    cancelers.add(cancel);
    effect.onfinish=effect.oncancel=()=>cancelers.delete(cancel);
  }
  async function stillMine(token,stamp) {
    if (stamp!==epoch || stopped || handsOn() || needsUser() || !frameVisible()) return false;
    return !token || token===sessionToken &&
      await chrome.runtime.sendMessage({type:'checkSession',token}).catch(()=>false)===true && stamp===epoch;
  }
  async function act(action,payload,token) {
    if (token && sessionToken && token!==sessionToken || stopped) return false;
    const interrupted=action==='confirmSheet'?'changed':false;
    if (handsOn()) return interrupted;
    enabled=payload?.motion!==false;
    const stamp=epoch;
    if (action==='expandCatalog') {
      if (!await stillMine(token,stamp) || !navigator.onLine || handsOn()) return false;
      const group=collapsedGroups().find(g=>g.target===payload.target && g.index===payload.index);
      const {q,sheet}=quizPage();
      if (!group || group.pending || q || sheet && !sheet.receipt) return false;
      group.el.click();
      return true;
    }
    if (action==='reloadResource') {
      if (payload.doc!==doc || !await stillMine(token,stamp) || !navigator.onLine || handsOn() ||
          document.readyState!=='complete' || unsavedInput() || needsUser() ||
          document.querySelector('input[type=password],input[autocomplete=one-time-code]')) return false;
      const nav=navigation(),page=quizPage(),info=probe(page);
      if (nav.catalog!==payload.catalog || nav.part?.index!==payload.part || page.q || page.sheet ||
          info.fields || info.blocks || info.quizHint || info.hiddenChildren ||
          info.children.some(c=>c.role==='quiz' || c.role==='editor') ||
          info.children.map(c=>c.i).join(',')!==payload.children) return false;
      location.reload();
      return true;
    }
    let target;
    if (action==='revisit') {
      const nav=navigation();
      const entry=nav.entries?.find((row,i)=>rowKey(row,i)===payload.key);
      target=entry?.querySelector('.posCatalog_name,a[href],button') || entry;
    } else if (action==='returnPart') {
      target=navigation().part?.items?.[payload.part-1];
    } else if (action==='answer' && !payload.keep) {
      const q=question();
      if (!q || questionKey(q)!==payload.key) return false;
      target=q.box;
    } else if (action==='turnPage') {
      const page=timedPage();
      target=page?.button || page?.select;
    } else if (action==='part') target=navigation().part?.button;
    else if (action==='next' || action==='reveal' || action==='defer') {
      const nav=navigation();
      target=payload.directory || (nav.directory && payload.target===id(nav.directory))?nav.directory:nav.next;
    } else if (action==='sheet' || action==='revealSheet') {
      const page=quizPage();
      target=payload.submit?page.submit:page.nextQuestion;
    } else if (action==='confirmSheet') target=submitConfirmation().button;
    if (target && animate()) {
      if (!await bring(target,action==='answer'?'center':'nearest')) return interrupted;
      if (!target.isConnected) return interrupted;
      if (action==='answer') {
        const q=question();
        if (!q || questionKey(q)!==payload.key) return false;
        const chosen=q.choices?.[payload.indices?.[0]];
        if (chosen) {
          const option=chosen.label || chosen.el.closest('label') || chosen.el;
          if (!await bring(option) || !await guide(option,q.choices.length,q.multi)) return false;
        }
      } else if (['reveal','revealSheet'].includes(action)) accent(target);
      else if (!await guide(target,0,['sheet','confirmSheet'].includes(action))) return interrupted;
      if (!target.isConnected || !await stillMine(token,stamp)) return interrupted;
    }
    return navigator.onLine || action==='notes'?perform(action,payload,token):interrupted;
  }
  async function perform(action, payload, token) {
    if (token && sessionToken && token!==sessionToken) return false;
    if (!frameVisible()) return false;
    if (action === 'notes') return materials();
    if (needsUser()) return false;
    if (action==='gradeRows') {
      const {rows,sheet}=quizPage();
      if (!rows || sheet.key!==payload.key) return [];
      return rows.flatMap((row,i)=>{
        if (!row) return [];
        const saved=filledRows.get(row.box);
        if (saved?.token!==token || saved.key!==signature(row)) return [];
        const published=confirmed(row);
        const verdict=all(row.box,'.answer-result,.judge-result,[data-answer-result],.mark_result')
          .filter(visible).map(text).filter(v=>/^(?:回答|作答|答案)(?:正确|错误)$/.test(v));
        const entry={row:i+1};
        if (published.length && saved.indices) {
          entry.correct=published.length===saved.indices.length && saved.indices.every(j=>published.includes(row.choices[j].name));
          entry.known={题目:row.stem,答案:published,options:JSON.stringify(row.choices.map(c=>c.name).sort())};
        }
        if (verdict.length===1) {
          const correct=verdict[0].endsWith('正确');
          if (entry.correct!=null && correct!==entry.correct) return [];
          entry.correct=correct;
        }
        return entry.correct==null?[]:[entry];
      });
    }
    const navigationPage=['next','part','defer','reveal','revisit','returnPart'].includes(action)?quizPage():null;
    if (navigationPage) {
      if (outsideDraft(navigationPage)) return false;
      const {sheet}=navigationPage;
      if (sheet && !sheet.receipt && (sheet.pending || sheet.unreadable || sheet.missing ||
          !sheet.ready || sheet.hasSubmit || sheet.nextQuestion)) return false;
    }
    if (action==='revisit' || action==='returnPart') {
      const nav=navigation();
      if (!navigator.onLine || needsUser() || navigationPage.q && !navigationPage.sheet?.receipt ||
          nav.catalog!==payload.from || (nav.part?.index||0)!==payload.index) return false;
      let button;
      if (action==='returnPart') {
        if (nav.part?.count!==payload.count || !Number.isInteger(payload.part) ||
            payload.part<1 || payload.part>payload.count || payload.part===payload.index ||
            payload.part>payload.index && payload.resume!==true) return false;
        const item=nav.part.items[payload.part-1];
        button=item?.querySelector('button,a,[role="tab"]') || item;
      } else {
        const rows=outline(nav);
        const i=rows?.findIndex(r=>r.key===payload.key);
        if (!(i>=0) || rows[i].locked || rows[i].target!==payload.target ||
            rows[i].done && !payload.conflict || nav.catalog===payload.key) return false;
        const entry=nav.entries[i];
        button=entry.querySelector('.posCatalog_name,a[href],button') || entry;
        if (id(button)!==payload.target) return false;
      }
      if (!canNavigate(button)) return false;
      button.scrollIntoView({block:'nearest'});
      button.click();
      return true;
    }
    if (action==='reviewRows') {
      const {rows,q,sheet}=quizPage();
      if (!sheet || sheet.receipt || sheet.key!==payload.key || q || !sheet.pending) return false;
      if (payload.manual && sheet.manualRevision!==payload.revision) return false;
      const targets=payload.manual?sheet.manualRows:payload.automatic?
        sheet.retryRows.filter(n=>payload.rows.includes(n)):sheet.retryRows;
      if (!targets.length || JSON.stringify(targets)!==JSON.stringify(payload.rows)) return false;
      for (const n of targets) {
        const row=rows[n-1];
        if (payload.manual) {
          const value=row.fields?{values:row.fields.map(fieldText),owned:row.fields.map(()=>false),retried:new Set()}:
            {indices:row.choices.flatMap((c,i)=>checked(c.el)?[i]:[])};
          filledRows.set(row.box,{key:signature(row),token,manual:true,...value});
        }
        deferredRows.delete(row.box);
        retryable.delete(row.box);
        if (!payload.manual) retried.set(row.box,sessionToken);
      }
      return true;
    }
    if (action==='retrySync') {
      const page=quizPage();
      if (page.sheet?.key!==payload.key || page.sheet.receipt || page.q || !page.sheet.syncIssue) return false;
      const row=page.rows[page.sheet.syncIssue.row-1],saved=row && filledRows.get(row.box);
      const index=page.sheet.syncIssue.slot-1;
      if (!saved || saved.token!==token || saved.key!==signature(row) || !saved.owned[index] ||
          saved.reopened || !['empty','sync','editor'].includes(saved.failed?.problem)) return false;
      const current=fieldText(row.fields[index]);
      if (current && current!==saved.values[index]) return false;
      saved.reopened=true;saved.retried.delete(index);
      deferredRows.delete(row.box);
      return true;
    }
    if (action==='saveDraft') {
      const {sheet,leaves,submit}=quizPage();
      if (sheet?.key!==payload.key || !(sheet.pending || sheet.unreadable || sheet.missing) || sheet.receipt || !submit) return false;
      const form=submit.closest('form,.workArea,.mark_table');
      if (!form || !leaves.every(box=>form.contains(box))) return false;
      const buttons=all(form,'button[type="button"],input[type="button"],a[role="button"]:not([href])').filter(el=>
        enabledButton(el) && visible(el) && !el.closest(dialogs) && !leaves.some(box=>box.contains(el)) &&
        /^(暂存答案|保存草稿|暂时保存)$/.test(text(el).replace(/\s/g,'')));
      if (buttons.length!==1) return false;
      buttons[0].click();
      return true;
    }
    if (action==='sameQuestion') {
      const q=question();
      return !!q && questionKey(q)===payload.key && !q.choices.some(c=>checked(c.el));
    }
    if (action==='formulaImage') {
      const q=question();
      if (!q || questionKey(q)!==payload.key) return null;
      if (!await bring(q.box,'center')) return null;
      const data=await formulaImage(q,payload.layout);
      const current=data && question();
      return current && questionKey(current)===payload.key?data:null;
    }
    if (action==='retryResource') {
      const button=resourceRetry();
      if (!navigator.onLine || question() || !button || id(button)!==payload.key) return false;
      button.click();
      return true;
    }
    if (action==='speed') {
      const v=videos().find(el=>mediaKey(el)===payload.key);
      if (!v) return false;
      const target=chooseSpeed(v,payload.limit);
      return {actual:v.playbackRate,target:target||null};
    }
    if (action==='part') {
      const nav=navigation(),part=nav.part;
      if (!part?.button || id(part.button)!==payload.target || part.index!==payload.index ||
          part.count!==payload.count || nav.catalog!==payload.catalog || !navigator.onLine) return false;
      if (!payload.defer) {
        const state=progress(nav);
        if (state.done!==state.total || navigationPage.q && !navigationPage.sheet?.receipt ||
            (!payload.completed && videos().some(v=>!v.ended))) return false;
      }
      part.button.click();
      return true;
    }
    if (action==='defer') {
      const panes=readers();
      const nav=navigation(panes);
      const target=[nav.skip,nav.alternate].find(el=>el && id(el)===payload.target);
      if (!navigator.onLine || !target || nav.chapter!==payload.chapter || nav.catalog!==payload.catalog ||
        location.pathname+location.search!==payload.path || payload.footer &&
        (panes.some(el=>el.scrollTop+el.clientHeight<el.scrollHeight-2) ||
         videos().some(v=>!v.ended) || navigationPage.q && !navigationPage.sheet?.receipt)) return false;
      target.scrollIntoView({block:'nearest',behavior:'instant'});
      target.click();
      return true;
    }
    if (action==='locate') {
      const marker=all(document,'.ans-job-icon,[data-task-state]').find(el=>visible(el) && pointState(el)!=='done');
      const box=marker?.closest('.ans-attach-ct,[data-task-state]') || marker;
      if (!box) return false;
      return bring(box);
    }
    if (action==='revealQuestion') {
      const page=quizPage(),el=page.leaves?.[payload.row-1];
      const issue=page.sheet?.issues?.find(item=>item.row===payload.row);
      if (!el || page.sheet.key!==payload.key || !issue) return false;
      if (!await bring(el,'center')) return false;
      if (payload.recover && el.isConnected && !handsOn() && !needsUser() && token===sessionToken) {
        const retry=buttons(el).filter(b=>enabledButton(b) && !b.closest('a[href],[role="dialog"]') &&
          !b.matches('button:not([type]),[type=submit]') && /^(重新加载题目|重试加载|重新加载编辑器|重新加载选项)$/.test(text(b)));
        if (retry.length===1) {retry[0].click();return true;}
        if (payload.allowGuess && nativeChoices(el,issue.reason)) {
          recoveredChoices.set(el,sessionToken);
          return true;
        }
      }
      if (issue.type==='填空题' && ['fields','editor'].includes(issue.reason)) {
        const until=Date.now()+2600;
        for (const slot of numberedSlots(el)) {
          if (!el.isConnected || token!==sessionToken || Date.now()>=until || needsUser()) break;
          if (!activatedSlots.has(slot.group) || payload.recover && !currentField(slot)) await openSlot(slot,until);
        }
      }
      return true;
    }
    if (action==='moreQuestions') {
      const page=quizPage();
      if (!page.sheet || (!page.sheet.ready && !page.sheet.pending) || !page.sheet.missing || page.sheet.receipt) return false;
      const last=all(document,quizSelector).filter(visible).at(-1);
      if (!last) return false;
      if (last.getBoundingClientRect().top>innerHeight && !await bring(last)) return false;
      let pane=last.parentElement;
      while (pane && !(pane.scrollHeight>pane.clientHeight && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane=pane.parentElement;
      pane=pane || document.scrollingElement;
      return pane?glide([[pane,pane.clientHeight]],true):false;
    }
    if (action==='footer') {
      const lastTask=all(document,'.ans-attach-ct,.ans-job-icon,[data-task-state],.TiMu,.questionLi,fieldset').filter(visible).at(-1);
      const nav=navigation();
      if (lastTask && !await bring(lastTask)) return false;
      if (!await scrollCourseEnd(nav)) return false;
      if (nav.explicit) return bring(nav.next);
      return true;
    }
    if (action==='turnPage') {
      const current=timedPage();
      if (!current || current.key!==payload.key || current.index!==payload.index ||
          current.count!==payload.count || !navigator.onLine || question()) return false;
      const {select,index,button}=current;
      if (button && canNavigate(button)) button.click();
      else if (active(select) && select.options[index+1] && !select.options[index+1].disabled) {
        select.selectedIndex=index+1;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      } else return false;
      return true;
    }
    if (action === 'read') {
      const el=readers().find(el=>id(el)===payload.key);
      if (!el) return false;
      const distance=Math.max(1,Math.round(el.clientHeight*1.8/(payload.seconds||8)));
      return glide([[el,distance]],true);
    }
    if (action==='confirmSheet') {
      const confirm=submitConfirmation().button;
      if (!confirm || id(confirm)!==payload.key || quizPage().receipt) return 'changed';
      confirm.click();
      return true;
    }
    if (action==='retakeSheet') {
      const failure=failedAttempt();
      if (!failure?.button || id(failure.button)!==payload.button || id(failure.box)!==payload.id ||
          !navigator.onLine || handsOn() || needsUser()) return false;
      failure.button.click();
      return true;
    }
    if (action === 'sheet' || action==='revealSheet') {
      const page=quizPage(), target=payload.submit?page.submit:page.nextQuestion;
      if (payload.rejection && rejectedSubmission()!==payload.rejection) return false;
      if (!page.sheet?.ready || page.sheet.key!==payload.sheet || page.sheet.receipt || !target || id(target)!==payload.key ||
          action==='sheet' && page.sheet.missing) return false;
      if (!animate()) target.scrollIntoView({block:'center',behavior:'instant'});
      if (action==='sheet') {
        if (payload.submit) issuedSheet={key:page.sheet.key,prior:new WeakSet(page.receipts)};
        target.click();
      }
      return true;
    }
    if (action === 'next' || action==='reveal') {
      const panes=readers();
      const nav = navigation(panes);
      const state=progress(nav);
      if (nav.catalog!==payload.catalog || (nav.part?.index||0)!==(payload.index||0)) return false;
      const clear=(!state.remaining || payload.local && !payload.directory) && state.total===state.done;
      if (payload.completed && nav.chapter===payload.chapter && doc===payload.doc && clear &&
          (!payload.catalogDone || state.catalogDone)) {
        const button=payload.directory?nav.directory:nav.next;
        if (!button || (payload.directory && payload.directory!==id(button))) return false;
        button.scrollIntoView({block:'nearest'});
        if (action==='next') button.click();
        return true;
      }
      if (panes.some(el=>el.scrollTop+el.clientHeight<el.scrollHeight-2)) return false;
      if (navigationPage.q && !navigationPage.sheet?.receipt) return false;
      if (nav.next && nav.chapter===payload.chapter && doc===payload.doc && clear) {
        if (!animate()) nav.next.scrollIntoView({block:'center',behavior:'instant'});
        if (action==='next') nav.next.click();
        return true;
      }
    }
    if (action === 'feedback') {
      const btn=quizControls().feedback;
      if (btn && id(btn) === payload.key) { btn.click(); return true; }
    }
    if (action === 'retry') {
      const btn=quizControls().retry;
      if (btn && id(btn)===payload.key) {btn.click();return true;}
    }
    if (action === 'play') {
      const v = videos().find(el=>mediaKey(el)===payload.key);
      if (!v || v.ended || question()) return false;
      try {
        if (payload.recover && v.error) v.load();
        if (payload.mute) v.muted = true;
        await Promise.race([v.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('等待缓冲')),2500))]);
        return 'playing';
      } catch(err) { return err.name === 'NotAllowedError' ? 'gesture' : 'buffer'; }
    }
    if (action==='repairBlank') {
      const q=question();
      if (!q?.repair || q.repair.index!==payload.index || questionKey(q)!==payload.key) return false;
      return repairBlank(q,token);
    }
    if (action==='leaveQuestion') {
      const q=question();
      if (!q || questionKey(q)!==payload.key) return false;
      if (q.row!==undefined) {
        deferredRows.set(q.box,signature(q));
        if (payload.retryable) retryable.set(q.box,sessionToken);
        else retryable.delete(q.box);
        await bring(q.box,'center');
        return 'review';
      }
      const skip=payload.canSkip && !q.choices.some(c=>checked(c.el)) &&
        findButton(q.box,/^(?:跳过(?:此题|本题)?|稍后作答)$/);
      if (skip) {skip.click();return 'skipped';}
      return 'review';
    }
    if (action==='restoreChoice' || action==='answer') {
      let q;
      if (action==='restoreChoice') {
        const page=quizPage();
        if (page.sheet?.key!==payload.sheet || page.receipt || failedAttempt() || !navigator.onLine) return false;
        q=page.rows[payload.row];
        const current=attemptRow(q);
        if (!current?.size || current.tag!==payload.tag || current.selected.join(',')!==payload.before.join(',')) return false;
        q.row=payload.row;q.recheck=true;
        payload.key=questionKey(q);
      } else q=question();
      if (!q || questionKey(q)!==payload.key || (submitted && submitted===payload.attempt)) return false;
      if (payload.resumeTag!=null && (userEdits.has(q.box) || rowTag(q)!==payload.resumeTag || q.fields?.some(el=>fieldText(el)) ||
          q.choices.some(c=>checked(c.el)) || q.recheck)) return 'changed';
      if (q.fields) return fillBlank(q,payload,token);
      if (!Array.isArray(payload.indices) || !payload.indices.length ||
          (!q.multi && payload.indices.length!==1) ||
          payload.indices.some(i=>!Number.isInteger(i) || i<0 || i>=q.choices.length)) return false;
      if (payload.keep) {
        if (q.row===undefined || !q.choices.every((c,i)=>checked(c.el)===payload.indices.includes(i))) return 'changed';
        filledRows.set(q.box,{key:signature(q),indices:payload.indices,token,
          weak:action==='restoreChoice'?payload.weak:q.recheck?1:0,manual:action==='restoreChoice'?payload.manual:!q.recheck});
        return 'preserved';
      }
      if (!q.recheck && q.choices.some(c=>checked(c.el))) return 'changed';
      if (!animate() && q.row!==undefined) q.box.scrollIntoView({block:'center',behavior:'instant'});
      if (q.multi && q.recheck) {
        q.choices.forEach(({el,label},i)=>{
          if (checked(el) && !payload.indices.includes(i)) (active(el)?el:label).click();
        });
      }
      for (const i of payload.indices) {
        const {el,label} = q.choices[i];
        if (!checked(el)) (active(el) ? el : label).click();
        accent(label || el.closest('label') || el,Math.min(300,payload.indices.indexOf(i)*90));
      }
      if (!q.box.isConnected || !visible(q.box)) { submitted=payload.attempt; return 'auto'; }
      if (q.choices.some(({el},i)=>checked(el)!==payload.indices.includes(i))) return 'unselected';
      if (q.row!==undefined) {
        filledRows.set(q.box,{key:signature(q),indices:payload.indices,token,weak:payload.weak,manual:payload.manual,
          retryToken:payload.random && !q.recheck?sessionToken:null});
        return 'filled';
      }
      const scope = q.box.closest('form,.ans-videoquiz,.video-quiz,[role="dialog"]') || q.box;
      const submitPattern=/^(?:提交(?:答案|本题)?|确定|确认(?:提交)?|回答完毕|submit)$/i;
      const scopedSubmit=scope.querySelectorAll('fieldset,.TiMu').length<=1 && findButton(scope,submitPattern);
      const submit = findButton(q.box,submitPattern) || scopedSubmit;
      if (!submit) return 'filled';
      submitted=payload.attempt;
      submit.click();
      return 'submitted';
    }
    return false;
  }
  function inspect(...args) {
    try {return snapshot(...args);}
    catch (e) {
      let ancestry;
      try {ancestry=framePath();} catch {ancestry=null;}
      return {error:e.name==='SecurityError'?'access':'snapshot',ancestry};
    }
  }
  globalThis.courseAssistant = {snapshot,inspect,act,documentKey:doc};
  // Reply independently. A single dormant frame must not hold all the other
  // results hostage. A late batch is ignored by the service worker.
  chrome.runtime.onMessage.addListener(msg=>{
    if (msg.type!=='probeCourse') return;
    void chrome.runtime.sendMessage({type:'probeStarted',batch:msg.batch,ready:document.readyState}).catch(()=>{});
    const result=inspect(...msg.args);
    void chrome.runtime.sendMessage({type:'probeResult',batch:msg.batch,result}).catch(()=>{});
  });
  if (window === window.top) {
    let awake = false, busy = false, generation=0;
    async function tick() {
      if (busy || !awake) return;
      const epoch=generation;
      busy = true;
      try {
        const reply=await chrome.runtime.sendMessage({type:'pulse'});
        if (epoch===generation) awake=!!reply?.active;
      } catch {if (epoch===generation) awake=!!chrome.runtime?.id;}
      finally {if (epoch===generation) busy=false;}
    }
    chrome.runtime.onMessage.addListener((msg,_,reply)=>{
      if (msg.type==='wake') {
        generation++;busy=false;awake=true;
        reply(true);
        void tick();
      }
    });
    const boot = async()=>{
      const epoch=generation;
      try {
        const reply=await chrome.runtime.sendMessage({type:'hello'});
        if (epoch!==generation) return;
        awake=!!reply?.active;
        if (awake) void tick();
      } catch { /* The next wake can reattach after an extension reload. */ }
    };
    void boot();
    addEventListener('pageshow',boot);
    addEventListener('online',tick);
    addEventListener('offline',tick);
    setInterval(tick,1800);
  }
})();

