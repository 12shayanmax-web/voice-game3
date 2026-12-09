(() => {
  const $m = id => document.getElementById(id);
  let mediaState = { images: [], tracks: [] };
  let activeImageId = null, activeTool = "pen", annotations = [], redoStack = [], drawing = false, lastPoint = null;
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
    const total = mediaState.images.length + mediaState.tracks.length;
    $m("mediaCount").textContent = total + " فایل";
    list.innerHTML = total ? [
      ...mediaState.images.map(item => `<article class="media-item"><img src="${escapeHtml(item.url)}" alt=""><b>${escapeHtml(item.name)}</b><small>عکس • ${escapeHtml(item.uploadedBy)}</small><button class="secondary" data-open-image="${escapeHtml(item.id)}" type="button">باز کردن و نوشتن</button></article>`),
      ...mediaState.tracks.map(item => `<article class="media-item"><b>🎵 ${escapeHtml(item.name)}</b><small>آهنگ • ${escapeHtml(item.uploadedBy)}</small><button class="secondary" data-select-track="${escapeHtml(item.id)}" type="button">${isLeader() ? "انتخاب برای پخش" : "فقط لیدر می‌تواند پخش کند"}</button></article>`)
    ].join("") : '<p class="media-empty">هنوز فایلی در این روم آپلود نشده است.</p>';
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
  $m("showImagesBtn")?.addEventListener("click", () => { setMedia(mediaState); $m("mediaLibraryList")?.scrollIntoView({behavior:"smooth",block:"nearest"}); });
  $m("showTracksBtn")?.addEventListener("click", () => { setMedia(mediaState); $m("mediaLibraryList")?.scrollIntoView({behavior:"smooth",block:"nearest"}); });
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
    canAnnotate=isAllowed(); $m("annotationPermission").textContent=canAnnotate?"قلم و ابزارها برای تو فعال هستند. تغییرات برای همه اعضا همگام می‌شود.":"حالت مشاهده؛ فقط لیدر و کمک‌مدیر می‌توانند بنویسند.";
    $m("imageViewerTitle").textContent=item.name; viewer.classList.remove("hidden");
    canvas.classList.toggle("readonly",!canAnnotate);
    $m("imageTools").querySelectorAll("button,input").forEach(control=>{ if(control.id!=="closeImageViewer") control.disabled=!canAnnotate; });
    baseImage.onload=()=>{ const maxW=Math.max(300,viewer.clientWidth-40),maxH=Math.max(220,viewer.clientHeight-190); const ratio=Math.min(maxW/baseImage.naturalWidth,maxH/baseImage.naturalHeight,1); canvas.width=baseImage.naturalWidth;canvas.height=baseImage.naturalHeight;canvas.style.width=Math.round(canvas.width*ratio)+"px";canvas.style.height=Math.round(canvas.height*ratio)+"px";redraw(); };
    baseImage.src=item.url;
  }
  function redraw(){
    if(!ctx||!baseImage.complete||!canvas.width)return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    for(const mark of annotations){
      if(mark.type==="text"){ctx.save();ctx.fillStyle=mark.color||"#ff3333";ctx.font=(mark.size||28)+"px sans-serif";ctx.fillText(mark.text||"",mark.x*canvas.width,mark.y*canvas.height);ctx.restore();continue;}
      if(!Array.isArray(mark.points)||mark.points.length<1)continue;
      ctx.save();ctx.lineCap="round";ctx.lineJoin="round";ctx.lineWidth=(mark.width||5)*(canvas.width/Math.max(1,canvas.clientWidth));ctx.strokeStyle=mark.color||"#ff3333";
      if(mark.type==="highlighter"){ctx.globalAlpha=.28;ctx.lineWidth*=3;}
      if(mark.type==="eraser"){ctx.globalCompositeOperation="destination-out";ctx.lineWidth*=3;}
      ctx.beginPath();ctx.moveTo(mark.points[0].x*canvas.width,mark.points[0].y*canvas.height);for(const point of mark.points.slice(1))ctx.lineTo(point.x*canvas.width,point.y*canvas.height);ctx.stroke();ctx.restore();
    }
  }
  function saveMarks(){socket.emit("media-annotation-update",{imageId:activeImageId,annotations},result=>{if(!result?.ok)toast(result?.error||"ذخیره نوشته‌ها انجام نشد.");});}
  $m("imageTools")?.addEventListener("click",event=>{const btn=event.target.closest("[data-tool]");if(!btn)return;activeTool=btn.dataset.tool;$m("imageTools").querySelectorAll("[data-tool]").forEach(b=>b.classList.toggle("active",b===btn));});
  function pointFromEvent(event){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};}
  canvas?.addEventListener("pointerdown",event=>{
    if(!canAnnotate||!activeImageId)return;const p=pointFromEvent(event);
    if(activeTool==="text"){const value=prompt("متن موردنظر را بنویس:");if(value?.trim()){annotations.push({type:"text",x:p.x,y:p.y,text:value.trim().slice(0,160),color:$m("annotationColor").value,size:Math.max(14,Number($m("annotationWidth").value)*5)});redraw();saveMarks();}return;}
    drawing=true;lastPoint=p;canvas.setPointerCapture(event.pointerId);redoStack.push(annotations.slice());annotations.push({type:activeTool,color:$m("annotationColor").value,width:Number($m("annotationWidth").value),points:[p]});redraw();
  });
  canvas?.addEventListener("pointermove",event=>{if(!drawing)return;const p=pointFromEvent(event);annotations[annotations.length-1].points.push(p);lastPoint=p;redraw();});
  const endDraw=()=>{if(!drawing)return;drawing=false;saveMarks();};canvas?.addEventListener("pointerup",endDraw);canvas?.addEventListener("pointercancel",endDraw);
  $m("undoAnnotation")?.addEventListener("click",()=>{if(!canAnnotate||!annotations.length)return;redoStack.push(annotations.slice());annotations.pop();redraw();saveMarks();});
  $m("clearAnnotations")?.addEventListener("click",()=>{if(!canAnnotate||!confirm("همه نوشته‌های این عکس برای تمام اعضا پاک شود؟"))return;annotations=[];redraw();saveMarks();});
  $m("closeImageViewer")?.addEventListener("click",()=>{viewer.classList.add("hidden");activeImageId=null;});
})();