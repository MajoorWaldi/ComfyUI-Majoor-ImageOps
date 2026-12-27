const test = require('node:test');
const assert = require('node:assert/strict');
test('Pad Out keeps output dimensions when scaling and moving input', async () => {
  const { fixedPadOutGeometry } = await import('../../js/preview/nodes/pad-out.js');
  const values = {canvas_mode:'fixed',canvas_width:1000,canvas_height:700,target_format:'1:1',image_scale:0.5,position_x:0.5,position_y:0.5};
  const node = {widgets:Object.entries(values).map(([name,value])=>({name,value}))};
  const a = fixedPadOutGeometry(node,800,400);
  assert.deepEqual(a,{sourceWidth:500,sourceHeight:250,outWidth:1000,outHeight:1000,padLeft:250,padTop:375,padRight:250,padBottom:375});
  node.widgets.find(w=>w.name==='position_x').value=1;
  node.widgets.find(w=>w.name==='image_scale').value=0.25;
  const b=fixedPadOutGeometry(node,800,400);
  assert.equal(b.outWidth,1000); assert.equal(b.outHeight,1000);
  assert.equal(b.sourceWidth,250); assert.equal(b.padLeft,750); assert.equal(b.padRight,0);
});

test('Pad Out native widgets expose only controls used by the selected mode', async () => {
  const {syncPadOutWidgets}=await import('../../js/preview/nodes/pad-out.js');
  const values={canvas_mode:'fixed',target_format:'1:1',canvas_width:1024,canvas_height:800,image_scale:0.5,position_x:0.2,position_y:0.7,pad_left:128,pad_top:128,pad_right:128,pad_bottom:128,fill_mode:'constant',fill_color:'#000000',blur_radius:32};
  const node={comfyClass:'ImageOpsPadOut',widgets:Object.entries(values).map(([name,value])=>({name,value}))};
  const widget=(name)=>node.widgets.find(w=>w.name===name);
  syncPadOutWidgets(node);
  assert.equal(widget('pad_left').hidden,true);
  assert.equal(widget('canvas_height').hidden,true);
  assert.equal(widget('blur_radius').hidden,true);
  assert.notEqual(widget('canvas_width').hidden,true);
  assert.notEqual(widget('image_scale').hidden,true);
  widget('target_format').value='custom'; widget('fill_mode').value='blurry';
  syncPadOutWidgets(node);
  assert.notEqual(widget('canvas_height').hidden,true);
  assert.notEqual(widget('blur_radius').hidden,true);
  assert.equal(widget('fill_color').hidden,true);
  widget('canvas_mode').value='legacy_padding';
  syncPadOutWidgets(node);
  assert.notEqual(widget('pad_left').hidden,true);
  assert.equal(widget('canvas_width').hidden,true);
  assert.equal(widget('image_scale').hidden,true);
  assert.equal(widget('position_x').value,0.2);
});
