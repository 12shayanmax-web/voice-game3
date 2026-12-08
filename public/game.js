/* Voice Game synchronized room mini-game */
const roomGameEl = id => document.getElementById(id);
let roomGameState = null;

function roomGameMessage(message) {
  const node = roomGameEl("gameMessage");
  if (node) node.textContent = message || "";
}

function roomGameEmit(eventName, payload) {
  return new Promise(resolve => {
    if (!socket.connected) return resolve({ok:false,error:"اتصال به سرور برقرار نیست."});
    socket.emit(eventName, payload || {}, response => resolve(response || {ok:false,error:"پاسخی از سرور دریافت نشد."}));
  });
}

function roomGameButton(label, className, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className || "secondary";
  button.textContent = label;
  button.addEventListener("click", handler);
  return button;
}

function renderRoomGameCategories(state) {
  const host = roomGameEl("gameCategoryChips");
  const editor = roomGameEl("gameCategoryEditor");
  if (!host || !editor) return;
  const canEdit = isLeader() && state.status !== "playing" && state.status !== "review";
  editor.classList.toggle("hidden", !canEdit);
  host.replaceChildren();
  (state.categories || []).forEach((category, index) => {
    const chip = document.createElement("span");
    chip.className = "game-category-chip";
    const label = document.createElement("span");
    label.textContent = category;
    chip.append(label);
    if (canEdit) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "حذف دسته " + category);
      remove.addEventListener("click", () => {
        if ((roomGameState.categories || []).length <= 3) {
          roomGameMessage("حداقل باید ۳ دسته در بازی باقی بماند.");
          return;
        }
        const updated = roomGameState.categories.filter((_, itemIndex) => itemIndex !== index);
        roomGameState.categories = updated;
        renderRoomGame(roomGameState);
      });
      chip.append(remove);
    }
    host.append(chip);
  });
}

function roomGameStatusLabel(state) {
  if (state.status === "playing") return "در حال بازی";
  if (state.status === "review") return "بررسی پاسخ‌ها";
  if (state.status === "finished") return "دور تمام شد";
  return "آماده";
}

function renderRoomGame(state) {
  if (!state || !Array.isArray(state.categories)) return;
  roomGameState = state;
  const pill = roomGameEl("gameStatusPill");
  const summary = roomGameEl("gameRoundSummary");
  const playArea = roomGameEl("gamePlayArea");
  const resultsArea = roomGameEl("gameResultsArea");
  const start = roomGameEl("gameStartRound");
  const finish = roomGameEl("gameFinishRound");
  const next = roomGameEl("gameNextRound");
  const reset = roomGameEl("gameReset");
  if (!pill || !summary || !playArea || !resultsArea) return;

  // Preserve unsent answers across room/game state updates. Unrelated room
  // events also broadcast state, so rebuilding this form must not erase drafts.
  const previousForm = playArea.querySelector(".game-answer-form");
  const answerDrafts = new Map();
  let focusedCategory = null;
  let focusedSelection = null;
  if (previousForm) {
    previousForm.querySelectorAll("[data-game-answer]").forEach((input, index) => {
      const category = state.categories[index];
      if (category) answerDrafts.set(category, input.value);
      if (document.activeElement === input) {
        focusedCategory = category;
        focusedSelection = {start:input.selectionStart,end:input.selectionEnd};
      }
    });
  }

  pill.textContent = roomGameStatusLabel(state);
  renderRoomGameCategories(state);
  summary.replaceChildren();
  playArea.replaceChildren();
  resultsArea.replaceChildren();

  const leader = isLeader();
  const canStart = leader && (state.status === "idle" || state.status === "finished");
  start.classList.toggle("hidden", !canStart);
  start.textContent = state.round ? "شروع دور تازه" : "شروع بازی";
  finish.classList.toggle("hidden", !(leader && state.status === "playing"));
  next.classList.toggle("hidden", !(leader && state.status === "finished"));
  reset.classList.toggle("hidden", !(leader && state.status !== "idle"));

  if (state.status === "playing" || state.status === "review" || state.status === "finished") {
    const letterCard = document.createElement("div");
    letterCard.className = "game-letter-card";
    const letter = document.createElement("strong");
    letter.textContent = state.letter || "؟";
    const letterInfo = document.createElement("div");
    const roundLabel = document.createElement("b");
    roundLabel.textContent = "دور " + state.round;
    const letterHint = document.createElement("div");
    letterHint.textContent = "همه پاسخ‌ها باید با این حرف شروع شوند.";
    letterHint.style.cssText = "color:#aebbb2;font-size:10px;margin-top:4px";
    letterInfo.append(roundLabel, letterHint);
    letterCard.append(letter, letterInfo);
    summary.append(letterCard);

    const submittedCount = Object.keys(state.submissions || {}).length;
    const progress = document.createElement("span");
    progress.className = "game-progress-text";
    progress.textContent = submittedCount + " از " + (members || []).length + " نفر پاسخ داده‌اند.";
    summary.append(progress);
  } else {
    const intro = document.createElement("span");
    intro.className = "game-progress-text";
    intro.textContent = "دسته‌ها را انتخاب کنید و با شروع لیدر، حرف هر دور به‌صورت تصادفی مشخص می‌شود.";
    summary.append(intro);
  }

  if (state.status === "playing") {
    const alreadySent = !!state.submissions?.[selfId];
    if (alreadySent) {
      const waiting = document.createElement("div");
      waiting.className = "game-waiting";
      waiting.textContent = "پاسخ‌هایت ثبت شد. منتظر بمان تا لیدر پاسخ‌دهی را تمام کند.";
      playArea.append(waiting);
    } else {
      const form = document.createElement("form");
      form.className = "game-answer-form";
      state.categories.forEach(category => {
        const field = document.createElement("div");
        field.className = "game-answer-field";
        const label = document.createElement("label");
        label.textContent = category;
        const input = document.createElement("input");
        input.type = "text";
        input.maxLength = 60;
        input.autocomplete = "off";
        input.dataset.gameAnswer = "1";
        input.placeholder = "پاسخ با «" + state.letter + "»";
        if (answerDrafts.has(category)) input.value = answerDrafts.get(category);
        if (category === focusedCategory) {
          requestAnimationFrame(() => {
            input.focus({preventScroll:true});
            if (focusedSelection && Number.isInteger(focusedSelection.start) && Number.isInteger(focusedSelection.end)) {
              try { input.setSelectionRange(focusedSelection.start, focusedSelection.end); } catch {}
            }
          });
        }
        field.append(label, input);
        form.append(field);
      });
      const submit = roomGameButton("ثبت پاسخ‌ها", "primary game-submit-btn", async () => {});
      submit.type = "submit";
      form.append(submit);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        const answers = [...form.querySelectorAll("[data-game-answer]")].map(input => input.value.trim());
        const response = await roomGameEmit("game-submit-answers", {answers});
        if (!response.ok) {
          submit.disabled = false;
          roomGameMessage(response.error || "ثبت پاسخ‌ها انجام نشد.");
        } else {
          roomGameMessage("پاسخ‌ها برای همه اعضا ثبت شد.");
        }
      });
      playArea.append(form);
    }
  }

  if (state.results?.entries) {
    const leaderboard = document.createElement("div");
    leaderboard.className = "game-leaderboard";
    const scores = state.scores || {};
    const ranked = [...state.results.entries].sort((a,b) => (scores[b.playerId] || 0) - (scores[a.playerId] || 0));
    ranked.forEach(entry => {
      const chip = document.createElement("span");
      chip.className = "game-score-chip";
      chip.textContent = entry.playerName + " · " + (scores[entry.playerId] || 0) + " امتیاز";
      leaderboard.append(chip);
    });
    resultsArea.append(leaderboard);

    state.results.entries.forEach((entry, entryIndex) => {
      const card = document.createElement("article");
      card.className = "game-result-player";
      const head = document.createElement("div");
      head.className = "game-result-player-head";
      const name = document.createElement("strong");
      name.textContent = entry.playerName;
      const score = document.createElement("span");
      score.textContent = (scores[entry.playerId] || 0) + " امتیاز";
      head.append(name, score);
      const answers = document.createElement("div");
      answers.className = "game-result-answers";
      entry.answers.forEach((answer, answerIndex) => {
        const item = document.createElement("div");
        item.className = "game-result-answer status-" + answer.status;
        const value = document.createElement("span");
        value.textContent = answer.category + ": " + (answer.value || "—");
        const stateLabel = document.createElement("small");
        const labels = {accepted:"درست · ۱۰",duplicate:"تکراری · ۵",invalid:"نامعتبر · ۰",review:"نیازمند بررسی"};
        stateLabel.textContent = labels[answer.status] || "در انتظار";
        item.append(value, stateLabel);
        if (leader && answer.status === "review" && state.status === "review") {
          const actions = document.createElement("span");
          actions.className = "game-result-answer-actions";
          actions.append(
            roomGameButton("قبول", "", () => roomGameEmit("game-review-answer", {entryIndex,answerIndex,decision:"accept"}).then(response => {if(!response.ok)roomGameMessage(response.error);})),
            roomGameButton("رد", "reject", () => roomGameEmit("game-review-answer", {entryIndex,answerIndex,decision:"reject"}).then(response => {if(!response.ok)roomGameMessage(response.error);}))
          );
          item.append(actions);
        }
        answers.append(item);
      });
      card.append(head, answers);
      resultsArea.append(card);
    });
    if (state.status === "review") {
      const note = document.createElement("p");
      note.className = "game-waiting";
      note.textContent = leader ? "پاسخ‌های نادر را بررسی کن؛ بعد از تعیین تکلیف همه موارد، امتیاز نهایی ثبت می‌شود." : "لیدر در حال بررسی پاسخ‌های نادر است. امتیاز نهایی پس از بررسی اعلام می‌شود.";
      resultsArea.append(note);
    }
  }

  if (state.status === "idle") {
    playArea.textContent = leader ? "دسته‌ها را به سلیقه اعضای روم تنظیم کن و بازی را شروع کن." : "منتظر شروع بازی توسط لیدر بمان.";
  }
  if (state.status === "finished") {
    const done = document.createElement("p");
    done.className = "game-waiting";
    done.textContent = "این دور به پایان رسید. امتیازها تا وقتی اعضا داخل روم هستند نگه داشته می‌شوند.";
    playArea.append(done);
  }
  if (state.status === "review") {
    playArea.textContent = "داوری پاسخ‌ها در حال انجام است؛ نتیجه برای همه اعضا همگام می‌شود.";
  }
}

roomGameEl("openRoomGame")?.addEventListener("click", () => {
  const panel = roomGameEl("roomGamePanel");
  const button = roomGameEl("openRoomGame");
  const open = panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !open);
  button.setAttribute("aria-expanded", String(open));
  if (open) panel.scrollIntoView({behavior:"smooth",block:"nearest"});
});

roomGameEl("gameAddCategory")?.addEventListener("click", () => {
  if (!roomGameState || !isLeader()) return;
  const input = roomGameEl("gameCategoryInput");
  const value = input.value.trim().slice(0,24);
  if (!value) return roomGameMessage("نام دسته را بنویس.");
  if (roomGameState.categories.some(category => category.toLocaleLowerCase() === value.toLocaleLowerCase())) return roomGameMessage("این دسته از قبل وجود دارد.");
  if (roomGameState.categories.length >= 12) return roomGameMessage("حداکثر ۱۲ دسته می‌توانی داشته باشی.");
  roomGameState.categories = [...roomGameState.categories, value];
  input.value = "";
  renderRoomGame(roomGameState);
});

roomGameEl("gameSaveCategories")?.addEventListener("click", async () => {
  if (!roomGameState || !isLeader()) return;
  const response = await roomGameEmit("game-set-categories", {categories:roomGameState.categories});
  roomGameMessage(response.ok ? "دسته‌های بازی ذخیره شد." : (response.error || "ذخیره دسته‌ها انجام نشد."));
});

roomGameEl("gameStartRound")?.addEventListener("click", async () => {
  if (roomGameState && isLeader()) {
    const saved = await roomGameEmit("game-set-categories", {categories:roomGameState.categories});
    if (!saved.ok) return roomGameMessage(saved.error || "ذخیره دسته‌ها انجام نشد.");
  }
  const response = await roomGameEmit("game-start-round");
  roomGameMessage(response.ok ? "دور تازه شروع شد؛ حرف بازی برای همه یکسان است." : (response.error || "شروع بازی انجام نشد."));
});

roomGameEl("gameFinishRound")?.addEventListener("click", async () => {
  const response = await roomGameEmit("game-finish-round");
  roomGameMessage(response.ok ? "پاسخ‌دهی تمام شد؛ داوری آغاز شد." : (response.error || "پایان دور انجام نشد."));
});

roomGameEl("gameNextRound")?.addEventListener("click", async () => {
  const response = await roomGameEmit("game-next-round");
  roomGameMessage(response.ok ? "دور بعدی شروع شد." : (response.error || "شروع دور بعد انجام نشد."));
});

roomGameEl("gameReset")?.addEventListener("click", async () => {
  if (!confirm("امتیازهای بازی پاک شوند و بازی از ابتدا شروع شود؟")) return;
  const response = await roomGameEmit("game-reset");
  roomGameMessage(response.ok ? "بازی از ابتدا آماده شد." : (response.error || "شروع دوباره انجام نشد."));
});

socket.on("room-game-state", renderRoomGame);
socket.on("room-state", state => {
  if (state?.game) renderRoomGame(state.game);
});
