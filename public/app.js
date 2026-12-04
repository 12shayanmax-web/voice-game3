const socket = io({
  transports: ["websocket", "polling"],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  timeout: 20000
});

const $ = id => document.getElementById(id);

let roomCode = null;
let selfId = null;
let leaderId = null;
let uploadToken = null;
let micStream = null;
let micOn = false;
let peers = new Map();
let members = [];
let musicState = null;
let sharedVolume = 0.7;
let personalVolume = 1;
let activeRoom = null;
let intentionalLeave = false;
let joining = false;

const audio = $("audio");

let rtcIceServers = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
];

const iceConfigReady = fetch("/api/ice-servers", { cache: "no-store" })
  .then(response => response.ok ? response.json() : null)
  .then(config => {
    if (Array.isArray(config?.iceServers) && config.iceServers.length) {
      rtcIceServers = config.iceServers;
    }
  })
  .catch(error => console.warn("Using default STUN servers:", error));

let toastTimer = null;
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2800);
}

function showError(id, message) {
  $(id).textContent = message || "";
}

function setBusy(isBusy) {
  joining = isBusy;
  $("createBtn").disabled = isBusy;
  $("joinBtn").disabled = isBusy;
  $("createBtn").textContent = isBusy ? "در حال اتصال..." : "＋ ساخت روم جدید";
  $("joinBtn").textContent = isBusy ? "..." : "ورود";
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function isLeader() {
  return selfId === leaderId;
}

function updateLeaderUI() {
  $("leaderMusicTools").classList.toggle("hidden", !isLeader());
  $("leaderTag").textContent = isLeader() ? "👑 کنترل دست توست" : "کنترل لیدر";
  $("sharedVolume").disabled = !isLeader();
  $("playBtn").disabled = !isLeader() || !musicState;
  $("seekBar").disabled = !isLeader() || !musicState;
}

function renderMembers() {
  $("members").replaceChildren();
  $("memberCount").textContent = `${members.length} نفر`;

  members.forEach(member => {
    const card = document.createElement("div");
    card.className = "member";

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = (member.name || "P").slice(0, 1).toUpperCase();

    const name = document.createElement("div");
    name.textContent = member.name || "Player";
    card.append(avatar, name);

    if (member.isLeader) {
      const tag = document.createElement("small");
      tag.textContent = "👑 لیدر";
      card.append(tag);
    }

    if (member.id === selfId) {
      const tag = document.createElement("small");
      tag.textContent = "شما";
      card.append(tag);
    }

    $("members").append(card);
  });

  updateLeaderUI();
}

function addMessage(name, messageText) {
  const empty = $("messages").querySelector(".empty-chat");
  if (empty) empty.remove();

  const item = document.createElement("div");
  item.className = "message";

  const who = document.createElement("b");
  who.textContent = name || "کاربر";

  const body = document.createElement("p");
  body.textContent = messageText;

  item.append(who, body);
  $("messages").append(item);
  $("messages").scrollTop = $("messages").scrollHeight;
}

function addLocalTracksToPeers() {
  if (!micStream) return;

  peers.forEach(pc => {
    const alreadyHasAudio = pc.getSenders().some(sender => sender.track?.kind === "audio");
    if (!alreadyHasAudio) {
      micStream.getAudioTracks().forEach(track => {
        const sender = pc.addTrack(track, micStream);
        tuneAudioSender(sender);
      });
    }
  });
}

function tuneAudioSender(sender) {
  try {
    const parameters = sender.getParameters();
    if (!parameters.encodings || parameters.encodings.length === 0) {
      parameters.encodings = [{}];
    }
    // A moderate Opus ceiling keeps voice clear without wasting bandwidth
    // on every peer connection in a 4-5 person mesh room.
    parameters.encodings[0].maxBitrate = 48000;
    if ("priority" in parameters.encodings[0]) {
      parameters.encodings[0].priority = "high";
    }
    sender.setParameters(parameters).catch(error => {
      console.debug("Audio sender tuning not supported:", error);
    });
  } catch (error) {
    console.debug("Audio sender tuning skipped:", error);
  }
}

async function prepareMicrophone() {
  if (micStream?.getAudioTracks().some(track => track.readyState === "live")) {
    return true;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    toast("برای استفاده از میکروفون، سایت باید با HTTPS باز شود.");
    return false;
  }

  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        // Avoid automatic gain pumping, which can raise room noise between words
        // or make speech sound uneven on some microphones.
        autoGainControl: { ideal: false },
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 },
        latency: { ideal: 0.03 }
      },
      video: false
    });

    const track = micStream.getAudioTracks()[0];
    if (track) {
      track.contentHint = "speech";
      micOn = track.enabled;
    } else {
      throw new Error("No audio track");
    }
    return true;
  } catch (error) {
    console.error("Microphone permission/setup:", error);
    micStream?.getTracks().forEach(track => track.stop());
    micStream = null;
    micOn = false;

    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      toast("اجازه میکروفون داده نشده؛ از تنظیمات مرورگر اجازه بده.");
    } else if (error.name === "NotFoundError") {
      toast("میکروفونی روی این دستگاه پیدا نشد.");
    } else {
      toast("میکروفون آماده نشد؛ دستگاه ورودی صدا را بررسی کن.");
    }
    return false;
  }
}

async function enterRoom(code) {
  $("home").classList.add("hidden");
  $("room").classList.remove("hidden");
  $("roomCodeLabel").textContent = code;
  $("micBtn").innerHTML = micOn
    ? "🎙️ <span>میکروفون روشن</span>"
    : "🔇 <span>میکروفون خاموش</span>";
  history.replaceState({}, "", `/?room=${encodeURIComponent(code)}`);
}

function closePeer(id) {
  const pc = peers.get(id);
  if (pc) {
    if (pc._voiceState?.disconnectTimer) {
      clearTimeout(pc._voiceState.disconnectTimer);
    }
    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.close();
    peers.delete(id);
  }
  document.getElementById("audio-" + id)?.remove();
}

function reconcilePeers() {
  if (!selfId) return;

  const currentIds = new Set(members.map(member => member.id).filter(id => id !== selfId));
  [...peers.keys()].forEach(id => {
    if (!currentIds.has(id)) closePeer(id);
  });

  // Exactly one side creates each connection. This avoids unnecessary
  // offer collisions while retaining the perfect-negotiation safety net.
  currentIds.forEach(id => {
    if (String(selfId).localeCompare(String(id)) > 0) {
      connectPeer(id);
    }
  });
}

function connectPeer(id) {
  if (!id || id === selfId || peers.has(id)) return peers.get(id);

  const pc = new RTCPeerConnection({
    iceServers: rtcIceServers,
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require"
  });

  const state = {
    polite: String(selfId).localeCompare(String(id)) > 0,
    makingOffer: false,
    ignoreOffer: false,
    settingRemoteAnswer: false,
    pendingCandidates: [],
    disconnectTimer: null,
    restartAttempts: 0
  };

  peers.set(id, pc);
  pc._voiceState = state;

  if (micStream) {
    micStream.getAudioTracks().forEach(track => {
      const sender = pc.addTrack(track, micStream);
      tuneAudioSender(sender);
    });
  }

  pc.onicecandidate = event => {
    if (event.candidate && socket.connected) {
      socket.emit("signal", {
        to: id,
        data: { candidate: event.candidate.toJSON?.() || event.candidate }
      });
    }
  };

  pc.onnegotiationneeded = async () => {
    try {
      state.makingOffer = true;
      await pc.setLocalDescription();
      if (socket.connected) {
        socket.emit("signal", {
          to: id,
          data: { description: pc.localDescription }
        });
      }
    } catch (error) {
      console.warn("WebRTC negotiation:", error);
    } finally {
      state.makingOffer = false;
    }
  };

  pc.ontrack = event => {
    let remote = document.getElementById("audio-" + id);
    if (!remote) {
      remote = document.createElement("audio");
      remote.id = "audio-" + id;
      remote.autoplay = true;
      remote.playsInline = true;
      remote.setAttribute("playsinline", "");
      remote.setAttribute("aria-label", "صدای عضو اتاق");
      document.body.append(remote);
    }

    const stream = event.streams?.[0];
    if (stream) {
      remote.srcObject = stream;
    } else {
      const current = remote.srcObject || new MediaStream();
      if (!current.getTracks().some(track => track.id === event.track.id)) {
        current.addTrack(event.track);
      }
      remote.srcObject = current;
    }

    remote.play().catch(() => {
      toast("برای شنیدن صدای اعضا، یک بار صفحه را لمس کن.");
    });
  };

  async function attemptIceRestart() {
    if (pc.signalingState === "closed" || !socket.connected) return;
    if (state.restartAttempts >= 3 || state.restartInProgress) {
      if (state.restartAttempts >= 3) {
        toast("اتصال یکی از اعضا برقرار نشد؛ لطفاً دوباره وارد روم شوید.");
      }
      return;
    }
    state.restartAttempts += 1;
    state.restartInProgress = true;
    try {
      pc.restartIce();
    } catch (error) {
      console.warn("ICE restart:", error);
    }
    setTimeout(() => { state.restartInProgress = false; }, 5000);
  }

  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
      state.restartAttempts = 0;
      state.restartInProgress = false;
      if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
      state.disconnectTimer = null;
    } else if (pc.iceConnectionState === "failed") {
      attemptIceRestart();
    } else if (pc.iceConnectionState === "disconnected" && !state.disconnectTimer) {
      state.disconnectTimer = setTimeout(() => {
        state.disconnectTimer = null;
        if (pc.iceConnectionState === "disconnected") attemptIceRestart();
      }, 7000);
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") {
      attemptIceRestart();
    }
  };

  return pc;
}

async function handleSignal({ from, data }) {
  const pc = connectPeer(from);
  if (!pc || !data) return;
  const state = pc._voiceState;

  try {
    if (data.description) {
      const description = data.description;
      const readyForOffer = !state.makingOffer &&
        (pc.signalingState === "stable" || state.settingRemoteAnswer);
      const offerCollision = description.type === "offer" && !readyForOffer;

      state.ignoreOffer = !state.polite && offerCollision;
      if (state.ignoreOffer) return;

      state.settingRemoteAnswer = description.type === "answer";
      await pc.setRemoteDescription(description);
      state.settingRemoteAnswer = false;

      while (state.pendingCandidates.length) {
        const candidate = state.pendingCandidates.shift();
        try {
          await pc.addIceCandidate(candidate);
        } catch (error) {
          if (!state.ignoreOffer) console.debug("Queued ICE candidate:", error);
        }
      }

      if (description.type === "offer") {
        await pc.setLocalDescription();
        if (socket.connected) {
          socket.emit("signal", {
            to: from,
            data: { description: pc.localDescription }
          });
        }
      }
    } else if (data.candidate) {
      if (!pc.remoteDescription) {
        if (state.pendingCandidates.length < 100) {
          state.pendingCandidates.push(data.candidate);
        }
      } else {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (error) {
          if (!state.ignoreOffer) throw error;
        }
      }
    }
  } catch (error) {
    state.settingRemoteAnswer = false;
    console.warn("WebRTC signaling:", error);
  }
}

socket.on("connect", async () => {
  const dot = $("connectionDot");
  if (dot) dot.className = "connected";
  if ($("connectionStatus")) $("connectionStatus").textContent = "متصل به سرور";
  if (activeRoom && !intentionalLeave) {
    await iceConfigReady;
    socket.emit("join-room", {
      code: activeRoom.code,
      name: activeRoom.name
    }, result => {
      if (!result?.ok) {
        toast(result?.error || "اتصال دوباره به روم انجام نشد.");
        activeRoom = null;
        roomCode = null;
        $("room").classList.add("hidden");
        $("home").classList.remove("hidden");
      } else {
        toast("اتصال دوباره برقرار شد.");
      }
    });
  }
});

socket.on("disconnect", reason => {
  const dot = $("connectionDot");
  if (dot) dot.className = "disconnected";
  if ($("connectionStatus")) $("connectionStatus").textContent = "اتصال قطع شد";
  if (!intentionalLeave && activeRoom) {
    [...peers.keys()].forEach(closePeer);
    selfId = null;
    leaderId = null;
    toast("ارتباط با سرور قطع شد؛ در حال تلاش برای اتصال دوباره...");
  }
  console.info("Socket disconnected:", reason);
});

socket.on("connect_error", error => {
  console.warn("Socket connection error:", error);
  if (activeRoom) toast("اتصال به سرور برقرار نشد؛ دوباره تلاش می‌کنیم.");
});

socket.on("room-joined", async ({ code, selfId: id, uploadToken: token }) => {
  selfId = id;
  roomCode = code;
  uploadToken = token;
  await enterRoom(code);
});

socket.on("room-state", state => {
  const previousLeader = leaderId;
  members = state.members || [];
  leaderId = state.leaderId;
  musicState = state.music || null;

  renderMembers();
  reconcilePeers();

  if (previousLeader && previousLeader !== leaderId) {
    toast("لیدر روم تغییر کرد.");
  }

  if (musicState?.url) {
    const expectedUrl = new URL(musicState.url, location.href).href;
    if (audio.src !== expectedUrl) loadMusic(musicState);
  }
});

socket.on("peer-left", ({ id }) => closePeer(id));
socket.on("signal", handleSignal);
socket.on("chat-message", message => addMessage(message.name, message.text));
socket.on("chat-warning", data => toast(data.message || "کمی آهسته‌تر پیام بده."));
socket.on("music-loaded", music => {
  loadMusic(music);
  toast("آهنگ جدید برای همه آماده شد.");
});
socket.on("music-state", state => applyMusicState(state));
socket.on("leader-changed", () => toast("تو لیدر جدید روم شدی!"));

function loadMusic(music) {
  musicState = music;
  audio.src = music.url;
  $("trackName").textContent = music.name || "آهنگ اتاق";
  $("musicStatus").textContent = "آهنگ برای همه اعضا بارگذاری شد";
  audio.volume = sharedVolume * personalVolume;
  audio.load();
  updateLeaderUI();
}

function applyMusicState(state) {
  musicState = state;

  if (typeof state.volume === "number") {
    sharedVolume = state.volume;
    $("sharedVolume").value = String(Math.round(sharedVolume * 100));
    audio.volume = sharedVolume * personalVolume;
  }

  if (!audio.src && state.url) loadMusic(state);

  const target = Math.max(0, Number(state.position) || 0) +
    (state.playing ? Math.max(0, (Date.now() - Number(state.updatedAt || Date.now())) / 1000) : 0);

  const sync = () => {
    if (Number.isFinite(audio.duration) &&
        Math.abs(audio.currentTime - target) > 1.0) {
      audio.currentTime = Math.min(target, audio.duration || target);
    }

    if (state.playing) {
      audio.play().catch(() => {
        $("musicStatus").textContent = "برای پخش آهنگ، یک بار صفحه را لمس کن.";
      });
    } else {
      audio.pause();
    }
  };

  if (audio.readyState >= 1) {
    sync();
  } else {
    audio.addEventListener("loadedmetadata", sync, { once: true });
  }

  $("playBtn").textContent = state.playing ? "Ⅱ" : "▶";
  updateLeaderUI();
}

function sendMusic(action, position = audio.currentTime || 0) {
  if (!isLeader() || !musicState) return;
  socket.emit("music-control", { action, position });
}

async function startRoom(action) {
  if (joining) return;
  showError("homeError", "");
  setBusy(true);

  try {
    const microphoneReady = await prepareMicrophone();
    if (!microphoneReady) return;

    await iceConfigReady;
    if (!socket.connected) {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("اتصال به سرور زمان‌بر شد.")), 15000);
        socket.once("connect", () => {
          clearTimeout(timeout);
          resolve();
        });
        socket.connect();
      });
    }

    const name = $("username").value.trim() || "Player";
    const payload = action === "create"
      ? { name }
      : { code: $("roomCode").value.trim().toUpperCase(), name };

    if (action === "join" && !payload.code) {
      showError("homeError", "کد روم را وارد کن.");
      return;
    }

    const eventName = action === "create" ? "create-room" : "join-room";
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("پاسخی از سرور دریافت نشد؛ دوباره تلاش کن.")), 15000);
      socket.emit(eventName, payload, response => {
        clearTimeout(timeout);
        resolve(response);
      });
    });

    if (!result?.ok) {
      showError("homeError", result?.error || "اتصال به روم انجام نشد.");
      return;
    }

    activeRoom = { code: result.code, name };
  } catch (error) {
    showError("homeError", error.message || "اتصال انجام نشد.");
  } finally {
    setBusy(false);
  }
}

$("createBtn").onclick = () => startRoom("create");
$("joinBtn").onclick = () => startRoom("join");

$("roomCode").addEventListener("input", () => {
  $("roomCode").value = $("roomCode").value.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, "").slice(0, 5);
});
$("roomCode").addEventListener("keydown", event => {
  if (event.key === "Enter") $("joinBtn").click();
});

$("copyInvite").onclick = async () => {
  const link = `${location.origin}/?room=${encodeURIComponent(roomCode)}`;
  try {
    await navigator.clipboard.writeText(link);
    toast("لینک دعوت کپی شد.");
  } catch {
    prompt("این لینک را کپی کن:", link);
  }
};

$("micBtn").onclick = async () => {
  if (!micStream) {
    const ready = await prepareMicrophone();
    if (!ready) return;
    addLocalTracksToPeers();
  } else {
    micOn = !micOn;
    micStream.getAudioTracks().forEach(track => { track.enabled = micOn; });
  }

  $("micBtn").innerHTML = micOn
    ? "🎙️ <span>میکروفون روشن</span>"
    : "🔇 <span>میکروفون خاموش</span>";
};

function cleanupLocalMedia() {
  [...peers.keys()].forEach(closePeer);
  peers.clear();

  if (micStream) {
    micStream.getTracks().forEach(track => track.stop());
    micStream = null;
  }

  micOn = false;
  uploadToken = null;
}

$("leaveBtn").onclick = () => {
  intentionalLeave = true;
  activeRoom = null;
  socket.emit("leave-room");
  cleanupLocalMedia();
  socket.disconnect();
  location.href = "/";
};

$("chatForm").onsubmit = event => {
  event.preventDefault();
  const messageText = $("chatInput").value.trim();
  if (!messageText) return;
  socket.emit("chat-message", { text: messageText });
  $("chatInput").value = "";
};

$("musicFile").onchange = async event => {
  const file = event.target.files?.[0];
  if (!file) return;

  showError("musicError", "");
  if (!file.name.toLowerCase().endsWith(".mp3")) {
    showError("musicError", "فقط فایل MP3 انتخاب کن.");
    event.target.value = "";
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showError("musicError", "حجم فایل باید حداکثر ۲۰ مگابایت باشد.");
    event.target.value = "";
    return;
  }

  const form = new FormData();
  form.append("music", file);

  try {
    const response = await fetch(`/api/music/${encodeURIComponent(roomCode)}`, {
      method: "POST",
      headers: {
        "x-socket-id": selfId,
        "x-upload-token": uploadToken
      },
      body: form
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "آپلود ناموفق بود.");

    toast("آهنگ آپلود شد.");
    loadMusic(data.music);
  } catch (error) {
    showError("musicError", error.message || "آپلود ناموفق بود.");
  } finally {
    event.target.value = "";
  }
};

$("playBtn").onclick = () => sendMusic(audio.paused ? "play" : "pause");

$("seekBar").onchange = () => {
  if (!isLeader() || !musicState || !Number.isFinite(audio.duration)) return;
  const target = (Number($("seekBar").value) / 100) * audio.duration;
  audio.currentTime = target;
  sendMusic("seek", target);
};

$("sharedVolume").oninput = event => {
  if (!isLeader()) return;
  sharedVolume = Number(event.target.value) / 100;
  audio.volume = sharedVolume * personalVolume;
};

$("sharedVolume").onchange = event => {
  if (isLeader() && musicState) {
    socket.emit("music-control", {
      action: "volume",
      position: audio.currentTime,
      volume: Number(event.target.value) / 100
    });
  }
};

$("personalVolume").oninput = event => {
  personalVolume = Number(event.target.value) / 100;
  audio.volume = sharedVolume * personalVolume;
};

audio.ontimeupdate = () => {
  if (!Number.isFinite(audio.duration)) return;
  $("seekBar").value = audio.duration
    ? String(audio.currentTime / audio.duration * 100)
    : "0";
  $("currentTime").textContent = formatTime(audio.currentTime);
  $("duration").textContent = formatTime(audio.duration);
};

audio.onended = () => {
  if (isLeader()) sendMusic("pause", audio.currentTime);
};

document.addEventListener("pointerdown", () => {
  document.querySelectorAll('audio[id^="audio-"]').forEach(remote => {
    remote.play().catch(() => {});
  });
}, { passive: true });

const params = new URLSearchParams(location.search);
if (params.get("room")) {
  $("roomCode").value = params.get("room").toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, "").slice(0, 5);
}


// Suggestion form: server-side limits, honeypot and duplicate checks prevent spam.
const suggestionForm = $("suggestionForm");
if (suggestionForm) {
  suggestionForm.addEventListener("submit", async event => {
    event.preventDefault();
    const field = $("suggestionInput");
    const status = $("suggestionStatus");
    const message = field.value.trim();
    if (message.length < 5) {
      status.textContent = "لطفاً پیشنهادت رو کمی کامل‌تر بنویس.";
      status.style.color = "#ff91a1";
      return;
    }

    const submit = suggestionForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    status.textContent = "در حال ارسال...";
    status.style.color = "";
    try {
      const response = await fetch("/api/suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, website: $("suggestionWebsite")?.value || "" })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "ارسال پیشنهاد انجام نشد.");
      field.value = "";
      status.textContent = "ممنون! پیشنهادت ثبت شد. 🌟";
      status.style.color = "#55dfbd";
    } catch (error) {
      status.textContent = error.message || "مشکلی در ارسال پیش آمد.";
      status.style.color = "#ff91a1";
    } finally {
      submit.disabled = false;
    }
  });
}

// Admin code is kept only in this page's memory and is checked by the server.
const adminToggle = $("suggestionAdminToggle");
const adminPanel = $("suggestionAdmin");
const adminCodeInput = $("suggestionAdminCode");
const adminStatus = $("suggestionAdminStatus");
const suggestionList = $("suggestionList");
let suggestionAdminCode = "";

if (adminToggle && adminPanel) {
  adminToggle.addEventListener("click", () => adminPanel.classList.toggle("hidden"));
}

async function loadAdminSuggestions() {
  suggestionAdminCode = adminCodeInput?.value || "";
  if (!suggestionAdminCode) {
    adminStatus.textContent = "اول کد مدیریت را وارد کن.";
    adminStatus.style.color = "#ff91a1";
    return;
  }
  adminStatus.textContent = "در حال دریافت پیشنهادها...";
  adminStatus.style.color = "";
  suggestionList.replaceChildren();
  try {
    const response = await fetch("/api/admin/suggestions", {
      headers: { "x-admin-code": suggestionAdminCode },
      cache: "no-store"
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "دریافت پیشنهادها ناموفق بود.");
    adminStatus.textContent = result.suggestions.length
      ? `${result.suggestions.length} پیشنهاد اخیر`
      : "هنوز پیشنهادی ثبت نشده است.";
    adminStatus.style.color = "#55dfbd";

    result.suggestions.forEach(item => {
      const card = document.createElement("article");
      card.className = "suggestion-admin-item";
      const message = document.createElement("p");
      message.textContent = item.message;
      const date = document.createElement("small");
      date.textContent = new Date(item.created_at).toLocaleString("fa-IR");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "admin-delete";
      remove.textContent = "حذف پیشنهاد";
      remove.addEventListener("click", async () => {
        if (!confirm("این پیشنهاد حذف شود؟")) return;
        remove.disabled = true;
        try {
          const deleted = await fetch(`/api/admin/suggestions/${encodeURIComponent(item.id)}`, {
            method: "DELETE",
            headers: { "x-admin-code": suggestionAdminCode }
          });
          const outcome = await deleted.json();
          if (!deleted.ok) throw new Error(outcome.error || "حذف انجام نشد.");
          card.remove();
          adminStatus.textContent = "پیشنهاد حذف شد.";
          if (!suggestionList.children.length) adminStatus.textContent = "همه پیشنهادها حذف شدند.";
        } catch (error) {
          remove.disabled = false;
          adminStatus.textContent = error.message;
          adminStatus.style.color = "#ff91a1";
        }
      });
      card.append(message, date, remove);
      suggestionList.append(card);
    });
  } catch (error) {
    adminStatus.textContent = error.message || "خطا در دریافت پیشنهادها.";
    adminStatus.style.color = "#ff91a1";
  }
}

$("loadSuggestionsBtn")?.addEventListener("click", loadAdminSuggestions);
adminCodeInput?.addEventListener("keydown", event => {
  if (event.key === "Enter") loadAdminSuggestions();
});

if (socket.connected) {
  const dot = $("connectionDot");
  if (dot) dot.className = "connected";
  if ($("connectionStatus")) $("connectionStatus").textContent = "متصل به سرور";
}
