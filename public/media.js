(() => {
  const $m = id => document.getElementById(id);
  let mediaState = { images: [], tracks: [] };
  let activeImageId = null, activeTool = "pen", annotations = [], undoStack = [], redoStack = [], drawing = false, lastPoint = null, listFilter = "all", panStart = null;
  let canAnnotate = false;
  const viewer = $m("imageViewer"), canvas = $m("annotationCanvas"), ctx = canvas?.getContext("2d");
  const baseImage = $m("annotationBaseImage");
  const escapeHtml = value => String(value || "").replace(/[&<>"']/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[ch]));
  const isAllowed = () => {
    const me = Array.isArray(window.__vgMembers) ? window.__vgMembers.find(item => item.id === selfId) : null;
    return !!(isLeader() || me?.role === "coadmin");
  };
  function renderLibrary() {
    const list = $m("mediaLibraryList");
    if (!list) return;
    const images = listFilter === "tracks" ? [] : mediaState.images;
    const tracks = listFilter === "images" ? [] : mediaState.tracks;
    const total = images.length + tracks.length;
    $m("mediaCount").textContent = (listFilter === "images" ? "عکس‌ها: " : listFilter === "tracks" ? "آهنگ‌ها: " : "همه فایل‌ها: ") + total;
    list.innerHTML = total ? [
      ...images.map(item => `<article class="media-item"><img src="${escapeHtml(item.url)}" alt=""><b>${escapeHtml(item.name)}</b><small>عکس • ${escapeHtml(item.uploadedBy)}</small><button class="secondary" data-open-image="${escapeHtml(item.id)}" type="button">باز کردن و نوشتن</button></article>`),
      ...tracks.map(item => `<article class="media-item"><b>🎵 ${escapeHtml(item.name)}</b><small>آهنگ • ${escapeHtml(item.uploadedBy)}</small><button class="secondary" data-select-track="${escapeHtml(item.id)}" type="button">${isLeader() ? "انتخاب برای پخش" : "فقط لیدر می‌تواند پخش کند"}</button></article>`)
    ].join("") : '<p class="media-empty">در این بخش هنوز فایلی آپلود نشده است.</p>';
  }
  function setMedia(data) { mediaState = { images: Array.isArray(data?.images) ? data.images : [], tracks: Array.isArray(data?.tracks) ? data.tracks : [] }; renderLibrary(); }
  socket.on("room-state", state => { window.__vgMembers = state.members || []; setMedia(state.media); });
  socket.on("room-media-updated", setMedia);
  socket.on("media-annotations", data => {
    if (data?.imageId !== activeImageId || !Array.isArray(data.annotations)) return;
    annotations = data.annotations; redraw();
  });
  socket.on("music-loaded", () => renderLibrary());
  socket.on("room-joined", () => { window.__vgMembers = []; });
  $m("showImagesBtn")?.addEventListener("click", () => { listFilter="images"; renderLibrary(); $m("mediaLibraryList")?.scrollIntoView({behavior:"smooth",block:"nearest"}); });
  $m("showTracksBtn")?.addEventListener("click", () => { listFilter="tracks"; renderLibrary(); $m("mediaLibraryList")?.scrollIntoView({behavior:"smooth",block:"nearest"}); });
  $m("mediaCount")?.addEventListener("click", () => { listFilter="all"; renderLibrary(); });
  $m("mediaLibraryList")?.addEventListener("click", event => {
    const open = event.target.closest("[data-open-image]");
    const select = event.target.closest("[data-select-track]");
    if (open) openImage(open.dataset.openImage);
    if (select && isLeader()) socket.emit("music-select-track", {trackId:select.dataset.selectTrack}, result => { if (!result?.ok) toast(result?.error || "انتخاب آهنگ انجام نشد."); });
  });
  $m("imageFile")?.addEventListener("change", async event => {
    const file = event.target.files?.[0]; if (!file) return;
    const status = $m("imageUploadStatus"), progress = $m("imageUploadProgress");
    if (file.size > 10 * 1024 * 1024) { status.textContent = "حجم عکس باید حداکثر ۱۰ مگابایت باشد."; event.target.value=""; return; }
    const form = new FormData(); form.append("image",file); progress.classList.remove("hidden"); progress.value=0;
    try {
      const result = await new Promise((resolve,reject) => {
        const xhr = new XMLHttpRequest(); xhr.open("POST","/api/images/"+encodeURIComponent(roomCode));
        xhr.setRequestHeader("x-socket-id",selfId); xhr.setRequestHeader("x-upload-token",uploadToken);
        xhr.upload.onprogress = e => { if(e.lengthComputable){progress.value=Math.round(e.loaded/e.total*100);status.textContent="آپلود عکس "+progress.value+"٪";} };
        xhr.onload = () => { let data={}; try{data=JSON.parse(xhr.responseText||"{}");}catch{} xhr.status>=200&&xhr.status<300?resolve(data):reject(new Error(data.error||"آپلود ناموفق بود.")); };
        xhr.onerror=()=>reject(new Error("ارتباط هنگام آپلود قطع شد.")); xhr.send(form);
      });
      status.textContent="عکس آپلود شد: "+result.image.name;
    } catch(error) { status.textContent=error.message||"آپلود عکس ناموفق بود."; }
    finally { event.target.value=""; setTimeout(()=>progress.classList.add("hidden"),1200); }
  });
  function openImage(id) {
    const item = mediaState.images.find(image => image.id === id); if(!item) return;
    activeImageId=id; annotations=Array.isArray(item.annotations)?item.annotations:[]; redoStack=[];
    canAnnotate=isAllowed(); undoStack=[]; redoStack=[];
    $m("annotationPermission").textContent=canAnnotate?"قلم و ابزارها برای تو فعال هستند. تغییرات برای همه اعضا همگام می‌شود.":"حالت مشاهده؛ فقط لیدر و کمک‌مدیر می‌توانند بنویسند.";
    $m("imageViewerTitle").textContent=item.name; viewer.classList.remove("hidden");
    $m("annotationZoom").value="100"; baseImage.style.transform="scale(1)"; canvas.style.transform="translate(-50%,-50%) scale(1)";
    canvas.classList.toggle("readonly",!canAnnotate);
    $m("imageTools").querySelectorAll("[data-tool]").forEach(control=>{ control.disabled=!canAnnotate && control.dataset.tool!=="pan"; });
    $m("annotationColor").disabled=!canAnnotate; $m("annotationWidth").disabled=!canAnnotate;
    ["undoAnnotation","redoAnnotation","clearAnnotations"].forEach(id=>{$m(id).disabled=!canAnnotate;});
    $m("annotationZoom").disabled=false;
    baseImage.onload=fitViewerImage;
    baseImage.src=item.url;
  }
  function fitViewerImage(){
    if(!baseImage?.naturalWidth||!canvas)return;
    const maxW=Math.max(240,viewer.clientWidth-36),maxH=Math.max(180,viewer.clientHeight-190);
    const ratio=Math.min(maxW/baseImage.naturalWidth,maxH/baseImage.naturalHeight,1);
    canvas.width=baseImage.naturalWidth;canvas.height=baseImage.naturalHeight;
    canvas.style.width=Math.round(canvas.width*ratio)+"px";
    canvas.style.height=Math.round(canvas.height*ratio)+"px";
    redraw();
  }
  async function toggleImageFullscreen(){
    try{
      if(document.fullscreenElement===viewer){await document.exitFullscreen();}
      else if(viewer.requestFullscreen){await viewer.requestFullscreen();}
      else{viewer.classList.toggle("is-fullscreen");}
    }catch(error){viewer.classList.toggle("is-fullscreen");}
    const active=document.fullscreenElement===viewer||viewer.classList.contains("is-fullscreen");
    $m("fullscreenImageViewer").setAttribute("aria-pressed",String(active));
    $m("fullscreenImageViewer").textContent=active?"⤢ خروج از تمام‌صفحه":"⛶ تمام‌صفحه";
    requestAnimationFrame(fitViewerImage);
  }
  $m("fullscreenImageViewer")?.addEventListener("click",toggleImageFullscreen);
  document.addEventListener("fullscreenchange",()=>{
    if(document.fullscreenElement!==viewer)viewer.classList.remove("is-fullscreen");
    const active=document.fullscreenElement===viewer||viewer.classList.contains("is-fullscreen");
    $m("fullscreenImageViewer")?.setAttribute("aria-pressed",String(active));
    if($m("fullscreenImageViewer"))$m("fullscreenImageViewer").textContent=active?"⤢ خروج از تمام‌صفحه":"⛶ تمام‌صفحه";
    requestAnimationFrame(fitViewerImage);
  });
  window.addEventListener("resize",()=>{if(activeImageId)fitViewerImage();});
  function redraw(){
    if(!ctx||!baseImage.complete||!canvas.width)return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    for(const mark of annotations){
      if(mark.type==="text"){ctx.save();ctx.fillStyle=mark.color||"#ff3333";ctx.font=(mark.size||28)+"px sans-serif";ctx.fillText(mark.text||"",mark.x*canvas.width,mark.y*canvas.height);ctx.restore();continue;}
      if(!Array.isArray(mark.points)||mark.points.length<1)continue;
      ctx.save();ctx.lineCap="round";ctx.lineJoin="round";ctx.lineWidth=(mark.width||5)*(canvas.width/Math.max(1,canvas.clientWidth));ctx.strokeStyle=mark.color||"#ff3333";
      if(mark.type==="highlighter"){ctx.globalAlpha=.28;ctx.lineWidth*=3;}
      if(mark.type==="eraser"){ctx.globalCompositeOperation="destination-out";ctx.lineWidth*=3;}
      const start=mark.points[0], end=mark.points[mark.points.length-1];
      ctx.beginPath();ctx.moveTo(start.x*canvas.width,start.y*canvas.height);
      if(["arrow","line"].includes(mark.type)){ctx.lineTo(end.x*canvas.width,end.y*canvas.height);ctx.stroke();if(mark.type==="arrow"){const angle=Math.atan2((end.y-start.y)*canvas.height,(end.x-start.x)*canvas.width),head=18*(canvas.width/Math.max(1,canvas.clientWidth));ctx.beginPath();ctx.moveTo(end.x*canvas.width,end.y*canvas.height);ctx.lineTo(end.x*canvas.width-head*Math.cos(angle-.45),end.y*canvas.height-head*Math.sin(angle-.45));ctx.moveTo(end.x*canvas.width,end.y*canvas.height);ctx.lineTo(end.x*canvas.width-head*Math.cos(angle+.45),end.y*canvas.height-head*Math.sin(angle+.45));ctx.stroke();}}
      else if(mark.type==="rect"){ctx.strokeRect(start.x*canvas.width,start.y*canvas.height,(end.x-start.x)*canvas.width,(end.y-start.y)*canvas.height);}
      else if(mark.type==="circle"){const rx=Math.abs(end.x-start.x)*canvas.width/2,ry=Math.abs(end.y-start.y)*canvas.height/2;ctx.beginPath();ctx.ellipse((start.x+end.x)*canvas.width/2,(start.y+end.y)*canvas.height/2,Math.max(1,rx),Math.max(1,ry),0,0,Math.PI*2);ctx.stroke();}
      else {for(const point of mark.points.slice(1))ctx.lineTo(point.x*canvas.width,point.y*canvas.height);ctx.stroke();}
      ctx.restore();
    }
  }
  function saveMarks(){socket.emit("media-annotation-update",{imageId:activeImageId,annotations},result=>{if(!result?.ok)toast(result?.error||"ذخیره نوشته‌ها انجام نشد.");});}
  $m("imageTools")?.addEventListener("click",event=>{const btn=event.target.closest("[data-tool]");if(!btn)return;activeTool=btn.dataset.tool;$m("imageTools").querySelectorAll("[data-tool]").forEach(b=>b.classList.toggle("active",b===btn));});
  function pointFromEvent(event){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};}
  canvas?.addEventListener("pointerdown",event=>{
    if(!activeImageId)return;
    if(activeTool==="pan"){panStart={x:event.clientX,y:event.clientY,left:canvas.parentElement.scrollLeft,top:canvas.parentElement.scrollTop};return;}
    if(!canAnnotate)return;const p=pointFromEvent(event);
    if(activeTool==="text"){const value=prompt("متن موردنظر را بنویس:");if(value?.trim()){undoStack.push(annotations.slice());redoStack=[];annotations.push({type:"text",x:p.x,y:p.y,text:value.trim().slice(0,160),color:$m("annotationColor").value,size:Math.max(14,Number($m("annotationWidth").value)*5)});redraw();saveMarks();}return;}
    if(activeTool==="pan"){panStart={x:event.clientX,y:event.clientY,left:canvas.parentElement.scrollLeft,top:canvas.parentElement.scrollTop};return;}
    drawing=true;lastPoint=p;canvas.setPointerCapture(event.pointerId);undoStack.push(annotations.slice());redoStack=[];annotations.push({type:activeTool,color:$m("annotationColor").value,width:Number($m("annotationWidth").value),points:[p]});redraw();
  });
  canvas?.addEventListener("pointermove",event=>{
    if(panStart){const wrap=canvas.parentElement;wrap.scrollLeft=panStart.left-(event.clientX-panStart.x);wrap.scrollTop=panStart.top-(event.clientY-panStart.y);return;}
    if(!drawing)return;const p=pointFromEvent(event);annotations[annotations.length-1].points.push(p);lastPoint=p;redraw();
  });
  const endDraw=()=>{if(panStart){panStart=null;return;}if(!drawing)return;drawing=false;saveMarks();};canvas?.addEventListener("pointerup",endDraw);canvas?.addEventListener("pointercancel",endDraw);
  $m("undoAnnotation")?.addEventListener("click",()=>{if(!canAnnotate||!undoStack.length)return;redoStack.push(annotations.slice());annotations=undoStack.pop();redraw();saveMarks();});
  $m("redoAnnotation")?.addEventListener("click",()=>{if(!canAnnotate||!redoStack.length)return;undoStack.push(annotations.slice());annotations=redoStack.pop();redraw();saveMarks();});
  $m("clearAnnotations")?.addEventListener("click",()=>{if(!canAnnotate||!confirm("همه نوشته‌های این عکس برای تمام اعضا پاک شود؟"))return;undoStack.push(annotations.slice());redoStack=[];annotations=[];redraw();saveMarks();});
  $m("annotationZoom")?.addEventListener("input",event=>{const scale=Number(event.target.value)/100;baseImage.style.transform="scale("+scale+")";canvas.style.transform="translate(-50%,-50%) scale("+scale+")";});
  $m("imageTools")?.addEventListener("click",event=>{const btn=event.target.closest("[data-tool]");if(!btn)return;activeTool=btn.dataset.tool;$m("imageTools").querySelectorAll("[data-tool]").forEach(b=>b.classList.toggle("active",b===btn));});
  $m("closeImageViewer")?.addEventListener("click",async()=>{if(document.fullscreenElement===viewer){try{await document.exitFullscreen();}catch{}}viewer.classList.remove("is-fullscreen");viewer.classList.add("hidden");activeImageId=null;});
})();