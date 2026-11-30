(function () {
  'use strict';
  const drafts = new WeakMap();
  function decode(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(Error('照片无法打开，请重新选择。'));
      img.src = src;
    });
  }
  function encode(canvas) {
    for (const quality of [.8, .65, .5, .35, .22]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.length <= 220000) return jpeg;
    }
    throw Error('照片过大，请裁剪后重试。');
  }
  async function prepare(file) {
    if (!['image/jpeg','image/png'].includes(file.type) || file.size > 20 * 1024 * 1024)
      throw Error('请选 20MB 以内的 JPEG 或 PNG 照片。');
    const url = URL.createObjectURL(file);
    try {
      const img = await decode(url), ratio = Math.min(1, 1000 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      return encode(canvas);
    } finally { URL.revokeObjectURL(url); }
  }
  async function edit(source, previous = []) {
    const image = await decode(source);
    const dialog = document.createElement('dialog');
    dialog.className = 'mark-dialog';
    dialog.setAttribute('aria-label','照片画圈');
    dialog.innerHTML = '<h3>照片画圈</h3><p>点一下画圆，拖动可圈选一块区域。</p><canvas aria-label="画圈区域"></canvas><div class="tools"><button type="button" data-undo>撤销一圈</button><button type="button" data-clear>清空标注</button><button type="button" data-cancel>取消</button><button type="button" class="mark-done" data-save>用这张照片</button></div><p role="status"></p>';
    const canvas = dialog.querySelector('canvas'), ctx = canvas.getContext('2d');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const marks = previous.slice();
    let drag = null, result = null;
    function draw() {
      ctx.drawImage(image, 0, 0);
      const unit = Math.max(1, Math.max(canvas.width,canvas.height)/360);
      for (const m of drag ? [...marks,drag] : marks) {
        const tap = Math.hypot(m.x2-m.x,m.y2-m.y) < 5*unit;
        const rx = tap ? 16*unit : Math.max(unit,Math.abs(m.x2-m.x)/2);
        const ry = tap ? 16*unit : Math.max(unit,Math.abs(m.y2-m.y)/2);
        ctx.beginPath();ctx.ellipse((m.x+m.x2)/2,(m.y+m.y2)/2,rx,ry,0,0,2*Math.PI);
        ctx.strokeStyle='white';ctx.lineWidth=4*unit;ctx.stroke();
        ctx.strokeStyle='#d91f32';ctx.lineWidth=2.5*unit;ctx.stroke();
      }
      for (const el of dialog.querySelectorAll('[data-undo],[data-clear]')) el.disabled = !marks.length;
    }
    function point(e) {
      const r = canvas.getBoundingClientRect();
      return [Math.min(1,Math.max(0,(e.clientX-r.left)/r.width))*canvas.width,
              Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))*canvas.height];
    }
    canvas.onpointerdown = e => {
      if (drag || e.button!==0) return;
      const [x,y] = point(e);
      drag={x,y,x2:x,y2:y,pointer:e.pointerId};canvas.setPointerCapture(e.pointerId);draw();
    };
    canvas.onpointermove = e => {
      if (drag?.pointer!==e.pointerId) return;
      [drag.x2,drag.y2]=point(e);draw();
    };
    canvas.onpointerup = e => {
      if (drag?.pointer!==e.pointerId) return;
      [drag.x2,drag.y2]=point(e);marks.push(drag);drag=null;draw();
    };
    canvas.onpointercancel = () => { drag=null;draw(); };
    dialog.querySelector('[data-undo]').onclick=()=>{marks.pop();draw();};
    dialog.querySelector('[data-clear]').onclick=()=>{marks.length=0;draw();};
    dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
    dialog.querySelector('[data-save]').onclick=()=>{
      try {result={marks,src:marks.length?encode(canvas):source};dialog.close();}
      catch(e){dialog.querySelector('[role=status]').textContent=e.message;}
    };
    document.body.append(dialog);dialog.showModal();draw();
    return new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true}));
  }
  function bind(container, entries) {
    container.replaceChildren();
    entries.forEach((item,index)=>{
      const button=document.createElement('button');
      button.type='button';button.className='mark-photo';
      const label=()=>button.textContent='照片 '+(index+1)+(item.marks?.length?' · 已画圈':' · 画圈');
      label();container.append(button);
      button.onclick=async()=>{
        button.disabled=true;
        try {
          item.source ||= await prepare(item.file);
          if (!button.isConnected) return;
          const change=await edit(item.source,item.marks);
          if(change){
            Object.assign(item,change);label();
            const thumb=container.parentElement.querySelectorAll('.photo-row img')[index];
            if(thumb)thumb.src=item.src;
          }
        } catch(e){document.querySelector('#message').textContent=e.message;}
        finally{button.disabled=false;}
      };
    });
  }
  document.addEventListener('change',e=>{
    const input=e.target;
    if(!input.matches('input[type=file][name=photos]'))return;
    const entries=Array.from(input.files,file=>({file}));
    drafts.set(input,entries);
    const box=input.closest('form').querySelector('[data-upload-marks]');
    if(entries.length>3){box.textContent='每次最多选择 3 张照片。';return;}
    bind(box,entries);
  });
  async function uploads(form){
    const input=form.elements.photos, files=Array.from(input?.files||[]);
    if(files.length>3)throw Error('每次最多 3 张照片。');
    if(files.length&&!form.elements.redacted.checked)throw Error('请先勾选照片上传确认。');
    const entries=drafts.get(input)||[];
    const result=[];
    for (const [i,file] of files.entries()){
      const item=entries[i];
      result.push(item?.file===file && item.src ? item.src : await prepare(file));
    }
    return result;
  }
  window.PhotoMarks={bind,uploads};
})();
