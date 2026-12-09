(() => {
  const $c = id => document.getElementById(id);
  if (!$c("classroomWorkspace")) return;
  let classCode = null, myId = null, isTeacher = false, drawing = false, erasing = false, last = null, strokes = [];
  const canvas = $c("classroomBoard"), ctx = canvas.getContext("2d");
  const status = message => { $c("classroomEntryStatus").textContent = message || ""; };
  const safe = value => String(value || "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  function sizeBoard(){
    const rect=canvas.getBoundingClientRect(), dpr=Math.min(window.devicePixelRatio||1,2);
    const old=document.createElement("canvas"); old.width=canvas.width;old.height=canvas.height;old.getContext("2d").drawImage(canvas,0,0);
    canvas.width=Math.max(1,Math.floor(rect.width*dpr));canvas.height=Math.max(1,Math.floor(rect.height*dpr));
    ctx.setTransform(dpr,0,0,dpr,0,0);drawBoard();
  }
  function drawBoard(){
    const w=canvas.clientWidth,h=canvas.clientHeight;ctx.clearRect(0,0,w,h);ctx.fillStyle="#fbfcf8";ctx.fillRect(0,0,w,h);
    for(const stroke of strokes){if(!stroke.points?.length)continue;ctx.save();ctx.strokeStyle=stroke.erase?"#fbfcf8":(stroke.color||"#172b4d");ctx.lineWidth=stroke.erase?18:3.5;ctx.lineCap="round";ctx.lineJoin="round";ctx.beginPath();ctx.moveTo(stroke.points[0].x*w,stroke.points[0].y*h);for(const p of stroke.points.slice(1))ctx.lineTo(p.x*w,p.y*h);ctx.stroke();ctx.restore();}
  }
  function boardPoint(e){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};}
  function canWrite(){return isTeacher;}
  function sendBoard(){socket.emit("classroom-board",{code:classCode,strokes},r=>{if(!r?.ok)status(r?.error||"ذخیره تخته انجام نشد.");});}
  canvas.addEventListener("pointerdown",e=>{if(!canWrite())return;drawing=true;last=boardPoint(e);strokes.push({erase:erasing,points:[last]});canvas.setPointerCapture(e.pointerId);drawBoard();});
  canvas.addEventListener("pointermove",e=>{if(!drawing)return;strokes[strokes.length-1].points.push(boardPoint(e));drawBoard();});
  const stop=()=>{if(!drawing)return;drawing=false;sendBoard();};canvas.addEventListener("pointerup",stop);canvas.addEventListener("pointercancel",stop);
  $c("classroomPen").addEventListener("click",()=>{erasing=false;$c("classroomPen").classList.add("active");$c("classroomEraser").classList.remove("active");});
  $c("classroomEraser").addEventListener("click",()=>{erasing=true;$c("classroomEraser").classList.add("active");$c("classroomPen").classList.remove("active");});
  $c("classroomClearBoard").addEventListener("click",()=>{if(!isTeacher||!confirm("تخته برای همه پاک شود؟"))return;strokes=[];drawBoard();sendBoard();});
  function renderState(data){
    myId=data.selfId||myId;isTeacher=!!data.isTeacher;
    $c("classroomWorkspace").classList.remove("hidden");
    $c("classroomRoomTitle").textContent=data.title;$c("classroomRoomCode").textContent=data.code;
    $c("classroomRole").textContent=isTeacher?"• معلم":"• دانش‌آموز";
    $c("classroomBoardPermission").textContent=isTeacher?"شما کنترل تخته را در اختیار دارید.":"فعلاً تخته فقط برای معلم فعال است.";
    document.querySelectorAll(".teacher-only").forEach(el=>el.classList.toggle("hidden",!isTeacher));
    $c("classroomLock").textContent=data.locked?"بازکردن ورود کلاس":"قفل ورود دانش‌آموزان";
    $c("classroomMemberCount").textContent=data.members.length;
    $c("classroomMembers").innerHTML=data.members.map(m=>'<li><span>'+safe(m.name)+'</span><small>'+(m.role==="teacher"?"معلم":"دانش‌آموز")+'</small>'+(isTeacher&&m.id!==myId?'<button type="button" data-remove-student="'+safe(m.id)+'">اخراج</button>':"")+'</li>').join("");
    strokes=data.strokes||[];drawBoard();
    $c("classroomChat").innerHTML=(data.messages||[]).map(msg=>'<p><b>'+safe(msg.name)+'</b><span>'+safe(msg.text)+'</span></p>').join("");
    $c("classroomChat").scrollTop=$c("classroomChat").scrollHeight;
  }
  function leave(){if(classCode)socket.emit("classroom-leave",{code:classCode});classCode=null;myId=null;isTeacher=false;$c("classroomWorkspace").classList.add("hidden");status("از کلاس خارج شدی.");}
  $c("createClassroom").addEventListener("click",()=>{const title=$c("classroomTitle").value.trim()||"کلاس بدون نام";socket.emit("classroom-create",{title},r=>{if(!r?.ok){status(r?.error||"ساخت کلاس انجام نشد.");return;}classCode=r.code;renderState(r.state);status("کلاس ساخته شد. کد را برای دانش‌آموزها بفرست.");});});
  $c("joinClassroom").addEventListener("click",()=>{const code=$c("classroomCode").value.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,5),name=$c("classroomStudentName").value.trim();if(code.length!==5||!name){status("کد پنج‌حرفی و نام دانش‌آموز را وارد کن.");return;}socket.emit("classroom-join",{code,name},r=>{if(!r?.ok){status(r?.error||"ورود به کلاس انجام نشد.");return;}classCode=code;renderState(r.state);status("با موفقیت وارد کلاس شدی.");});});
  $c("copyClassroomCode").addEventListener("click",async()=>{if(!classCode)return;try{await navigator.clipboard.writeText(classCode);status("کد کلاس کپی شد؛ برای دانش‌آموزها بفرست.");}catch{status("کد کلاس: "+classCode);}});
  $c("leaveClassroom").addEventListener("click",leave);
  $c("classroomLock").addEventListener("click",()=>socket.emit("classroom-lock",{code:classCode},r=>{if(!r?.ok)status(r?.error||"تغییر وضعیت ورود انجام نشد.");}));
  $c("classroomMembers").addEventListener("click",e=>{const b=e.target.closest("[data-remove-student]");if(b&&isTeacher)socket.emit("classroom-remove",{code:classCode,targetId:b.dataset.removeStudent},r=>{if(!r?.ok)status(r?.error||"اخراج انجام نشد.");});});
  $c("classroomChatForm").addEventListener("submit",e=>{e.preventDefault();const input=$c("classroomChatInput"),text=input.value.trim();if(!text||!classCode)return;socket.emit("classroom-chat",{code:classCode,text},r=>{if(!r?.ok)status(r?.error||"ارسال پیام انجام نشد.");});input.value="";});
  socket.on("classroom-state",data=>{if(classCode&&data.code===classCode)renderState(data);});
  socket.on("classroom-chat",msg=>{if(!classCode)return;const chat=$c("classroomChat"),p=document.createElement("p"),b=document.createElement("b"),span=document.createElement("span");b.textContent=msg.name;span.textContent=msg.text;p.append(b,span);chat.append(p);chat.scrollTop=chat.scrollHeight;});
  socket.on("classroom-board",data=>{if(!classCode||data.code!==classCode)return;strokes=data.strokes||[];drawBoard();});
  socket.on("classroom-removed",()=>{classCode=null;$c("classroomWorkspace").classList.add("hidden");status("معلم تو را از کلاس خارج کرد.");});
  window.addEventListener("resize",()=>{if(classCode)sizeBoard();});
  setTimeout(sizeBoard,100);
})();