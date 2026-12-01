import test from 'node:test';
import assert from 'node:assert/strict';
import { orderedTabs, tabDropOrder } from '../web/tab-order.mjs';

const fixture = () => new Map([
  ['a',{pinned:true}],['b',{pinned:true}],['c',{}],['d',{}],['e',{}],
]);
const ids = entries => entries.map(([id])=>id).join('');

test('tab drops reorder within either group without mutating tab data or the input map', () => {
  const tabs=fixture();
  assert.equal(ids(tabDropOrder(tabs,'b',0)),'bacde');
  const moved=tabDropOrder(tabs,'e',2);
  assert.equal(ids(moved),'abecd');
  assert.equal(ids(tabDropOrder(tabs,'c',5)),'abdec');
  assert.equal(ids([...tabs]),'abcde');
  assert.strictEqual(moved.find(([id])=>id==='e')[1],tabs.get('e'));
});

test('unpinned drops within pinned tabs clamp to the start of the unpinned group', () => {
  const tabs=fixture();
  for (const gap of [0,1,2]) assert.equal(ids(tabDropOrder(tabs,'e',gap)),'abecd');
});

test('pinned drops within unpinned tabs clamp to the end of the pinned group', () => {
  const tabs=fixture();
  for (const gap of [2,3,4,5]) assert.equal(ids(tabDropOrder(tabs,'a',gap)),'bacde');
});

test('dropping on either side of the current position leaves ordering unchanged', () => {
  const tabs=fixture();
  for (const gap of [2,3]) assert.equal(ids(tabDropOrder(tabs,'c',gap)),'abcde');
});

test('tab drops support one group, a single tab and maps whose pinned entries are interleaved', () => {
  const tabs=new Map([['a',{}],['b',{pinned:true}],['c',{}],['d',{pinned:true}]]);
  assert.equal(ids(orderedTabs(tabs)),'bdac');
  assert.equal(ids(tabDropOrder(tabs,'c',0)),'bdca');
  assert.equal(ids(tabDropOrder(tabs,'b',4)),'dbac');
  assert.equal(ids(tabDropOrder(new Map([['a',{}],['b',{}]]),'b',0)),'ba');
  assert.equal(ids(tabDropOrder(new Map([['a',{pinned:true}]]),'a',1)),'a');
});

test('invalid drop positions and stale dragged tabs are reported explicitly', () => {
  const tabs=fixture();
  assert.throws(()=>tabDropOrder(tabs,'missing',0),/no longer open/);
  for (const gap of [-1,6,.5,NaN]) assert.throws(()=>tabDropOrder(tabs,'a',gap),/Invalid tab drop position/);
});
