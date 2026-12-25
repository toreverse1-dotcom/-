const sites = [
  {domain:'chaoxing.com', name:'学习通'},
  {domain:'xueyinonline.com', name:'学银在线'},
  {
    domain:'icourse163.org', name:'中国大学 MOOC',
    current:'.u-learnUnitList .current,.j-unit.current,.j-unit.z-sel,.f-thide.j-name.current,.u-learnLesson .z-sel',
    next:'.j-nextunit,.j-nextUnit,.nextUnit,.u-learn-unitList .j-next,.m-learnunit .j-next,[title="下一单元"]',
    reader:'.m-pdfViewer .j-scroll,.j-docViewer,.u-learnDoc'
  },
  {
    domain:'imooc.com', name:'慕课网',
    current:'.chapter .current,.video-list .on,.chapter .on,.chapter-list .cur,.video-title',
    next:'.J-next-btn,.J_next-box .next-auto,#J-next-btn',
    reader:'.course-reader,.article-reader'
  },
  {
    domain:'xuetangx.com', name:'学堂在线',
    current:'.chapter-list .active,.classroom-syllabus .active,.courseware-list .active,.section-item.active',
    next:'.next-unit,.next-section,.courseware-next,[aria-label="下一单元"]',
    reader:'.pdf-container,.courseware-reader,.slide-container'
  }
];

export function platform(url) {
  const host = new URL(url).hostname;
  return sites.find(site => host === site.domain || host.endsWith('.'+site.domain)) || {name:'通用课程页'};
}

// Parse only totals with explicit labels. A single run or a pace cannot stand in for the term total.
export function sportTotals(value=document.body.innerText) {
  const input=String(value).normalize('NFKC').replace(/\s+/g,' ');
  const count=input.match(/(?:有效(?:健跑|跑步|运动)?(?:次数|天数)?|合格(?:健跑|跑步|运动)?次数|已完成次数)\s*:?\s*(\d{1,4})\s*(?:次|天|\/|$)/);
  const distance=input.match(/(?:有效(?:健跑|跑步|运动)?(?:总)?(?:里程|距离)|累计(?:健跑|跑步|运动)?(?:里程|距离)?|总里程|已完成里程)\s*:?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:公里|千米|km)/i);
  return {count:count ? Number(count[1]) : null, km:distance ? Number(distance[1]) : null};
}

