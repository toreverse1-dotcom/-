import test from 'node:test';
import assert from 'node:assert/strict';
import {parseChoice,promptData,prepareImage,testConnection,askRouter} from '../extension/advisor.js';

test('小节控件不可用时仅提供失败数，不把整节目录当成本页任务',()=>{
  const data=promptData('question',{...sample,local:true,issues:[{reason:'editor',value:'PRIVATE'},
    {reason:'target',layout:{name:'PRIVATE'}},{reason:'target'}]},[],['wait']);
  const result=JSON.parse(data);
  assert.equal(result.unavailableControls,3);
  assert.equal(result.remaining,null);
  assert.doesNotMatch(data,/PRIVATE/);
});
import {advise,candidates,updateHistory} from '../extension/recovery.js';
import {summarizeKnowledge} from '../extension/knowledge.js';

const sample={done:0,total:1,remaining:1,missing:0,videos:[{second:29,error:true,key:'PRIVATE_URL'}],readers:[],questions:0,
  next:true,logs:['PRIVATE_STEM'],image:'PRIVATE_IMAGE',url:'PRIVATE_URL'};
const choices=['play','locate','wait'];
const good={cause:'failed',action:'play',backup:'locate'};

test('模型只能返回当前操作和已知原因，拒绝网页指令、任意代码和自动换节',()=>{
  assert.deepEqual(parseChoice(JSON.stringify({...good,script:'unsafe',body:'person'}),choices),good);
  assert.deepEqual(parseChoice(JSON.stringify({action:'play',cause:'__proto__',backup:'defer'}),choices),{action:'play'});
  for (const reply of ['{"action":"defer"}','{"action":"login"}','click the link','{"action":"toString"}',null]) {
    assert.equal(parseChoice(reply,choices),null);
  }
  const frame={videos:[],readers:[],progress:{total:0},resourceRetry:'button-key'};
  assert.equal(candidates([frame]).get('retryResource').data.key,'button-key');
  assert.equal(candidates([{...frame,q:{}}]).has('retryResource'),false);
});
test('运行摘要只含有限状态值，排除原文、账号、标题、链接和原图',()=>{
  const events=Array.from({length:22},(_,idx)=>({at:idx*1000,second:22,phase:'播放 PRIVATE_USER',line:'PRIVATE_LOG'}));
  const text=promptData('mediaError',sample,events,choices);
  assert.doesNotMatch(text,/PRIVATE/);
  const {recent}=JSON.parse(text);
  assert.equal(recent.length,10);
  assert.deepEqual(recent.map(e=>e.secondsAgo),[9,8,7,6,5,4,3,2,1,0]);
});
test('排查仅使用本节的运行摘要，换节前的进度不影响判断',()=>{
  const events=[{lessons:1,at:1000,second:99},{lessons:2,at:2000,second:3}];
  const {recent}=JSON.parse(promptData('mediaError',{...sample,lessons:2},events,choices));
  assert.deepEqual(recent.map(e=>e.videoSecond),[3]);
});
test('不授权、检测到练习或图片处理失败时绝不发送原图',async t=>{
  const previous=globalThis.fetch,requests=[];
  t.after(()=>{globalThis.fetch=previous;});
  globalThis.fetch=async(url,options)=>{
    requests.push(options.body);
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(good)}}]})};
  };
  const photo='data:image/jpeg;base64,PRIVATE_IMAGE';
  assert.equal(await prepareImage(photo),null);
  for(const [shareImage,flag] of [[false,{}],[true,{questions:2}],[true,{needsUser:true}],[true,{}]]) {
    const result=await advise(1,choices,{}, {...sample,...flag},'fake',{shareImage,photo});
    assert.equal(result.action,'play');
    assert.ok(!result.vision);
  }
  assert.equal(requests.length,4);
  for(const body of requests)assert.doesNotMatch(body,/image_url|PRIVATE/);
});
test('连接测试不发送真实课程数据，识别无效密钥、限流和异常返回',async t=>{
  const previous=globalThis.fetch;
  t.after(()=>{globalThis.fetch=previous;});
  for(const [status,message] of [[401,/密钥/],[429,/限制/],[500,/不可用/]]) {
    globalThis.fetch=async(url,options)=>{
      assert.ok(options.body.includes('Synthetic test'));
      return {ok:false,status};
    };
    const reply=await testConnection('FAKE',false);
    assert.equal(reply.ok,false);
    assert.match(reply.message,message);
  }
  globalThis.fetch=async()=>({ok:true,json:async()=>({choices:[{message:{content:'defer'}}]})});
  assert.equal((await testConnection('FAKE',false)).ok,false);
  assert.equal((await testConnection('',true)).ok,false);
  const cancelled=await askRouter('FAKE','',choices,null,AbortSignal.abort());
  assert.match(cancelled.error,/取消/);
});
test('失败的图文请求回退为文本，只有可用的操作能进入执行队列',async t=>{
  const previous=globalThis.fetch,oldBitmap=globalThis.createImageBitmap,oldCanvas=globalThis.OffscreenCanvas;
  t.after(()=>{globalThis.fetch=previous;globalThis.createImageBitmap=oldBitmap;globalThis.OffscreenCanvas=oldCanvas;});
  const blocks=[];
  globalThis.createImageBitmap=async()=>({width:2048,height:1200,close(){}});
  globalThis.OffscreenCanvas=class{
    getContext(){return {drawImage(){},fillRect(...args){blocks.push(args);}};}
    async convertToBlob(){return new Blob(['MASKED'],{type:'image/jpeg'});}
  };
  const requests=[];
  globalThis.fetch=async(url,options)=>{
    const input=JSON.parse(options.body).messages[1].content;
    requests.push(input);
    if(Array.isArray(input))return {ok:false,status:404};
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(good)}}]})};
  };
  const result=await advise(1,choices,{},sample,'FAKE',{shareImage:true,photo:'data:image/jpeg;base64,'+btoa('ORIGINAL')});
  assert.equal(requests.length,2);
  assert.equal(blocks.length,2);
  assert.equal(requests[0][1].image_url.url,'data:image/jpeg;base64,'+btoa('MASKED'));
  assert.equal(typeof requests[1],'string');
  assert.equal(result.cause,'failed');
  assert.match(result.note,/改用/);
});
test('按网站统计，旧版计数可读取，连续学习不会把跳过计为恢复',()=>{
  const history={skips:3};
  for(let n=0;n<60;n++)updateHistory(history,'play',n%2===0,{cause:'failed',source:'本机规则'});
  const summary=summarizeKnowledge({'recovery.https://course.example/media.mediaStall':history,
    'recovery.https://second.example.task':{locate:{wins:1,tries:2}},prefs:{key:'PRIVATE'}});
  assert.equal(summary.groups.length,2);
  assert.equal(summary.attempts,62);
  assert.equal(summary.successes,31);
  assert.equal(summary.skips,3);
  assert.doesNotMatch(JSON.stringify(summary),/PRIVATE/);
});

