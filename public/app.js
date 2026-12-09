const socket = io({
  transports: ["websocket", "polling"],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  timeout: 20000
});

const $ = id => document.getElementById(id);

/* Voice Game redesigned app navigation */
function setupAppNavigation() {
  const root = $("home");
  if (!root || $("appNavigation")) return;
  root.className = "app-pages";
  const makePage = (id, label) => {
    const page = document.createElement("section");
    page.id = "page-" + id;
    page.className = "app-page" + (id === "home" ? "" : " hidden");
    page.dataset.page = id;
    page.setAttribute("aria-label", label);
    root.append(page);
    return page;
  };
  const homePage = makePage("home", "خانه");
  const roomsPage = makePage("rooms", "روم‌ها");
  const createPage = makePage("create", "ساخت روم");
  const profilePage = makePage("profile", "پروفایل");
  const authPage = makePage("auth", "ورود و ثبت‌نام");
  const classroomPage = makePage("classroom", "کلاس تدریس");
  classroomPage.innerHTML = `<div class="page-intro"><span class="eyebrow">VIRTUAL CLASSROOM</span><h1>کلاس تدریس</h1><p>فضای آموزشی مستقل برای معلم و دانش‌آموزها.</p></div><section class="classroom-entry-grid"><article class="classroom-entry-card"><span class="classroom-entry-icon">🎓</span><h2>ایجاد کلاس جدید</h2><p>معلم کلاس را می‌سازد و کد ورود مخصوص دانش‌آموزها را دریافت می‌کند.</p><label for="classroomTitle">نام کلاس</label><input id="classroomTitle" maxlength="60" placeholder="مثلاً علوم هشتم"><button id="createClassroom" class="primary" type="button">ساخت کلاس و دریافت کد</button></article><article class="classroom-entry-card"><span class="classroom-entry-icon">📚</span><h2>ورود دانش‌آموز</h2><p>بدون ثبت‌نام؛ فقط کد کلاس و نامی که معلم بتواند تشخیص دهد.</p><label for="classroomCode">کد کلاس</label><input id="classroomCode" maxlength="5" autocomplete="off" placeholder="کد ۵ حرفی"><label for="classroomStudentName">نام دانش‌آموز</label><input id="classroomStudentName" maxlength="24" autocomplete="name" placeholder="نام و نام خانوادگی"><button id="joinClassroom" class="secondary" type="button">ورود به کلاس</button></article></section><p id="classroomEntryStatus" class="classroom-status" role="status" aria-live="polite"></p><section id="classroomWorkspace" class="classroom-workspace hidden"><header class="classroom-room-head"><div><span class="eyebrow">LIVE CLASS</span><h2 id="classroomRoomTitle">کلاس</h2><p>کد ورود: <b id="classroomRoomCode"></b> <span id="classroomRole"></span></p></div><div class="classroom-head-actions"><button id="copyClassroomCode" class="secondary" type="button">کپی کد کلاس</button><button id="leaveClassroom" class="secondary" type="button">خروج از کلاس</button></div></header><div class="classroom-main-grid"><section class="classroom-board-panel"><div class="classroom-panel-head"><div><h3>تخته کلاس</h3><small id="classroomBoardPermission">تخته مشترک کلاس</small></div><div class="classroom-board-tools"><button id="classroomPen" class="secondary active" type="button">قلم</button><button id="classroomEraser" class="secondary" type="button">پاک‌کن</button><button id="classroomClearBoard" class="secondary teacher-only hidden" type="button">پاک‌کردن تخته</button></div></div><div class="classroom-board-wrap"><canvas id="classroomBoard" aria-label="تخته نوشتاری کلاس"></canvas></div></section><aside class="classroom-side"><section class="classroom-panel"><h3>حاضران <span id="classroomMemberCount">0</span></h3><ul id="classroomMembers" class="classroom-members"></ul><button id="classroomLock" class="secondary teacher-only hidden" type="button">قفل ورود دانش‌آموزان</button></section><section class="classroom-panel"><h3>گفت‌وگوی کلاس</h3><div id="classroomChat" class="classroom-chat" aria-live="polite"></div><form id="classroomChatForm" class="classroom-chat-form"><input id="classroomChatInput" maxlength="500" placeholder="پیام کلاس..." autocomplete="off"><button class="primary" type="submit">ارسال</button></form></section></aside></div></section>`;

  homePage.insertAdjacentHTML("afterbegin", "<section class=\"classroom-home-banner\" role=\"region\" aria-label=\"ورود به کلاس تدریس\"><div class=\"classroom-banner-copy\"><span class=\"classroom-banner-kicker\">VIRTUAL CLASSROOM</span><h2>کلاس تدریس</h2><p>کلاس آنلاین بساز، درس بده و دانش‌آموزها را فقط با یک کد دعوت کن.</p><div class=\"classroom-banner-points\"><span>✓ ورود بدون ثبت‌نام</span><span>✓ تخته مشترک</span><span>✓ مدیریت کلاس توسط معلم</span></div></div><button type=\"button\" class=\"classroom-banner-button\" data-go-page=\"classroom\">ورود به کلاس تدریس <span>←</span></button><div class=\"classroom-banner-art\" aria-hidden=\"true\">🎓</div></section>");
  const hero = root.querySelector(".hero-copy");
  const joinCard = root.querySelector(".join-card");
  const joinSplit = root.querySelector(".split");
  const joinRow = root.querySelector(".join-row");
  const publicRooms = root.querySelector(".public-rooms-panel");
  const community = root.querySelector(".suggestion-card");
  const adminSuggestions = root.querySelector(".suggestion-admin-wrap");
  const accountAdmin = $("accountAdminPanel");
  const footnote = root.querySelector(".home-footnote");
  const accountPanel = $("accountPanel");
  const signedIn = $("accountSignedIn");

  if (hero) homePage.append(hero);
  homePage.insertAdjacentHTML("beforeend", `
    <section class="welcome-actions">
      <div class="welcome-copy"><span class="eyebrow">YOUR NEXT HANGOUT STARTS HERE</span><h2>می‌خوای شروع کنی؟</h2><p>برای ساختن یک دورهمی، اول وارد حساب شو یا در چند قدم حساب خودت رو بساز.</p></div>
      <div class="welcome-buttons"><button class="primary welcome-register" type="button" data-auth-mode="register">ثبت‌نام <span>←</span></button><button class="secondary welcome-login" type="button" data-auth-mode="login">اکانت داری؟ ورود</button></div>
    </section>
    <section class="feature-story"><div class="feature-story-heading"><span class="eyebrow">A BETTER WAY TO HANG OUT</span><h2>همه‌چیز برای یک دورهمی خوب، یک‌جا جمع شده.</h2><p>نه پیچیده، نه شلوغ؛ فقط دوستات، صدای شفاف و سرگرمی مشترک.</p></div><div class="feature-story-grid"><article><span>01</span><b>گفت‌وگوی صوتی زنده</b><p>با دوستات حرف بزن و در لحظه کنار هم باش.</p></article><article><span>02</span><b>موسیقی مشترک</b><p>آهنگ گوش بدین و کنترل پخش دست لیدر روم باشه.</p></article><article><span>03</span><b>چت و دعوت دوستان</b><p>پیام بده، لینک دعوت بساز و جمع خودتون رو شکل بدین.</p></article></div></section>
  `);
  if (community) homePage.append(community);
  if (adminSuggestions) homePage.append(adminSuggestions);
  if (footnote) homePage.append(footnote);

  const authHeading = document.createElement("div");
  authHeading.className = "page-intro";
  authHeading.innerHTML = '<span class="eyebrow">YOUR ACCOUNT</span><h1>خوش اومدی به جمع ما.</h1><p>برای ادامه، ورود کن یا حساب جدیدت رو بساز. قدم‌به‌قدم همراهت هستیم.</p>';
  authPage.append(authHeading);
  if (accountPanel) authPage.append(accountPanel);

  const createIntro = document.createElement("div");
  createIntro.className = "page-intro";
  createIntro.innerHTML = '<span class="eyebrow">MAKE IT YOUR ROOM</span><h1>دورهمی خودت رو بساز.</h1><p>اسم اتاق رو انتخاب کن، تنظیمات رو بررسی کن و آماده شو.</p>';
  createPage.append(createIntro);
  const createCard = document.createElement("div");
  createCard.className = "page-card create-room-card";
  createCard.innerHTML = '<div class="page-card-heading"><span class="page-card-icon">＋</span><div><h2>تنظیمات اتاق</h2><p>اطلاعات اولیه روم رو وارد کن.</p></div></div>';
  createPage.append(createCard);
  if (joinCard) {
    const fields = [
      joinCard.querySelector('label[for="username"]'), $("username"),
      joinCard.querySelector('label[for="roomName"]'), $("roomName"),
      joinCard.querySelector(".public-room-toggle"),
      joinCard.querySelector(".room-privacy-note"),
      $("createBtn"), joinCard.querySelector(".capacity-note"), $("homeError")
    ];
    fields.forEach(node => { if (node) createCard.append(node); });
    joinCard.remove();
  }

  const roomsIntro = document.createElement("div");
  roomsIntro.className = "page-intro";
  roomsIntro.innerHTML = '<span class="eyebrow">FIND YOUR PEOPLE</span><h1>یه روم خوب منتظرته.</h1><p>اتاق‌های عمومی رو ببین یا با کد دعوت مستقیم وارد شو.</p>';
  roomsPage.append(roomsIntro);
  if (publicRooms) roomsPage.append(publicRooms);
  const joinByCode = document.createElement("section");
  joinByCode.className = "page-card join-by-code";
  joinByCode.innerHTML = '<div class="page-card-heading"><span class="page-card-icon">⌁</span><div><h2>ورود با کد دعوت</h2><p>کد پنج‌رقمی روم رو از دوستت بگیر.</p></div></div>';
  const split = joinSplit;
  if (split) joinByCode.append(split);
  if (joinRow) joinByCode.append(joinRow);
  roomsPage.append(joinByCode);

  const profileIntro = document.createElement("div");
  profileIntro.className = "page-intro";
  profileIntro.innerHTML = '<span class="eyebrow">YOUR SPACE</span><h1>پروفایل تو.</h1><p>حساب و تنظیمات مربوط به خودت رو اینجا مدیریت کن.</p>';
  profilePage.append(profileIntro);
  const profileCard = document.createElement("div");
  profileCard.className = "page-card profile-card";
  profileCard.innerHTML = '<div class="page-card-heading"><span class="page-card-icon">♙</span><div><h2>حساب کاربری</h2><p>وضعیت حساب و اطلاعاتت.</p></div></div>';
  if (signedIn) profileCard.append(signedIn);
  profilePage.append(profileCard);
  profilePage.insertAdjacentHTML("beforeend", '<div id="profileGuestPrompt" class="page-card profile-guest-prompt hidden"><h2>هنوز وارد حساب نشدی.</h2><p>برای استفاده از روم‌ها و امکانات سایت، اول وارد شو.</p><div class="welcome-buttons"><button class="primary" type="button" data-auth-mode="register">ساخت حساب</button><button class="secondary" type="button" data-auth-mode="login">ورود</button></div></div>');
  if (accountAdmin) profilePage.append(accountAdmin);

  const nav = document.createElement("nav");
  nav.id = "appNavigation";
  nav.className = "app-navigation";
  nav.setAttribute("aria-label", "ناوبری اصلی");
  nav.innerHTML = '<button type="button" data-go-page="home" class="active"><span>⌂</span><small>خانه</small></button><button type="button" data-go-page="classroom"><span>🎓</span><small>کلاس</small></button><button type="button" data-go-page="rooms"><span>◉</span><small>روم‌ها</small></button><button type="button" data-go-page="create"><span>＋</span><small>ساخت روم</small></button><button type="button" data-go-page="profile"><span>♙</span><small>پروفایل</small></button>';
  root.after(nav);

  window.showVoiceGamePage = function(page) {
    const allowed = ["home", "rooms", "create", "profile", "auth", "classroom"];
    if (!allowed.includes(page)) page = "home";
    root.querySelectorAll(".app-page").forEach(node => node.classList.toggle("hidden", node.dataset.page !== page));
    nav.querySelectorAll("[data-go-page]").forEach(button => button.classList.toggle("active", button.dataset.goPage === page));
    nav.classList.remove("hidden");
    if (page === "profile") $("profileGuestPrompt")?.classList.toggle("hidden", !!currentAccount);
    window.scrollTo({ top: 0, behavior: "auto" });
  };
  homePage.addEventListener("click", event => { const button = event.target.closest("[data-go-page]"); if (button) window.showVoiceGamePage(button.dataset.goPage); });
  nav.addEventListener("click", event => {
    const button = event.target.closest("[data-go-page]");
    if (button) window.showVoiceGamePage(button.dataset.goPage);
  });
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-auth-mode]");
    if (!button) return;
    setAccountMode(button.dataset.authMode);
    window.showVoiceGamePage("auth");
    $("accountUsername")?.focus({ preventScroll: true });
  });
  window.showVoiceGamePage("home");
}
setupAppNavigation();


let roomCode = null;
let selfId = null;
let leaderId = null;
let uploadToken = null;
let micStream = null;
let micOn = false;
let cameraStream = null;
let screenStream = null;
let videoCallsEnabled = true;
let currentFacingMode = "user";
const remoteMediaStreams = new Map();
let peers = new Map();
let members = [];
let musicState = null;
let sharedVolume = 0.7;
let personalVolume = 1;
let activeRoom = null;
let intentionalLeave = false;
let joining = false;
let pendingRoomRequests = new Map();
let publicRoomsRefreshBusy = false;

let micLocked = false;
const deafenedMemberIds = new Set();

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

let accountMode = "register";
let currentAccount = null;
const inviteParams = new URLSearchParams(location.search);
let pendingInviteCode = (inviteParams.get("room") || "").toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, "").slice(0, 5);
let inviteAutoJoinStarted = false;

function maybeAutoJoinInvite() {
  if (!pendingInviteCode || !currentAccount || inviteAutoJoinStarted) return;
  inviteAutoJoinStarted = true;
  $("roomCode").value = pendingInviteCode;
  showError("homeError", "");
  const enterFromInvite = () => {
    if (!currentAccount) return;
    startRoom("join");
  };
  if (socket.connected) enterFromInvite();
  else socket.once("connect", enterFromInvite);
}

let accountWizardStep = 1;

function updateAccountWizard() {
  const total = accountMode === "register" ? 3 : 2;
  accountWizardStep = Math.max(1, Math.min(accountWizardStep, total));
  document.querySelectorAll("[data-register-step], [data-login-step]").forEach(node => {
    const stepValue = accountMode === "register" ? node.dataset.registerStep : node.dataset.loginStep;
    node.classList.toggle("hidden", !stepValue || Number(stepValue) !== accountWizardStep);
  });
  $("accountWizardLabel").textContent = `مرحله ${accountWizardStep} از ${total}`;
  $("accountWizardProgress").style.setProperty("--wizard-progress", `${(accountWizardStep / total) * 100}%`);
  $("accountStepBack").classList.toggle("hidden", accountWizardStep === 1);
  $("accountStepNext").classList.toggle("hidden", accountWizardStep === total);
  $("accountSubmit").classList.toggle("hidden", accountWizardStep !== total);
  $("accountSubmit").textContent = accountMode === "register" ? "ساخت حساب و ورود" : "ورود به حساب";
}

function setAccountMode(mode) {
  accountMode = mode === "login" ? "login" : "register";
  accountWizardStep = 1;
  $("showRegister").classList.toggle("active", accountMode === "register");
  $("showLogin").classList.toggle("active", accountMode === "login");
  $("accountPassword").autocomplete = accountMode === "register" ? "new-password" : "current-password";
  $("accountError").textContent = "";
  document.querySelectorAll(".account-field-error").forEach(node => { node.textContent = ""; });
  if (accountMode === "register") {
    let seen = false;
    try { seen = localStorage.getItem("vg-register-notice-v1") === "1"; } catch {}
    $("registerNotice").classList.toggle("hidden", seen);
    if (!seen) {
      try { localStorage.setItem("vg-register-notice-v1", "1"); } catch {}
    }
  } else {
    $("registerNotice").classList.add("hidden");
  }
  updateAccountWizard();
}

function setAccountFieldError(id, message) {
  const node = $(id);
  if (node) node.textContent = message || "";
}

function validateAccountWizardStep() {
  document.querySelectorAll(".account-field-error").forEach(node => { node.textContent = ""; });
  $("accountError").textContent = "";
  const email = $("accountEmail").value.trim();
  const password = $("accountPassword").value;
  const username = $("accountUsername").value.trim();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;

  if (accountMode === "register" && accountWizardStep === 1) {
    if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(username)) {
      setAccountFieldError("accountUsernameError", "نام کاربری باید ۳ تا ۲۴ نویسه و بدون فاصله باشد.");
      $("accountUsername").focus();
      return false;
    }
    return true;
  }
  if ((accountMode === "register" && accountWizardStep === 2) ||
      (accountMode === "login" && accountWizardStep === 1)) {
    if (!validEmail) {
      setAccountFieldError("accountEmailError", "یک ایمیل معتبر وارد کن.");
      $("accountEmail").focus();
      return false;
    }
    if (accountMode === "register") {
      if (password.length < 8 || password.length > 128) {
        setAccountFieldError("accountPasswordError", "رمز عبور باید حداقل ۸ و حداکثر ۱۲۸ نویسه باشد.");
        $("accountPassword").focus();
        return false;
      }
    }
    return true;
  }
  if (accountMode === "login" && accountWizardStep === 2) {
    if (!password || password.length > 128) {
      setAccountFieldError("accountPasswordError", "رمز عبورت را وارد کن.");
      $("accountPassword").focus();
      return false;
    }
  }
  return true;
}

function updateAccountReview() {
  $("accountReviewUsername").textContent = $("accountUsername").value.trim();
  $("accountReviewEmail").textContent = $("accountEmail").value.trim();
  const selectedAvatar = document.querySelector('input[name="accountAvatar"]:checked');
  $("accountReviewAvatar").textContent = selectedAvatar?.closest("label")?.querySelector("span")?.textContent || "گربه";
  $("accountReviewOwner").textContent = $("ownerActivationCode").value ? "درخواست فعال‌سازی مدیریت وارد شده" : "حساب کاربری عادی";
}

$("accountStepNext").addEventListener("click", () => {
  if (!validateAccountWizardStep()) return;
  if (accountMode === "register" && accountWizardStep === 2) updateAccountReview();
  accountWizardStep += 1;
  updateAccountWizard();
});
$("accountStepBack").addEventListener("click", () => {
  accountWizardStep = Math.max(1, accountWizardStep - 1);
  updateAccountWizard();
});
function renderAccount(account) {
  const previousAccountId = currentAccount?.user?.id || "";
  currentAccount = account?.authenticated ? account : null;
  $("accountGuest").classList.toggle("hidden", !!currentAccount);
  $("accountSignedIn").classList.toggle("hidden", !currentAccount);
  if (currentAccount) {
    const username = currentAccount.profile?.username || "";
    $("accountGreeting").textContent = username;
    $("accountEmailLabel").textContent = currentAccount.user?.email || "";
    $("accountAvatar").src = "/avatars/" + (["avatar_01", "avatar_02", "avatar_03", "avatar_04"].includes(currentAccount.profile?.avatar) ? currentAccount.profile.avatar : "avatar_01") + ".svg";
    $("accountAdminBadge").classList.toggle("hidden", !currentAccount.isAdmin);
    $("accountAdminPanel").classList.toggle("hidden", !currentAccount.isAdmin);
    if (currentAccount.isAdmin) loadAccountUsers();
    $("username").value = username;
    $("username").readOnly = true;
    $("username").title = "نام نمایشی از پروفایل حساب کاربری گرفته می‌شود.";
  } else {
    $("accountAdminBadge").classList.add("hidden");
    $("accountAdminPanel").classList.add("hidden");
    $("username").readOnly = false;
    $("username").removeAttribute("title");
  }

  const communityName = $("suggestionName");
  if (communityName) {
    communityName.readOnly = !!currentAccount;
    communityName.placeholder = currentAccount ? "نام کاربری حساب" : "ابتدا وارد حساب شو";
    communityName.value = currentAccount ? (currentAccount.profile?.username || "") : "";
    communityName.title = currentAccount ? "نام حساب تأییدشده قابل تغییر نیست." : "";
  }
  if (suggestionForm) {
    const submitButton = suggestionForm.querySelector('button[type="submit"]');
    const blocked = !currentAccount || !suggestionChatEnabled;
    if (submitButton) submitButton.disabled = blocked;
    $("suggestionInput").disabled = blocked;
    if (communityName) communityName.disabled = !currentAccount;
    if (!currentAccount) {
      suggestionStatus.textContent = "برای ثبت پیشنهاد، ابتدا وارد حساب کاربری‌ات شو یا ثبت‌نام کن.";
      suggestionStatus.style.color = "#ffb86b";
    } else if (!suggestionChatEnabled) {
      suggestionStatus.textContent = "ارسال پیشنهاد فعلاً توسط مدیر بسته شده است.";
    } else {
      suggestionStatus.textContent = "حساب شما آماده ثبت پیشنهاد است.";
      suggestionStatus.style.color = "";
    }
  }

  const nextAccountId = currentAccount?.user?.id || "";
  if (previousAccountId !== nextAccountId && socket.connected) {
    // Reconnect so Socket.IO receives the latest same-origin session cookie.
    socket.disconnect();
    socket.connect();
  }
  if (currentAccount?.isAdmin) {
    if (adminToggle) adminToggle.classList.remove("hidden");
    if (adminPanel) adminPanel.classList.remove("hidden");
    loadAdminSuggestions();
  } else {
    if (adminToggle) adminToggle.classList.add("hidden");
    if (adminPanel) adminPanel.classList.add("hidden");
  }
  if (currentAccount) maybeAutoJoinInvite();
}

async function loadCurrentAccount() {
  try {
    const response = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (data.unavailable) $("accountError").textContent = (data.heading || "خطا در اتصال به دیتابیس! 😂") + "\n" + (data.error || "");
      return;
    }
    if (data.authenticated) renderAccount(data);
    else if (pendingInviteCode) {
      window.showVoiceGamePage?.("auth");
      $("accountError").textContent = "برای ورود از طریق لینک دعوت، ابتدا ثبت‌نام کن یا وارد حساب کاربری‌ات شو؛ بعد مستقیم وارد همین روم می‌شوی.";
      $("roomCode").value = pendingInviteCode;
    }
  } catch (error) {
    console.warn("Account session could not be restored:", error);
  }
}

$("showRegister").addEventListener("click", () => setAccountMode("register"));
$("showLogin").addEventListener("click", () => setAccountMode("login"));

$("accountForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (accountWizardStep !== (accountMode === "register" ? 3 : 2)) return;
  if (!validateAccountWizardStep()) return;
  const submit = $("accountSubmit");
  const email = $("accountEmail").value.trim();
  const password = $("accountPassword").value;
  const username = $("accountUsername").value.trim();
  submit.disabled = true;
  submit.textContent = accountMode === "register" ? "در حال ساخت حساب..." : "در حال ورود...";
  $("accountError").textContent = "";
  try {
    const response = await fetch("/api/auth/" + (accountMode === "register" ? "register" : "login"), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email, password, username,
        avatar: document.querySelector('input[name="accountAvatar"]:checked')?.value || "avatar_01",
        ownerActivationCode: accountMode === "register" ? $("ownerActivationCode").value : ""
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data.heading ? data.heading + "\\n" + (data.error || "") : (data.error || "عملیات حساب کاربری انجام نشد.");
      $("accountError").textContent = message;
      return;
    }
    renderAccount(data.account);
    $("accountPassword").value = "";
    $("ownerActivationCode").value = "";
    $("accountError").textContent = "";
    toast(accountMode === "register" ? "حسابت با موفقیت ساخته شد و وارد شدی." : "با موفقیت وارد حساب شدی.");
    if (!pendingInviteCode) window.showVoiceGamePage?.("home");
  } catch (error) {
    $("accountError").textContent = "ارتباط با سرور برقرار نشد. دوباره تلاش کن.";
  } finally {
    submit.disabled = false;
    updateAccountWizard();
  }
});
$("accountLogout").addEventListener("click", async () => {
  $("accountLogout").disabled = true;
  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    renderAccount(null);
    window.showVoiceGamePage?.("auth");
    $("accountEmail").value = "";
    $("accountPassword").value = "";
    $("accountUsername").value = "";
    $("ownerActivationCode").value = "";
    toast("از حساب خارج شدی.");
  } catch {
    $("accountError").textContent = "خروج از حساب انجام نشد.";
  } finally {
    $("accountLogout").disabled = false;
  }
});

document.querySelectorAll('input[name="accountAvatar"]').forEach(radio => {
  radio.addEventListener("change", () => { $("accountAvatarSelect").value = radio.value; });
});
setAccountMode("register");
loadCurrentAccount();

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
  updateRoomVideoAdminUI();
  $("sharedVolume").disabled = !isLeader();
  $("playBtn").disabled = !isLeader() || !musicState;
  $("seekBar").disabled = !isLeader() || !musicState;
}

function renderMembers() {
  $("members").replaceChildren();
  $("memberCount").textContent = `${members.length} نفر`;
  renderRoomJoinRequests();

  members.forEach(member => {
    const card = document.createElement("div");
    card.className = "member";
    card.dataset.memberId = member.id;

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = (member.name || "P").slice(0, 1).toUpperCase();

    const name = document.createElement("div");
    name.textContent = member.name || "Player";
    card.append(avatar, name);

    if (member.isAdmin) {
      const adminMark = document.createElement("div");
      adminMark.className = "room-admin-badge";
      const image = document.createElement("img");
      image.src = "/avatars/admin.svg";
      image.alt = "نشان مدیریت";
      const label = document.createElement("small");
      label.textContent = "مدیریت";
      adminMark.append(image, label);
      card.append(adminMark);
    }

    if (member.isLeader) {
      const tag = document.createElement("small");
      tag.textContent = "👑 لیدر";
      card.append(tag);
    }

    if (member.role === "coadmin" && !member.isLeader) {
      const roleTag = document.createElement("small");
      roleTag.textContent = "🛡 کمک‌مدیر";
      card.append(roleTag);
    }
    if (isLeader() && member.id !== selfId) {
      const actions = document.createElement("div");
      actions.className = "member-tools";
      const select = document.createElement("select");
      [["member","عضو عادی"],["coadmin","کمک‌مدیر"]].forEach(([value,label]) => {
        const option = document.createElement("option");
        option.value = value; option.textContent = label; select.append(option);
      });
      select.value = member.role === "coadmin" ? "coadmin" : "member";
      select.onchange = () => socket.emit("set-member-role", {targetId:member.id, role:select.value}, result => {
        if (!result?.ok) toast(result?.error || "تغییر نقش انجام نشد.");
      });
      const kick = document.createElement("button");
      kick.type = "button"; kick.className = "member-kick"; kick.textContent = "اخراج";
      kick.onclick = () => {
        if (!confirm("این عضو از اتاق خارج شود؟")) return;
        kick.disabled = true;
        socket.emit("kick-member", {targetId:member.id}, result => {
          if (!result?.ok) { kick.disabled = false; toast(result?.error || "اخراج انجام نشد."); }
        });
      };
      const micLock = document.createElement("button");
      micLock.type = "button"; micLock.className = "member-audio-control";
      micLock.textContent = member.micLocked ? "بازکردن میکروفون" : "قطع میکروفون";
      micLock.onclick = () => {
        micLock.disabled = true;
        socket.emit("leader-set-mic-lock", { targetId: member.id, locked: !member.micLocked }, result => {
          micLock.disabled = false;
          if (!result?.ok) toast(result?.error || "تغییر وضعیت میکروفون انجام نشد.");
        });
      };
      const deafen = document.createElement("button");
      deafen.type = "button"; deafen.className = "member-audio-control";
      deafen.textContent = deafenedMemberIds.has(member.id) ? "وصل‌کردن صدای عضو" : "ناشنوا کردن";
      deafen.setAttribute("aria-pressed", String(deafenedMemberIds.has(member.id)));
      deafen.onclick = () => {
        if (deafenedMemberIds.has(member.id)) deafenedMemberIds.delete(member.id);
        else deafenedMemberIds.add(member.id);
        const remoteAudio = document.getElementById("audio-" + member.id);
        if (remoteAudio) remoteAudio.muted = deafenedMemberIds.has(member.id);
        deafen.textContent = deafenedMemberIds.has(member.id) ? "وصل‌کردن صدای عضو" : "ناشنوا کردن";
        deafen.setAttribute("aria-pressed", String(deafenedMemberIds.has(member.id)));
      };
      actions.append(select, micLock, deafen, kick); card.append(actions);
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
      track.enabled = !micLocked;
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
  $("appNavigation")?.classList.add("hidden");
  $("room").classList.remove("hidden");
  $("roomCodeLabel").textContent = code;
  $("micBtn").innerHTML = micOn
    ? "🎙️ <span>میکروفون روشن</span>"
    : "🔇 <span>میکروفون خاموش</span>";
  history.replaceState({}, "", `/?room=${encodeURIComponent(code)}`);
}


const speakingEnergyHistory = new Map();
let speakingPollBusy = false;

function applySpeakingState(speakingIds) {
  document.querySelectorAll(".member[data-member-id]").forEach(card => {
    card.classList.toggle("is-speaking", speakingIds.has(card.dataset.memberId));
  });
}

function getEnergyLevel(report, now) {
  if (Number.isFinite(report.audioLevel)) return report.audioLevel;
  if (!Number.isFinite(report.totalAudioEnergy) || !Number.isFinite(report.totalSamplesDuration)) return 0;

  const previous = speakingEnergyHistory.get(report.id);
  speakingEnergyHistory.set(report.id, {
    energy: report.totalAudioEnergy,
    duration: report.totalSamplesDuration,
    at: now
  });
  if (!previous || report.totalSamplesDuration <= previous.duration) return 0;

  const energyDelta = Math.max(0, report.totalAudioEnergy - previous.energy);
  const durationDelta = report.totalSamplesDuration - previous.duration;
  return Math.sqrt(energyDelta / durationDelta);
}

async function pollSpeakingMembers() {
  if (speakingPollBusy || !activeRoom || $("room").classList.contains("hidden")) return;
  speakingPollBusy = true;
  const speakingIds = new Set();
  const now = performance.now();

  try {
    const checks = [...peers.entries()].map(async ([id, pc]) => {
      if (!pc || pc.connectionState === "closed") return;
      try {
        const stats = await pc.getStats();
        let remoteLevel = 0;
        let localLevel = 0;
        stats.forEach(report => {
          if (report.kind !== "audio" && report.mediaType !== "audio") return;
          const level = getEnergyLevel(report, now);
          if (report.type === "inbound-rtp") remoteLevel = Math.max(remoteLevel, level);
          if (report.type === "media-source") localLevel = Math.max(localLevel, level);
        });
        if (remoteLevel > 0.025) speakingIds.add(id);
        if (localLevel > 0.025 && micOn) speakingIds.add(selfId);
      } catch {
        // Stats are optional; voice and playback must continue if unavailable.
      }
    });
    await Promise.all(checks);
    applySpeakingState(speakingIds);
  } finally {
    speakingPollBusy = false;
  }
}

setInterval(pollSpeakingMembers, 500);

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
  document.getElementById("video-tile-" + id)?.remove();
  remoteMediaStreams.delete(id);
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
  const outgoingVideo = getOutgoingVideoTrack();
  if (outgoingVideo) {
    const sourceStream = screenStream || cameraStream;
    if (sourceStream) pc.addTrack(outgoingVideo, sourceStream);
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
    let stream = remoteMediaStreams.get(id);
    if (!stream) {
      stream = new MediaStream();
      remoteMediaStreams.set(id, stream);
    }
    if (!stream.getTracks().some(track => track.id === event.track.id)) {
      stream.addTrack(event.track);
    }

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
    remote.muted = deafenedMemberIds.has(id);
    remote.srcObject = stream;
    remote.play().catch(() => {});

    if (event.track.kind === "video") {
      ensureRemoteVideoTile(id, stream);
      event.track.onended = () => updateRemoteVideoTile(id, stream);
    }
    event.track.onmute = () => updateRemoteVideoTile(id, stream);
    event.track.onunmute = () => updateRemoteVideoTile(id, stream);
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
        $("appNavigation")?.classList.remove("hidden");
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
  activeRoom = { code, name: $("username").value.trim() };
  intentionalLeave = false;
  await enterRoom(code);
});

socket.on("room-state", state => {
  const previousLeader = leaderId;
  members = state.members || [];
  leaderId = state.leaderId;
  videoCallsEnabled = state.videoCallsEnabled === true;
  updateVideoControls();
  updateRoomVideoAdminUI();
  if (members.length > 7 && (cameraStream || screenStream)) {
    toast("تعداد اعضا از سقف تماس تصویری بیشتر شد؛ تصویر شما متوقف شد.");
    stopAllLocalVideo();
  }
  if (state.name) $("roomTitle").textContent = state.name;
  $("roomPrivacyLabel").textContent = state.isPublic ? "• عمومی" : "• خصوصی";
  musicState = state.music || null;
  micLocked = !!members.find(member => member.id === selfId)?.micLocked;
  if (micLocked) micOn = false;
  if (micStream) micStream.getAudioTracks().forEach(track => { track.enabled = !micLocked && micOn; });
  $("micBtn").disabled = micLocked;
  $("micBtn").innerHTML = micLocked
    ? "🔒 <span>میکروفون توسط لیدر بسته شده</span>"
    : (micOn ? "🎙️ <span>میکروفون روشن</span>" : "🔇 <span>میکروفون خاموش</span>");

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

socket.on("room-video-disabled", () => {
  videoCallsEnabled = false;
  updateVideoControls();
  stopAllLocalVideo();
  toast("لیدر تماس تصویری این روم را غیرفعال کرد.");
});
socket.on("public-rooms", rooms => renderPublicRooms(rooms));
socket.on("room-join-request", data => {
  if (!data?.requester?.id || !isLeader() || data.code !== roomCode) return;
  pendingRoomRequests.set(data.requester.id, data.requester);
  renderRoomJoinRequests();
  toast(`درخواست ورود از ${data.requester.name} دریافت شد.`);
});
socket.on("room-request-approved", () => toast("درخواست ورودت تأیید شد؛ در حال ورود..."));
socket.on("room-request-rejected", () => toast("درخواست ورودت توسط لیدر رد شد."));
socket.on("peer-left", ({ id }) => { deafenedMemberIds.delete(id); closePeer(id); });
socket.on("room-notice", data => { if (data?.text) toast(data.text); });
socket.on("member-mic-lock", data => {
  micLocked = data?.locked === true;
  if (micLocked) micOn = false;
  if (micStream) micStream.getAudioTracks().forEach(track => { track.enabled = !micLocked && micOn; });
  $("micBtn").disabled = micLocked;
  $("micBtn").innerHTML = micLocked ? "🔒 <span>میکروفون توسط لیدر بسته شده</span>" : (micOn ? "🎙️ <span>میکروفون روشن</span>" : "🔇 <span>میکروفون خاموش</span>");
  toast(micLocked ? "لیدر میکروفونت را بست." : "لیدر اجازهٔ استفاده از میکروفون را باز کرد.");
});

socket.on("room-kicked", data => {
  intentionalLeave = true;
  activeRoom = null;
  roomCode = null;
  selfId = null;
  leaderId = null;
  members = [];
  musicState = null;
  cleanupLocalMedia();
  renderMembers();
  socket.disconnect();
  $("room").classList.add("hidden");
  $("home").classList.remove("hidden");
  toast(data?.message || "از اتاق خارج شدی.");
});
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

  if (action === "create" && !currentAccount) {
    showError("homeError", "برای ساخت روم، ابتدا ثبت‌نام کن یا وارد حساب کاربری‌ات شو.");
    window.showVoiceGamePage?.("auth");
    $("accountError").textContent = "برای ساخت روم، وارد حساب شو یا ثبت‌نام کن.";
    $("accountEmail").focus({ preventScroll: true });
    return;
  }

  const name = $("username").value.trim();
  if (!name) {
    showError("homeError", "وارد کردن نام نمایشی الزامی است.");
    $("username").focus();
    return;
  }

  if (action === "join" && !$("roomCode").value.trim()) {
    showError("homeError", "کد روم را وارد کن.");
    $("roomCode").focus();
    return;
  }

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

    const wantsPublicRoom = $("publicRoom").checked;
    if (action === "create" && !wantsPublicRoom && !currentAccount?.isAdmin) {
      showError("homeError", "ساخت اتاق مخفی فقط برای حساب دارای نشان مدیریت امکان‌پذیر است.");
      return;
    }
    const payload = action === "create"
      ? { name, roomName: $("roomName").value.trim(), isPublic: wantsPublicRoom }
      : { code: $("roomCode").value.trim().toUpperCase(), name };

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

    intentionalLeave = false;
    activeRoom = { code: result.code, name };
    pendingInviteCode = "";
    pendingRoomRequests.clear();
    renderRoomJoinRequests();
  } catch (error) {
    showError("homeError", error.message || "اتصال انجام نشد.");
  } finally {
    setBusy(false);
  }
}

$("createBtn").onclick = () => startRoom("create");
$("joinBtn").onclick = () => startRoom("join");

$("publicRoom").checked = true;
$("publicRoom").addEventListener("change", () => {
  const toggle = $("publicRoom");
  if (!toggle.checked && !currentAccount?.isAdmin) {
    toggle.checked = true;
    showError("homeError", "ساخت اتاق مخفی فقط برای حساب دارای نشان مدیریت امکان‌پذیر است.");
    return;
  }
  showError("homeError", "");
});

function renderPublicRooms(rooms) {
  const host = $("publicRoomsList");
  if (!host) return;
  host.replaceChildren();
  if (!Array.isArray(rooms) || rooms.length === 0) {
    const empty = document.createElement("p");
    empty.className = "public-rooms-empty";
    empty.textContent = "فعلاً اتاق عمومی فعالی وجود ندارد.";
    host.append(empty);
    return;
  }
  rooms.forEach(room => {
    const card = document.createElement("article");
    card.className = "public-room-card";
    const info = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = room.name || "اتاق عمومی";
    const meta = document.createElement("small");
    meta.textContent = `${room.memberCount} از ${room.capacity} نفر • عمومی`;
    info.append(title, meta);
    const request = document.createElement("button");
    request.type = "button";
    request.className = "secondary small";
    request.textContent = "درخواست ورود";
    request.onclick = () => requestPublicRoom(room.code, request);
    card.append(info, request);
    host.append(card);
  });
}

async function refreshPublicRooms() {
  if (publicRoomsRefreshBusy || !socket.connected) return;
  publicRoomsRefreshBusy = true;
  try {
    socket.emit("get-public-rooms", result => {
      if (result?.ok) renderPublicRooms(result.rooms);
      publicRoomsRefreshBusy = false;
    });
    setTimeout(() => { publicRoomsRefreshBusy = false; }, 5000);
  } catch {
    publicRoomsRefreshBusy = false;
  }
}

async function requestPublicRoom(code, button) {
  const name = $("username").value.trim();
  if (!name) {
    showError("homeError", "برای درخواست ورود، اول نام نمایشی را بنویس.");
    $("username").focus();
    return;
  }
  button.disabled = true;
  button.textContent = "در حال ارسال...";
  try {
    if (!socket.connected) await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("اتصال به سرور برقرار نشد.")), 8000);
      socket.once("connect", () => { clearTimeout(timeout); resolve(); });
      socket.connect();
    });
    const result = await new Promise(resolve => socket.emit("request-room-join", { code, name }, resolve));
    toast(result?.message || result?.error || "ارسال درخواست انجام نشد.");
    button.textContent = result?.ok ? "درخواست ارسال شد" : "تلاش دوباره";
    if (!result?.ok) button.disabled = false;
  } catch (error) {
    toast(error.message || "ارسال درخواست انجام نشد.");
    button.disabled = false;
    button.textContent = "درخواست ورود";
  }
}

function renderRoomJoinRequests() {
  const panel = $("roomJoinRequests");
  const list = $("roomJoinRequestsList");
  if (!panel || !list) return;
  panel.classList.toggle("hidden", !isLeader() || pendingRoomRequests.size === 0);
  list.replaceChildren();
  pendingRoomRequests.forEach(requester => {
    const row = document.createElement("div");
    row.className = "room-join-request-item";
    const label = document.createElement("span");
    label.textContent = requester.name;
    const approve = document.createElement("button");
    approve.type = "button"; approve.className = "request-approve"; approve.textContent = "تأیید";
    const reject = document.createElement("button");
    reject.type = "button"; reject.className = "request-reject"; reject.textContent = "رد";
    const respond = (accepted, button) => {
      approve.disabled = reject.disabled = true;
      socket.emit("respond-room-join", { code: roomCode, targetId: requester.id, approve: accepted }, result => {
        if (result?.ok) {
          pendingRoomRequests.delete(requester.id);
          renderRoomJoinRequests();
        } else {
          approve.disabled = reject.disabled = false;
          toast(result?.error || "بررسی درخواست انجام نشد.");
        }
      });
    };
    approve.onclick = () => respond(true, approve);
    reject.onclick = () => respond(false, reject);
    row.append(label, approve, reject);
    list.append(row);
  });
}

$("refreshPublicRooms")?.addEventListener("click", refreshPublicRooms);
refreshPublicRooms();
setInterval(refreshPublicRooms, 7000);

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
  if (micLocked) { toast("میکروفونت فعلاً توسط لیدر بسته شده است."); return; }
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
  speakingEnergyHistory.clear();
  applySpeakingState(new Set());
  stopAllLocalVideo();
  remoteMediaStreams.clear();
  $("remoteVideoGrid")?.replaceChildren();
  document.querySelectorAll('audio[id^="audio-"]').forEach(node => node.remove());

  if (micStream) {
    micStream.getTracks().forEach(track => track.stop());
    micStream = null;
  }

  micOn = false;
  micLocked = false;
  deafenedMemberIds.clear();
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

  const progress = $("uploadProgress");
  const progressText = $("uploadProgressText");
  progress?.classList.remove("hidden");
  if (progress) progress.value = 0;
  if (progressText) progressText.textContent = "در حال آماده‌سازی: " + file.name + " • " + (file.size / 1024 / 1024).toFixed(2) + " MB";
  try {
    const data = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/music/" + encodeURIComponent(roomCode));
      xhr.setRequestHeader("x-socket-id", selfId);
      xhr.setRequestHeader("x-upload-token", uploadToken);
      xhr.upload.onprogress = event => {
        if (!event.lengthComputable) return;
        const percent = Math.round(event.loaded / event.total * 100);
        if (progress) progress.value = percent;
        if (progressText) progressText.textContent = "آپلود " + percent + "% • " + file.name;
      };
      xhr.onload = () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(body.error || "آپلود ناموفق بود."));
        resolve(body);
      };
      xhr.onerror = () => reject(new Error("ارتباط هنگام آپلود قطع شد."));
      xhr.onabort = () => reject(new Error("آپلود لغو شد."));
      xhr.send(form);
    });
    if (progress) progress.value = 100;
    if (progressText) progressText.textContent = "آپلود کامل شد: " + file.name;
    toast("آهنگ آپلود شد.");
    loadMusic(data.music);
  } catch (error) {
    if (progressText) progressText.textContent = "آپلود ناموفق بود.";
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

if (pendingInviteCode) {
  $("roomCode").value = pendingInviteCode;
}


// Homepage community chat. The server keeps this list in RAM until restart.
const suggestionForm=$("suggestionForm"), suggestionMessages=$("suggestionMessages"), suggestionStatus=$("suggestionStatus");
let lastSuggestionSignature="", suggestionChatEnabled=true, suggestionPollBusy=false;
function renderPublicSuggestions(items){
  if(!suggestionMessages)return;
  const signature=JSON.stringify(items.map(x=>[x.id,x.message,x.name,x.createdAt]));
  if(signature===lastSuggestionSignature)return; lastSuggestionSignature=signature;
  suggestionMessages.replaceChildren();
  if(!items.length){const p=document.createElement("p");p.className="suggestion-status";p.textContent="هنوز پیامی ثبت نشده است. اولین پیام رو بفرست!";suggestionMessages.append(p);return;}
  items.forEach(item=>{const card=document.createElement("article");card.className="suggestion-admin-item";const name=document.createElement("b");name.textContent=item.name||"کاربر";const date=document.createElement("small");date.textContent=new Date(item.createdAt).toLocaleString("fa-IR");const msg=document.createElement("p");msg.textContent=item.message;card.append(name,date,msg);suggestionMessages.append(card);});
  suggestionMessages.scrollTop=suggestionMessages.scrollHeight;
}
async function refreshPublicSuggestions(){
  if(suggestionPollBusy)return;suggestionPollBusy=true;
  try{const r=await fetch("/api/suggestions",{cache:"no-store"});if(!r.ok)return;const d=await r.json();suggestionChatEnabled=d.enabled!==false;renderPublicSuggestions(Array.isArray(d.suggestions)?d.suggestions:[]);
    if(suggestionForm){const blocked=!currentAccount||!suggestionChatEnabled;suggestionForm.querySelector('button[type="submit"]').disabled=blocked;$("suggestionInput").disabled=blocked;$("suggestionName").disabled=!currentAccount;if(!currentAccount)suggestionStatus.textContent="برای ثبت پیشنهاد، ابتدا وارد حساب کاربری‌ات شو یا ثبت‌نام کن.";else if(!suggestionChatEnabled)suggestionStatus.textContent="ارسال پیام فعلاً توسط مدیر بسته شده است.";}
  }catch(e){console.warn("Chat refresh failed:",e);}finally{suggestionPollBusy=false;}
}
refreshPublicSuggestions();setInterval(refreshPublicSuggestions,4000);
if(suggestionForm)suggestionForm.addEventListener("submit",async e=>{
  e.preventDefault();
  if(!currentAccount){suggestionStatus.textContent="برای ثبت پیشنهاد، ابتدا وارد حساب کاربری‌ات شو یا ثبت‌نام کن.";suggestionStatus.style.color="#ffb86b";return;}
  if(!suggestionChatEnabled)return;
  const field=$("suggestionInput"),message=field.value.trim();
  if(message.length<2){suggestionStatus.textContent="لطفاً پیام کامل‌تری بنویس.";suggestionStatus.style.color="#ff91a1";return;}
  const submit=suggestionForm.querySelector('button[type="submit"]');submit.disabled=true;suggestionStatus.textContent="در حال ارسال...";
  try{const r=await fetch("/api/suggestions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message,name:$("suggestionName").value.trim()||$("username").value.trim()||"کاربر",website:$("suggestionWebsite")?.value||""})});const d=await r.json();if(!r.ok)throw new Error(d.error||"ارسال پیام انجام نشد.");field.value="";suggestionStatus.textContent="پیامت ارسال شد.";suggestionStatus.style.color="#55dfbd";lastSuggestionSignature="";await refreshPublicSuggestions();}
  catch(err){suggestionStatus.textContent=err.message||"مشکلی در ارسال پیش آمد.";suggestionStatus.style.color="#ff91a1";}finally{submit.disabled=!suggestionChatEnabled;}
});
const adminToggle=$("suggestionAdminToggle"),adminPanel=$("suggestionAdmin"),adminStatus=$("suggestionAdminStatus"),suggestionList=$("suggestionList"),adminControls=$("suggestionAdminControls"),toggleSuggestionsBtn=$("toggleSuggestionsBtn");
adminToggle?.addEventListener("click",()=>{if(currentAccount?.isAdmin)adminPanel.classList.toggle("hidden");});
async function loadAdminSuggestions(){
  if(!currentAccount?.isAdmin){adminStatus.textContent="برای مدیریت باید با حساب دارای نشان مدیریت وارد شوی.";return;}
  adminStatus.textContent="در حال دریافت اطلاعات مدیریت...";
  try{const r=await fetch("/api/admin/suggestions",{credentials:"same-origin",cache:"no-store"});const d=await r.json();if(!r.ok)throw new Error(d.error||"ورود ناموفق بود.");
    adminControls.classList.remove("hidden");toggleSuggestionsBtn.textContent=d.enabled?"بستن ارسال پیام‌ها":"باز کردن ارسال پیام‌ها";adminStatus.textContent=d.enabled?"بخش پیام‌ها باز است.":"بخش پیام‌ها بسته است.";adminStatus.style.color="#55dfbd";suggestionList.replaceChildren();
    d.suggestions.forEach(item=>{const card=document.createElement("article");card.className="suggestion-admin-item";const msg=document.createElement("p");msg.textContent=item.message;const meta=document.createElement("small");meta.textContent=(item.name||"کاربر")+" • "+new Date(item.createdAt).toLocaleString("fa-IR");const del=document.createElement("button");del.type="button";del.className="admin-delete";del.textContent="حذف پیام";del.onclick=async()=>{if(!confirm("این پیام حذف شود؟"))return;del.disabled=true;try{const dr=await fetch("/api/admin/suggestions/"+encodeURIComponent(item.id),{method:"DELETE",credentials:"same-origin"});const dd=await dr.json();if(!dr.ok)throw new Error(dd.error||"حذف انجام نشد.");card.remove();lastSuggestionSignature="";await refreshPublicSuggestions();}catch(err){del.disabled=false;adminStatus.textContent=err.message;}};card.append(msg,meta,del);suggestionList.append(card);});
    if(!d.suggestions.length)adminStatus.textContent="هنوز پیامی ثبت نشده است.";
  }catch(err){adminStatus.textContent=err.message||"خطا در دریافت پیام‌ها.";adminStatus.style.color="#ff91a1";adminControls.classList.add("hidden");}
}
$("loadSuggestionsBtn")?.addEventListener("click",loadAdminSuggestions);

async function loadAccountUsers() {
  const status = $("accountAdminStatus");
  const list = $("accountUsersList");
  const button = $("refreshAccountUsers");
  if (!currentAccount?.isAdmin || !status || !list) return;
  if (button) button.disabled = true;
  status.textContent = "در حال دریافت فهرست پروفایل‌ها...";
  list.replaceChildren();
  try {
    const response = await fetch("/api/admin/users", { credentials: "same-origin", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "دریافت فهرست کاربران انجام نشد.");
    $("accountAdminCount").textContent = data.users.length + " پروفایل";
    data.users.forEach(user => {
      const card = document.createElement("article");
      card.className = "account-user-card";
      const avatar = document.createElement("img");
      avatar.src = "/avatars/" + (["avatar_01", "avatar_02", "avatar_03", "avatar_04"].includes(user.avatar) ? user.avatar : "avatar_01") + ".svg";
      avatar.alt = "آواتار " + user.username;
      const name = document.createElement("b");
      name.textContent = user.username;
      const role = document.createElement("span");
      role.className = user.isAdmin ? "user-role-admin" : "user-role-member";
      role.textContent = user.isAdmin ? "مدیریت" : "عضو";
      card.append(avatar, name);
      if (user.isAdmin) {
        const mark = document.createElement("img");
        mark.src = "/avatars/admin.svg";
        mark.alt = "نشان مدیریت";
        mark.className = "user-admin-mark";
        card.append(mark);
      }
      card.append(role);
      list.append(card);
    });
    status.textContent = data.limited ? "۱۰۰ پروفایل نخست نمایش داده شده‌اند؛ برای فهرست کامل باید صفحه‌بندی سرویس فعال شود." : (data.users.length ? "فهرست با موفقیت به‌روز شد." : "هنوز پروفایلی ثبت نشده است.");
    status.style.color = "#55dfbd";
  } catch (error) {
    status.textContent = error.message || "خطا در دریافت پروفایل‌ها.";
    status.style.color = "#ff91a1";
  } finally {
    if (button) button.disabled = false;
  }
}
$("refreshAccountUsers")?.addEventListener("click", loadAccountUsers);
toggleSuggestionsBtn?.addEventListener("click",async()=>{try{const enabled=!suggestionChatEnabled;const r=await fetch("/api/admin/suggestions/settings",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({enabled})});const d=await r.json();if(!r.ok)throw new Error(d.error||"تغییر وضعیت انجام نشد.");suggestionChatEnabled=d.enabled;toggleSuggestionsBtn.textContent=d.enabled?"بستن ارسال پیام‌ها":"باز کردن ارسال پیام‌ها";adminStatus.textContent=d.enabled?"ارسال پیام‌ها باز شد.":"ارسال پیام‌ها بسته شد.";adminStatus.style.color="#55dfbd";await refreshPublicSuggestions();}catch(err){adminStatus.textContent=err.message;adminStatus.style.color="#ff91a1";}});
if (socket.connected) {
  const dot = $("connectionDot");
  if (dot) dot.className = "connected";
  if ($("connectionStatus")) $("connectionStatus").textContent = "متصل به سرور";
}


// Optional WebRTC video: camera is off until the user explicitly enables it.
function getOutgoingVideoTrack() {
  return screenStream?.getVideoTracks()[0] || cameraStream?.getVideoTracks()[0] || null;
}

function ensureLocalVideoTile() {
  const grid = $("remoteVideoGrid");
  if (!grid) return null;
  let tile = $("localVideoTile");
  if (!tile) {
    tile = document.createElement("article");
    tile.id = "localVideoTile";
    tile.className = "video-tile local-video-tile";
    const video = document.createElement("video");
    video.id = "localVideoPreview";
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    const label = document.createElement("span");
    label.textContent = "تصویر شما";
    tile.append(video, label);
    grid.prepend(tile);
  }
  return tile;
}

function ensureRemoteVideoTile(id, stream) {
  const grid = $("remoteVideoGrid");
  if (!grid) return;
  let tile = document.getElementById("video-tile-" + id);
  if (!tile) {
    tile = document.createElement("article");
    tile.id = "video-tile-" + id;
    tile.className = "video-tile";
    const video = document.createElement("video");
    video.id = "remote-video-" + id;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    const label = document.createElement("span");
    label.textContent = members.find(member => member.id === id)?.name || "عضو روم";
    tile.append(video, label);
    grid.append(tile);
  }
  const video = tile.querySelector("video");
  if (video.srcObject !== stream) video.srcObject = stream;
  updateRemoteVideoTile(id, stream);
}

function updateRemoteVideoTile(id, stream) {
  const tile = document.getElementById("video-tile-" + id);
  if (!tile) return;
  const hasLiveVideo = stream.getVideoTracks().some(track => track.readyState === "live" && track.enabled && !track.muted);
  tile.classList.toggle("video-paused", !hasLiveVideo);
  tile.querySelector("span").textContent = hasLiveVideo
    ? (members.find(member => member.id === id)?.name || "عضو روم")
    : ((members.find(member => member.id === id)?.name || "عضو روم") + " • دوربین خاموش");
}

function updateLocalVideoPreview() {
  const track = getOutgoingVideoTrack();
  const tile = $("localVideoTile");
  if (!track) {
    tile?.remove();
    return;
  }
  const localTile = ensureLocalVideoTile();
  const video = $("localVideoPreview");
  const stream = screenStream || cameraStream;
  if (video && stream) {
    if (video.srcObject !== stream) video.srcObject = stream;
    video.play().catch(() => {});
  }
  if (localTile) localTile.classList.toggle("video-paused", !track.enabled);
}

function updateVideoControls() {
  const start = $("videoComingSoon");
  const panel = $("videoCallPanel");
  if (!start || !panel) return;
  start.disabled = !videoCallsEnabled;
  start.innerHTML = videoCallsEnabled ? "▣ نمایش تصویر اعضا" : "▣ تصویر توسط لیدر غیرفعال شده";
  if (!videoCallsEnabled) panel.classList.add("hidden");
  const inRoom = !!roomCode;
  ["cameraBtn", "switchCameraBtn", "screenShareBtn", "stopVideoBtn"].forEach(id => {
    const button = $(id);
    if (button) button.disabled = !videoCallsEnabled || !inRoom;
  });
  const cameraButton = $("cameraBtn");
  if (cameraButton) cameraButton.textContent = cameraStream ? "خاموش‌کردن دوربین" : "روشن‌کردن دوربین";
  const switchButton = $("switchCameraBtn");
  if (switchButton) switchButton.disabled = !videoCallsEnabled || !cameraStream;
  const stopButton = $("stopVideoBtn");
  if (stopButton) stopButton.disabled = !cameraStream && !screenStream;
}

function updateRoomVideoAdminUI() {
  const tools = $("leaderMusicTools");
  const button = $("toggleRoomVideoBtn");
  const status = $("roomVideoAdminStatus");
  if (!button || !status) return;
  const leader = isLeader();
  if (tools) tools.classList.toggle("hidden", !leader);
  button.textContent = videoCallsEnabled ? "غیرفعال‌کردن تصویر اعضا" : "فعال‌کردن تصویر اعضا";
  status.textContent = videoCallsEnabled
    ? "تصویر اعضا در همین روم فعال است؛ هر نفر خودش انتخاب می‌کند."
    : "تصویر برای همه اعضای این روم غیرفعال است.";
  button.disabled = !leader || !roomCode;
}

$("toggleRoomVideoBtn")?.addEventListener("click", () => {
  if (!isLeader() || !roomCode) return;
  const button = $("toggleRoomVideoBtn");
  button.disabled = true;
  socket.emit("leader-set-video-enabled", { enabled: !videoCallsEnabled }, result => {
    button.disabled = false;
    if (!result?.ok) {
      toast(result?.error || "تغییر وضعیت تصویر انجام نشد.");
      return;
    }
    videoCallsEnabled = result.enabled === true;
    updateVideoControls();
    updateRoomVideoAdminUI();
    if (!videoCallsEnabled) stopAllLocalVideo();
    toast(videoCallsEnabled ? "تصویر اعضای این روم فعال شد." : "تصویر اعضای این روم غیرفعال شد.");
  });
});

async function replaceOutgoingVideoTrack(track, stream) {
  const jobs = [];
  peers.forEach(pc => {
    const sender = pc.getSenders().find(item => item.track?.kind === "video" || item._voiceVideoSender);
    if (sender) {
      sender._voiceVideoSender = true;
      jobs.push(sender.replaceTrack(track || null));
    } else if (track && stream) {
      const senderNew = pc.addTrack(track, stream);
      senderNew._voiceVideoSender = true;
    }
  });
  await Promise.all(jobs);
}

async function startCamera() {
  if (!videoCallsEnabled) return toast("تماس تصویری توسط مدیر غیرفعال شده است.");
  if (!roomCode) return toast("ابتدا وارد یک روم شو.");
  if (members.length > 7) return toast("تماس تصویری حداکثر برای ۷ نفر فعال است؛ گفت‌وگوی صوتی همچنان برقرار می‌ماند.");
  if (!navigator.mediaDevices?.getUserMedia) return toast("دسترسی دوربین در این مرورگر پشتیبانی نمی‌شود.");
  try {
    const next = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: currentFacingMode }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20, max: 24 } }
    });
    const old = cameraStream;
    cameraStream = next;
    const track = next.getVideoTracks()[0];
    if (!track) throw new Error("دوربین تصویری ارائه نکرد.");
    track.contentHint = "motion";
    await replaceOutgoingVideoTrack(screenStream?.getVideoTracks()[0] || track, screenStream || cameraStream);
    old?.getTracks().forEach(item => item.stop());
    updateLocalVideoPreview();
    updateVideoControls();
  } catch (error) {
    console.warn("Camera start failed:", error);
    toast(error.name === "NotAllowedError" ? "اجازه دسترسی به دوربین داده نشد." : "دوربین آماده نشد؛ دسترسی مرورگر یا دوربین را بررسی کن.");
  }
}

async function switchCamera() {
  if (!cameraStream) return toast("ابتدا دوربین را روشن کن.");
  currentFacingMode = currentFacingMode === "user" ? "environment" : "user";
  const previous = cameraStream;
  cameraStream = null;
  previous.getTracks().forEach(track => track.stop());
  await startCamera();
}

async function startScreenShare() {
  if (!videoCallsEnabled) return toast("تماس تصویری توسط مدیر غیرفعال شده است.");
  if (!roomCode) return toast("ابتدا وارد یک روم شو.");
  if (members.length > 7) return toast("اشتراک‌گذاری تصویری حداکثر برای ۷ نفر فعال است.");
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return toast("اشتراک‌گذاری صفحه در این مرورگر یا دستگاه پشتیبانی نمی‌شود.");
  }
  try {
    const next = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 12, max: 15 } }, audio: false });
    const track = next.getVideoTracks()[0];
    if (!track) throw new Error("صفحه‌ای برای اشتراک‌گذاری انتخاب نشد.");
    screenStream?.getTracks().forEach(item => item.stop());
    screenStream = next;
    track.contentHint = "detail";
    track.onended = () => stopScreenShare();
    await replaceOutgoingVideoTrack(track, screenStream);
    updateLocalVideoPreview();
    updateVideoControls();
  } catch (error) {
    if (error.name !== "NotAllowedError") console.warn("Screen share failed:", error);
    toast(error.name === "NotAllowedError" ? "اشتراک‌گذاری لغو شد یا اجازه داده نشد." : "اشتراک‌گذاری صفحه شروع نشد.");
  }
}

async function stopScreenShare() {
  if (!screenStream) return;
  const old = screenStream;
  screenStream = null;
  old.getTracks().forEach(track => { track.onended = null; track.stop(); });
  const cameraTrack = cameraStream?.getVideoTracks()[0] || null;
  await replaceOutgoingVideoTrack(cameraTrack, cameraStream);
  updateLocalVideoPreview();
  updateVideoControls();
}

async function stopAllLocalVideo() {
  const camera = cameraStream, screen = screenStream;
  cameraStream = null;
  screenStream = null;
  [camera, screen].filter(Boolean).forEach(stream => stream.getTracks().forEach(track => { track.onended = null; track.stop(); }));
  await replaceOutgoingVideoTrack(null, null).catch(() => {});
  $("localVideoTile")?.remove();
  updateVideoControls();
}

$("videoComingSoon")?.addEventListener("click", () => {
  if (!videoCallsEnabled) return toast("تماس تصویری توسط مدیر غیرفعال شده است.");
  $("videoCallPanel")?.classList.toggle("hidden");
});
$("cameraBtn")?.addEventListener("click", () => cameraStream ? stopAllLocalVideo() : startCamera());
$("switchCameraBtn")?.addEventListener("click", switchCamera);
$("screenShareBtn")?.addEventListener("click", startScreenShare);
$("stopVideoBtn")?.addEventListener("click", stopAllLocalVideo);

