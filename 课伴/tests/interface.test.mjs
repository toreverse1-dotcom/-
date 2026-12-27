import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const data=file=>readFileSync(new URL('../extension/'+file,import.meta.url));
const read=file=>data(file).toString('utf8');
const manifest=JSON.parse(read('manifest.json'));
test('工具栏和扩展管理页都使用本地、尺寸匹配的书页图标',()=>{
  for (const size of [16,32,48,128]) {
    const file=manifest.icons?.[size];
    assert(file,'missing icon for '+size);
    const png=data(file);
    assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[size,size]);
  }
  assert.equal(manifest.action.default_icon[16],manifest.icons[16]);
});
test('界面与清单版本一致，页面 ID、控件引用与矢量图标完整',()=>{
  const sprite=read('icons.svg');
  assert(read('panel.html').includes(manifest.version));
  for(const name of ['panel','desk']) {
    const html=read(name+'.html');
    const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(ids.length,new Set(ids).size);
    for(const [,id] of html.matchAll(/(?:for|aria-controls|aria-describedby|form)="([^"]+)"/g))
      assert(ids.includes(id),id);
    for(const [,id] of read(name+'.js').matchAll(/\$\('([\w-]+)'\)/g))assert(ids.includes(id),id);
    for(const [,id] of html.matchAll(/href="icons\.svg#([^"]+)"/g))assert(sprite.includes('id="'+id+'"'),id);
    assert(!html.match(/(?:src="https?:|<link[^>]+href="https?:)/));
  }
});
