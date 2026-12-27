const test=require('node:test');
const assert=require('node:assert/strict');
const {createCanvas, Canvas}=require('@napi-rs/canvas');
globalThis.HTMLCanvasElement=Canvas;
globalThis.HTMLImageElement=class {};
globalThis.HTMLVideoElement=class {};
globalThis.document={createElement:()=>createCanvas(1,1),activeElement:null};
const node=(values)=>({comfyClass:'ImageOpsPadOut',widgets:Object.entries(values).map(([name,value])=>({name,value}))});

test('Pad Out preview stays bounded and uses real source geometry',async()=>{
  const {renderPadOutCanvases}=await import('../../js/preview/ops/geometry/crop.js');
  const source=createCanvas(160,90); source.getContext('2d').fillStyle='#ffffff';source.getContext('2d').fillRect(0,0,160,90);
  const n=node({canvas_mode:'fixed',canvas_width:8192,target_format:'1:1',image_scale:0.5,position_x:1,position_y:0,fill_color:'#ff0000'});
  const {image,mask}=renderPadOutCanvases(n,source,0,true,320,1920,1080);
  assert.equal(image.width,320);assert.equal(image.height,320);
  assert.deepEqual([...image.getContext('2d').getImageData(0,0,1,1).data],[255,0,0,255]);
  assert.deepEqual([...image.getContext('2d').getImageData(200,20,1,1).data],[255,255,255,255]);
  assert.equal(mask.getContext('2d').getImageData(0,0,1,1).data[3],255);
  assert.equal(mask.getContext('2d').getImageData(200,20,1,1).data[3],0);
});

test('Crop preview retains its original output dimensions',async()=>{
  const {crop}=await import('../../js/preview/ops/geometry/crop.js');
  const source=createCanvas(64,36);
  const result=crop(source.getContext('2d'),64,node({aspect_ratio:'16:9',width:192,height:108}),[source]);
  assert.equal(result.width,192);assert.equal(result.height,108);
});

test('Video Edit switching preserves native widget implementation and state',async()=>{
  const {syncNativeVideoEdit}=await import('../../js/preview/shared/video-edit.js');
  const computeSize=()=>[100,200]; const n=node({editor_mode:'interactive',video_edit:{crop:{x:4}},aspect_ratio:'1:1',preview:null});n.comfyClass='ImageOpsFrameRange';
  const edit=n.widgets.find(w=>w.name==='video_edit');edit.computeSize=computeSize;
  assert.equal(syncNativeVideoEdit(n),false);assert.equal(edit.hidden,true);
  n.widgets[0].value='video_edit';assert.equal(syncNativeVideoEdit(n),true);assert.equal(edit.computeSize,computeSize);assert.deepEqual(edit.value,{crop:{x:4}});
  assert.equal(n.widgets.find(w=>w.name==='preview').hidden,true);
});

test('Playback clock follows decoded video rather than animation ticks',async()=>{
  const {playbackFrameStamp}=await import('../../js/preview/shared/video-playback.js');
  let frames=6; const video={currentTime:0.25,paused:false,seeking:false,getVideoPlaybackQuality:()=>({totalVideoFrames:frames})};
  const a=playbackFrameStamp(video);assert.equal(playbackFrameStamp(video),a);
  video.currentTime=0.26;assert.equal(playbackFrameStamp(video),a);
  frames++;assert.notEqual(playbackFrameStamp(video),a);
  video.paused=true;const paused=playbackFrameStamp(video);video.currentTime=0.5;assert.notEqual(playbackFrameStamp(video),paused);
});
