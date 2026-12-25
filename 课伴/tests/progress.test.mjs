import test from 'node:test';
import assert from 'node:assert/strict';
import {trackLesson,readyForFooter,completedLesson} from '../extension/progress.js';
import {observe} from '../extension/diagnostics.js';
import {madeProgress} from '../extension/recovery.js';
import {playbackPrefs} from '../extension/playback.js';

const url='https://example.test/study?chapterId=55';
test('整节计数不阻塞当前小节，网址不变也能识别切换',()=>{
  const state={counts:{lessons:0}};
  const top={frame:0,local:true,catalog:'row1',part:{index:1},progress:{total:0,done:0,remaining:3}};
  const green={frame:2,progress:{total:1,done:1}};
  trackLesson(state,url,top);
  assert.equal(trackLesson(state,url,{...top,part:null}),false);
  assert.equal(trackLesson(state,url,{...top,part:{index:2}}),true);
  assert.equal(state.counts.lessons,1);
  assert.equal(completedLesson([top,green],1),true);
  assert.equal(completedLesson([top,{...green,partial:true}],1),false);
  assert.equal(completedLesson([top,{...green,progress:{done:0,total:1}}]),false);
  assert.equal(completedLesson([top,{...green,q:{}}]),false);
  assert.equal(madeProgress({local:true,remaining:3,videos:[],readers:[]},{local:true,remaining:2,videos:[],readers:[]}),false);
});
test('目录有完成标志或任务点全部确认才跳过，待完成优先',()=>{
  const top={frame:0,progress:{catalogDone:true,total:0,done:0}};
  const part={frame:2,progress:{total:2,done:1}};
  assert(completedLesson([top]));
  assert(!completedLesson([top,part]));
  top.progress.catalogDone=false;
  assert(!completedLesson([top]));
  part.progress.done=2;
  assert(completedLesson([top,part]));
  assert(!completedLesson([top,part],3));
  assert(!completedLesson([top,{...part,q:{}}]));
  top.progress.remaining=1;
  assert(!completedLesson([top,part]));
});
const points={done:0,total:0,remaining:1,lessons:0,answers:0,videos:[],readers:
  [7687,4319,4215,6261,3404,4693,5992,4693].map(height=>({position:height,height,bottom:true}))};

test('同一课节的地址尾部、目录文字或刷新变化不增加换节次数',()=>{
  const state={counts:{lessons:0}};
  assert.equal(trackLesson(state,url,{chapter:'课件',catalog:'row-3'}),true);
  for(let n=0;n<540;n++) {
    assert.equal(trackLesson(state,url+'&ts='+n+'#'+n,{chapter:'课件 '+n,catalog:n%2?'row-3':''}),false);
  }
  assert.equal(state.counts.lessons,0);
  assert.equal(trackLesson(state,'https://example.test/study?chapterId=56',{}),true);
  assert.equal(trackLesson(state,'https://example.test/study?chapterId=56',{catalog:'row-4'}),false);
  assert.equal(state.counts.lessons,1);
  assert.equal(trackLesson(state,'https://example.test/quiz',{}),true);
  assert.equal(state.counts.lessons,2);
});
test('同一路径下只改变作业或测验编号时换节，刷新参数不影响统计',()=>{
  for (const key of ['workId','quizId']) {
    const s={counts:{lessons:0}};
    const path='https://example.test/work?';
    assert.equal(trackLesson(s,path+key+'=10&ts=1',{}),true);
    assert.equal(trackLesson(s,path+'ts=2&'+key.toLowerCase()+'=10',{}),false);
    assert.equal(trackLesson(s,path+'ts=3',{}),false);
    assert.equal(trackLesson(s,path+key+'=11',{}),true);
    assert.equal(trackLesson(s,path+key+'=11&ts=4',{}),false);
    assert.equal(s.counts.lessons,1);
  }
});
test('地址固定的目录切换和短暂缺失的选中行分别处理',()=>{
  const s={counts:{lessons:0}};
  const href='https://example.test/course';
  for (const catalog of ['row-1','','row-1','row-2','','row-2']) trackLesson(s,href,{catalog});
  assert.equal(s.counts.lessons,1);
  const fixed={counts:{lessons:0}};
  trackLesson(fixed,url,{catalog:'row-1'});
  fixed.recovery={skipAt:30000};
  assert.equal(trackLesson(fixed,url,{catalog:'row-2'}),true);
  assert.equal(trackLesson(fixed,url,{catalog:'row-2'}),false);
  assert.equal(fixed.counts.lessons,1);
});
test('同节停滞只记录一次，取得进展后再次停滞可另存报告',()=>{
  const s={};
  observe(s,points,0,30);
  assert.equal(observe(s,points,30000,30),true);
  s.watch.reported=true;
  assert.equal(observe(s,points,61000,30),false);
  const changed={...points,done:1,total:2};
  assert.equal(observe(s,changed,62000,30),false);
  assert.equal(observe(s,changed,92000,30),true);
});
test('8 个课件乱序、底部 1 像素回弹、目录计数反复出现仍按时生成报告',()=>{
  const state={};
  observe(state,points,0,90);
  for(const now of [30000,31800,60000,61800,90000]) {
    const readers=points.readers.map(r=>({...r,position:r.height+1})).reverse();
    const later={...points,readers,remaining:now%30000?null:1};
    assert.equal(madeProgress(points,later),false);
    assert.equal(observe(state,later,now,90),now===90000);
    assert.equal(state.watch.since,0);
  }
  state.watch.reported=true;
  assert.equal(observe(state,points,190000,90),false);
  assert.equal(observe(state,{...points,lessons:1},200000,90),false);
  assert.equal(state.watch.since,200000);
});
test('内容到底可以优先换节，仍有可执行任务或出现验证时不提前离开',()=>{
  assert.equal(readyForFooter([points]),true);
  assert.equal(readyForFooter([{...points,readers:[]}]),false);
  for (const field of [{login:true},{offline:true},{needsUser:true},{q:{}},{sheet:{missing:1}},
      {readers:[{bottom:false}]},{videos:[{ended:false}]}]) {
    assert.equal(readyForFooter([points,{...points,...field}]),false);
  }
});
test('新版的快速档位可单独保存，保留旧版较慢的偏好',()=>{
  for (const readSeconds of [.25,.5,1,2,3,4,6,8,12,20,30,45,60]) {
    assert.equal(playbackPrefs({readSeconds}).readSeconds,readSeconds);
  }
});

