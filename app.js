(() => {
  const MAX_QUESTIONS_DEFAULT = 21;
  const VOICE_MODE_STORAGE_KEY = "barkoba_voice_mode_v1";

  // ===========================================================================
  // KÉRDÉS-GRÁF (LOGIKAI KIZÁRÁSOK)
  // ===========================================================================
  const ANIMAL_ONLY_QUESTIONS = [7, 8, 9, 10, 25, 28, 35, 36, 39, 40, 41, 42, 43, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 62];
  const OBJECT_ONLY_QUESTIONS = [12, 13, 14, 15, 16, 17, 18, 19, 21, 23, 30, 31, 33, 34, 67];
  const COLOR_QUESTIONS = [56, 57, 58, 59, 60, 61, 63, 64, 65];

  const QUESTION_GRAPH_EXCLUSIONS = {
    "1:1": [2, ...OBJECT_ONLY_QUESTIONS, 26, 27, 32, 66],
    "1:0": [...ANIMAL_ONLY_QUESTIONS],
    "2:1": [1, ...ANIMAL_ONLY_QUESTIONS],
    "2:0": [13, 14, 15, 18, 19, 21, 31, 33, 34, 67],
    "26:1": [1, 2, ...ANIMAL_ONLY_QUESTIONS, ...OBJECT_ONLY_QUESTIONS, 5, 6, 11, 29, 44],
    "26:0": [27, 32, 66],
    "11:0": [51, 52, 53, 54, 55],
    "51:1": [11, 52, 53, 54, 55],
    "52:1": [11, 51, 53, 54, 55],
    "53:1": [11, 51, 52, 54, 55],
    "54:1": [11, 51, 52, 53, 55],
    "55:1": [11, 51, 52, 53, 54],
    "3:1": [4],
    "3:0": [30],
    "4:1": [3, 30],
    "30:1": [3, 4],
    "29:0": [6, 39, 54, 55],
    "7:0": [25],
    "25:1": [7, 42, 43, 44],
    "42:1": [25, 43],
    "43:1": [25, 42],
    "10:1": [41],
    "41:1": [10],
    "35:1": [36, 9, 44],
    "36:0": [35],
  };

  // Azonos szintű kérdéscsoportok a változatosabb sorrendhez
  const QUESTION_LEVEL_GROUPS = [
    [1, 2],                              // Főkategória
    [3, 4, 30],                           // Méret
    [7, 24, 25, 28, 42, 43, 44],          // Élőhely / környezet
    [12, 13, 14, 34],                     // Anyag
    [16, 17, 18, 19, 31, 67],             // Használat / helyiség (tárgy)
    [51, 52, 53, 54, 55],                 // Állathang
    COLOR_QUESTIONS,                      // Színek
    [8, 20, 22, 37, 38, 46, 49, 50, 62],  // Külső / testfelépítés
  ];

  for (const cid of COLOR_QUESTIONS) {
    QUESTION_GRAPH_EXCLUSIONS[`${cid}:1`] = COLOR_QUESTIONS.filter((other) => other !== cid);
  }

  function getExcludedQuestions(history) {
    const excluded = new Set();
    for (const entry of history) {
      if (entry.answer === 0 || entry.answer === 1) {
        const key = `${entry.question_id}:${entry.answer}`;
        const list = QUESTION_GRAPH_EXCLUSIONS[key] || [];
        for (const qid of list) excluded.add(qid);
      }
    }
    return excluded;
  }

  // ===========================================================================
  // TUDÁSBÁZIS + LOCALSTORAGE ÖNTANULÁS
  // ===========================================================================
  function getAllItems() {
    return (window.BARKOBA_DATA && window.BARKOBA_DATA.items) || [];
  }

  function getAllQuestions() {
    return (window.BARKOBA_DATA && window.BARKOBA_DATA.questions) || [];
  }

  // ===========================================================================
  // PONTOZÓS / FELEZŐS JÁTÉKLOGIKA
  // ===========================================================================
  function scoreItems(items, history, rejectedIds) {
    const weights = new Map();
    for (const it of items) {
      weights.set(it.id, rejectedIds.has(it.id) ? 0.0 : 1.0);
    }

    for (const entry of history) {
      if (entry.answer === null || entry.answer === undefined) continue;
      const qKey = String(entry.question_id);
      for (const it of items) {
        const w = weights.get(it.id);
        if (w === 0) continue;
        const dbAns = it.answers ? it.answers[qKey] : undefined;
        if (dbAns === undefined || dbAns === null) {
          weights.set(it.id, w * 0.92);
        } else if (dbAns === entry.answer) {
          weights.set(it.id, w * 1.0);
        } else if (dbAns === 2 || entry.answer === 2) {
          weights.set(it.id, w * 0.65);
        } else {
          weights.set(it.id, w * 0.12);
        }
      }
    }

    let total = 0;
    for (const w of weights.values()) total += w;
    if (total === 0) total = 1;

    const scored = items.map((it) => {
      const w = weights.get(it.id);
      return {
        id: it.id,
        name: it.name,
        category: it.category,
        weight: w,
        prob: w / total,
      };
    });

    scored.sort((a, b) => b.prob - a.prob);
    return scored;
  }

  function selectBestQuestion(scoredItems, questions, askedIds, excludedIds) {
    const blocked = new Set([...askedIds, ...excludedIds]);
    const unasked = questions.filter((q) => !blocked.has(q.id));
    if (unasked.length === 0) return null;

    const maxWeight = scoredItems.length > 0 ? scoredItems[0].weight : 1.0;
    let topCandidates = scoredItems.filter((it) => it.weight >= maxWeight * 0.20);
    if (topCandidates.length === 0) topCandidates = scoredItems;

    let topProbSum = 0;
    for (const it of topCandidates) topProbSum += it.prob;
    if (topProbSum === 0) topProbSum = 1;

    const itemMap = new Map(getAllItems().map((it) => [it.id, it]));
    let bestQ = null;
    let bestScore = -1;

    const scoredCandidates = [];

    for (const q of unasked) {
      const qKey = String(q.id);
      let pYes = 0;
      let pNo = 0;
      let pMaybe = 0;

      for (const cand of topCandidates) {
        const normP = cand.prob / topProbSum;
        const fullItem = itemMap.get(cand.id);
        const ans = fullItem && fullItem.answers ? fullItem.answers[qKey] : undefined;
        if (ans === 1) pYes += normP;
        else if (ans === 0) pNo += normP;
        else if (ans === 2) pMaybe += normP;
      }

      const splitScore = 2.0 * Math.min(pYes, pNo) + 0.05 * (pYes + pNo) + 0.01 * pMaybe;
      if (splitScore > bestScore) {
        bestScore = splitScore;
        bestQ = q;
      }
      if (splitScore > 0.001) {
        scoredCandidates.push({ q, score: splitScore });
      }
    }

    if (bestScore <= 0.001) return null;

    if (scoredCandidates.length > 1) {
      scoredCandidates.sort((a, b) => b.score - a.score);
      let pool = [];
      if (askedIds.size === 0) {
        const specificSet = new Set([...ANIMAL_ONLY_QUESTIONS, ...OBJECT_ONLY_QUESTIONS]);
        pool = scoredCandidates
          .filter((c) => !specificSet.has(c.q.id) && c.score >= bestScore * 0.55)
          .slice(0, 7);
      } else {
        const sameGroup = QUESTION_LEVEL_GROUPS.find((grp) => grp.includes(bestQ.id));
        if (sameGroup) {
          const groupSet = new Set(sameGroup);
          pool = scoredCandidates
            .filter((c) => groupSet.has(c.q.id) && c.score >= bestScore * 0.55)
            .slice(0, 5);
        }
      }
      if (pool.length <= 1) {
        pool = scoredCandidates
          .filter((c) => c.score >= bestScore * 0.85)
          .slice(0, 4);
      }
      if (pool.length > 1) {
        return pool[Math.floor(Math.random() * pool.length)].q;
      }
    }

    return bestQ;
  }

  function shouldGuess(scoredItems, history, nextQ, maxQ, minExtraQ) {
    if (!scoredItems.length || !nextQ || history.length >= maxQ) return true;
    if (history.length < minExtraQ) return false;

    const top = scoredItems[0];
    const secondProb = scoredItems.length > 1 ? scoredItems[1].prob : 0;

    if (history.length >= 3) {
      if (secondProb === 0 && top.weight > 0) return true;
      if (secondProb > 0 && top.prob / secondProb >= 5.0) return true;
    }
    if (history.length >= 4 && top.prob >= 0.62) return true;
    if (history.length >= 6 && secondProb > 0 && top.prob / secondProb >= 3.5) return true;
    return false;
  }

  // ===========================================================================
  // JÁTÉK ÁLLAPOT ÉS DOM
  // ===========================================================================
  let gameHistory = [];
  let rejectedIds = new Set();
  let maxQ = MAX_QUESTIONS_DEFAULT;
  let minExtraQ = 0;

  let currentQuestion = null;
  let currentGuess = null;
  let isGuessConfirming = false;
  let currentSpokenText = "";
  let currentAudioKeys = null;
  let activeAudio = null;
  let speechSessionId = 0;
  let isBusy = false;
  let isSpeaking = false;
  let recognition = null;
  let isListening = false;
  let restartTimer = null;

  const introView = document.getElementById("introView");
  const readyBtn = document.getElementById("readyBtn");
  const introMicStatus = document.getElementById("introMicStatus");
  const gameView = document.getElementById("gameView");
  const endView = document.getElementById("endView");
  const endMicStatus = document.getElementById("endMicStatus");
  const progressText = document.getElementById("progressText");
  const progressFill = document.getElementById("progressFill");
  const ttsBadge = document.getElementById("ttsBadge");
  const questionTextEl = document.getElementById("questionText");
  const micStatusEl = document.getElementById("micStatus");
  const micCheckbox = document.getElementById("micCheckbox");
  const soundCheckbox = document.getElementById("soundCheckbox");
  const voiceModeSelect = document.getElementById("voiceModeSelect");
  const replayTtsBtn = document.getElementById("replayTtsBtn");
  const restartTopBtn = document.getElementById("restartTopBtn");
  const answerButtons = document.querySelectorAll(".ans-btn[data-answer]");

  const guessBadge = document.getElementById("guessBadge");
  const guessTitle = document.getElementById("guessTitle");
  const guessSub = document.getElementById("guessSub");
  const confirmGuessButtons = document.getElementById("confirmGuessButtons");
  const guessYesBtn = document.getElementById("guessYesBtn");
  const guessNoBtn = document.getElementById("guessNoBtn");
  const celebrationBox = document.getElementById("celebrationBox");
  const giveUpBox = document.getElementById("giveUpBox");
  const newGameBtn = document.getElementById("newGameBtn");

  function updateItemCountBadge() {
    const count = getAllItems().length;
    ttsBadge.textContent = `${count} dolog`;
  }
  updateItemCountBadge();

  // ===========================================================================
  // MAGYAROS MONDATOK ÉS NÉVELŐ
  // ===========================================================================
  function getArticle(word) {
    if (!word) return "a";
    const first = word.trim().charAt(0).toLowerCase();
    return "aáeéiíoóöőuúüű".includes(first) ? "az" : "a";
  }

  function formatGuessSentence(guess) {
    const name = guess.name;
    const art = getArticle(name);
    const lowerName = name.charAt(0).toLowerCase() + name.slice(1);
    if (guess.category === "Állat") return `Az állat, amire gondoltál, ${art} ${lowerName}?`;
    if (guess.category === "Étel") return `Az étel, amire gondoltál, ${art} ${lowerName}?`;
    if (guess.category === "Tárgy") return `A tárgy, amire gondoltál, ${art} ${lowerName}?`;
    return `Amire gondoltál, az ${art} ${lowerName}?`;
  }

  const THINKING_PHRASES = [
    "Most egy picit gondolkozom,",
    "Várj csak, töröm a fejem,",
    "Ez izgalmas! Hadd gondolkozzak,",
    "Pillanat, mindjárt megvan,",
  ];

  function pickThinkingPhrase() {
    return THINKING_PHRASES[Math.floor(Math.random() * THINKING_PHRASES.length)];
  }

  // ===========================================================================
  // BÖNGÉSZŐS TTS (SpeechSynthesis hu-HU)
  // ===========================================================================
  function cleanTextForTts(text) {
    return text
      .replace(/\s*\([^)]*\)/g, "")
      .replace(/\.{2,}|…/g, ",")
      .replace(/\bh+m+\b/gi, "ühüm")
      .replace(/,\s*mint\b/gi, " mint")
      .replace(/,\s*([?!.])/g, "$1")
      .replace(/\s+([?!.,])/g, "$1")
      .trim();
  }

  let cachedHuVoice = null;

  function scoreHungarianVoice(voice) {
    const name = (voice.name || "").toLowerCase();
    let score = 0;

    // Természetes / neurális / online hangok előnyben a robothangokkal szemben
    if (/natural|neural|online|google/.test(name) || !voice.localService) {
      score += 50;
    }

    // Ismert magyar női hangok előnyben
    if (/noemi|noémi|google magyar|anna|reka|réka|eszter|katalin|zsofia|zsófia|female|woman|nő/.test(name)) {
      score += 40;
    }

    // Ismert férfi / régebbi SAPI5 robothangok hátrasorolása
    if (/szabolcs|tamas|tamás|bence|male|man|férfi/.test(name)) {
      score -= 40;
    }

    if ((voice.lang || "").toLowerCase() === "hu-hu") {
      score += 5;
    }

    return score;
  }

  function pickBestHungarianVoice() {
    if (!("speechSynthesis" in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const huVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("hu"));
    if (!huVoices.length) return null;

    huVoices.sort((a, b) => scoreHungarianVoice(b) - scoreHungarianVoice(a));
    cachedHuVoice = huVoices[0];
    return cachedHuVoice;
  }

  if ("speechSynthesis" in window && typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      cachedHuVoice = null;
      pickBestHungarianVoice();
    });
  }

  // Hangforrás beállítás betöltése és mentése
  try {
    const savedMode = localStorage.getItem(VOICE_MODE_STORAGE_KEY);
    if (savedMode === "mp3" || savedMode === "tts") {
      voiceModeSelect.value = savedMode;
    }
  } catch (_) {}

  voiceModeSelect.addEventListener("change", () => {
    try {
      localStorage.setItem(VOICE_MODE_STORAGE_KEY, voiceModeSelect.value);
    } catch (_) {}
  });

  // Egyetlen újrahasznosított Audio elem mobil böngészők (iOS/Android) autoplay feloldásához
  const sharedAudio = new Audio();
  sharedAudio.preload = "auto";
  let audioUnlocked = false;

  function unlockMobileAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    try {
      sharedAudio.muted = true;
      const p = sharedAudio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          sharedAudio.pause();
          sharedAudio.muted = false;
        }).catch(() => {
          sharedAudio.muted = false;
        });
      } else {
        sharedAudio.muted = false;
      }
    } catch (_) {
      sharedAudio.muted = false;
    }
  }

  function stopAudio() {
    speechSessionId++;
    isSpeaking = false;
    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
      } catch (_) {}
      activeAudio = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  function speakWithSpeechSynthesis(text, finishOnce, sessionId) {
    if (!("speechSynthesis" in window) || sessionId !== speechSessionId) {
      finishOnce();
      return;
    }

    const cleaned = cleanTextForTts(text) || text;
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.lang = "hu-HU";
    utter.rate = 0.98;
    utter.pitch = 1.06;

    const huVoice = cachedHuVoice || pickBestHungarianVoice();
    if (huVoice) utter.voice = huVoice;

    utter.onend = finishOnce;
    utter.onerror = finishOnce;
    window.speechSynthesis.speak(utter);

    // Biztonsági időkorlát, ha a böngésző speechSynthesis onend nem tüzelne
    setTimeout(finishOnce, Math.min(9000, Math.max(2500, cleaned.length * 110)));
  }

  function playAudioQueue(keys, index, sessionId, onAllDone, onFallback) {
    if (sessionId !== speechSessionId) return;
    if (index >= keys.length) {
      onAllDone();
      return;
    }

    const audio = sharedAudio;
    activeAudio = audio;
    let settled = false;
    let safetyTimer = null;

    const cleanup = () => {
      if (safetyTimer) clearTimeout(safetyTimer);
      audio.onended = null;
      audio.onerror = null;
      if (activeAudio === audio) activeAudio = null;
    };

    const next = () => {
      if (settled) return;
      settled = true;
      cleanup();
      playAudioQueue(keys, index + 1, sessionId, onAllDone, onFallback);
    };

    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      onFallback();
    };

    audio.onended = next;
    audio.onerror = fail;
    safetyTimer = setTimeout(next, 9000);
    audio.src = `audio/${keys[index]}`;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(fail);
    }
  }

  function speakText(text, afterSpeechCallback, audioKeys = null) {
    currentSpokenText = text;
    currentAudioKeys = Array.isArray(audioKeys) && audioKeys.length ? audioKeys : null;
    stopAudio();
    stopListening();

    const sessionId = speechSessionId;
    let finished = false;
    const finishOnce = () => {
      if (finished || sessionId !== speechSessionId) return;
      finished = true;
      isSpeaking = false;
      if (typeof afterSpeechCallback === "function") afterSpeechCallback();
    };

    if (!soundCheckbox.checked) {
      finishOnce();
      return;
    }

    isSpeaking = true;

    const useMp3 = voiceModeSelect && voiceModeSelect.value === "mp3";
    if (useMp3 && currentAudioKeys) {
      playAudioQueue(
        currentAudioKeys,
        0,
        sessionId,
        finishOnce,
        () => speakWithSpeechSynthesis(text, finishOnce, sessionId)
      );
      return;
    }

    speakWithSpeechSynthesis(text, finishOnce, sessionId);
  }

  replayTtsBtn.addEventListener("click", () => {
    if (currentSpokenText) {
      speakText(
        currentSpokenText,
        () => {
          if (micCheckbox.checked && getActiveMode() !== "done") {
            startListening();
          }
        },
        currentAudioKeys
      );
    }
  });

  // ===========================================================================
  // HANGFELISMERÉS (Web Speech API hu-HU)
  // ===========================================================================
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  function getActiveMode() {
    if (!introView.classList.contains("hidden")) return "intro";
    if (!gameView.classList.contains("hidden")) return "game";
    if (!endView.classList.contains("hidden") && isGuessConfirming) return "confirm";
    return "done";
  }

  function setMicStatus(text, cls = "") {
    const mode = getActiveMode();
    let target = micStatusEl;
    if (mode === "intro") target = introMicStatus;
    else if (mode === "confirm") target = endMicStatus;
    target.textContent = text;
    target.className = cls ? `mic-status ${cls}` : "mic-status";
  }

  function stopListening() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (recognition && isListening) {
      try {
        recognition.abort();
      } catch (_) {}
    }
    isListening = false;
    introMicStatus.classList.remove("listening");
    micStatusEl.classList.remove("listening");
    endMicStatus.classList.remove("listening");
  }

  function hasWholeWord(text, phrase) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[\\s,.!?„"'])${escaped}($|[\\s,.!?„"'])`, "i");
    return re.test(text);
  }

  function matchReadyKeyword(transcript) {
    const text = transcript.toLowerCase().trim();
    const readyWords = ["oké", "okés", "okay", "megvan", "kész", "mehet", "indulhat", "kezdhetjük"];
    return readyWords.some((w) => hasWholeWord(text, w));
  }

  function matchVoiceKeyword(transcript) {
    const text = transcript.toLowerCase().trim();
    const unknownWords = ["nem tudom", "passz", "fogalmam sincs", "nemtom"];
    const maybeWords = ["talán", "attól függ", "néha", "lehet", "esetleg"];
    const yesWords = ["igen", "persze", "ja", "aha", "bizony", "úgy van", "oké", "okés"];
    const noWords = ["nem", "dehogy", "nincs", "soha", "semmiképp"];

    if (unknownWords.some((w) => hasWholeWord(text, w))) return "unknown";
    if (maybeWords.some((w) => hasWholeWord(text, w))) return "maybe";
    if (yesWords.some((w) => hasWholeWord(text, w))) return "yes";
    if (noWords.some((w) => hasWholeWord(text, w))) return "no";
    return null;
  }

  function scheduleRestart(delayMs = 300) {
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (micCheckbox.checked && !isBusy && !isSpeaking && getActiveMode() !== "done") {
        startListening();
      }
    }, delayMs);
  }

  function startListening() {
    const mode = getActiveMode();
    if (!micCheckbox.checked || mode === "done" || isBusy || isSpeaking) return;
    if (!SpeechRecognition) {
      setMicStatus("Ez a böngésző nem támogatja a hangfelismerést (Chrome/Edge ajánlott).", "error");
      micCheckbox.checked = false;
      return;
    }

    stopListening();

    recognition = new SpeechRecognition();
    recognition.lang = "hu-HU";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;

    recognition.onstart = () => {
      isListening = true;
      setMicStatus("🎙️ Mikrofon indul...");
    };

    recognition.onaudiostart = () => {
      if (!isListening || !micCheckbox.checked) return;
      const m = getActiveMode();
      if (m === "intro") setMicStatus("🎙️ FIGYELEK! Mondd: „Oké!”", "listening");
      else if (m === "confirm") setMicStatus("🎙️ FIGYELEK! Mondd: Igen vagy Nem!", "listening");
      else if (m === "game") setMicStatus("🎙️ FIGYELEK! Mondd: Igen, Nem, Talán vagy Nem tudom!", "listening");
    };

    recognition.onaudioend = () => {
      introMicStatus.classList.remove("listening");
      micStatusEl.classList.remove("listening");
      endMicStatus.classList.remove("listening");
    };

    recognition.onresult = (event) => {
      const latestResult = event.results[event.results.length - 1];
      if (!latestResult) return;
      const activeMode = getActiveMode();
      let heardText = "";

      if (activeMode === "intro") {
        let readyMatched = false;
        for (let i = 0; i < latestResult.length; i++) {
          const alt = latestResult[i].transcript;
          if (!heardText) heardText = alt;
          if (matchReadyKeyword(alt)) {
            readyMatched = true;
            break;
          }
        }
        if (readyMatched) {
          stopListening();
          setMicStatus(`🗣️ Hallottam: "${heardText}" — Indulunk!`);
          beginQuestions();
        } else {
          setMicStatus(`🤔 Ezt hallottam: "${heardText}" — mondd, hogy „Oké!”`);
        }
        return;
      }

      if (activeMode === "confirm") {
        let matchedConfirm = null;
        for (let i = 0; i < latestResult.length; i++) {
          const alt = latestResult[i].transcript;
          if (!heardText) heardText = alt;
          const res = matchVoiceKeyword(alt);
          if (res === "yes" || res === "no") {
            matchedConfirm = res;
            break;
          }
        }
        if (matchedConfirm === "yes") {
          stopListening();
          setMicStatus(`🗣️ Hallottam: "${heardText}"`);
          guessYesBtn.click();
        } else if (matchedConfirm === "no") {
          stopListening();
          setMicStatus(`🗣️ Hallottam: "${heardText}"`);
          guessNoBtn.click();
        } else {
          setMicStatus(`🤔 Ezt hallottam: "${heardText}" — mondd, hogy Igen vagy Nem!`);
        }
        return;
      }

      let matched = null;
      for (let i = 0; i < latestResult.length; i++) {
        const alt = latestResult[i].transcript;
        if (!heardText) heardText = alt;
        matched = matchVoiceKeyword(alt);
        if (matched) break;
      }

      if (matched) {
        stopListening();
        setMicStatus(`🗣️ Hallottam: "${heardText}"`);
        submitAnswer(matched);
      } else {
        setMicStatus(`🤔 Ezt hallottam: "${heardText}" — próbáld újra vagy kattints!`);
      }
    };

    recognition.onerror = (event) => {
      isListening = false;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setMicStatus("Mikrofon engedély megtagadva. Használd a gombokat!", "error");
        micCheckbox.checked = false;
      } else if (event.error === "no-speech") {
        setMicStatus("Nem hallottam semmit, újra figyelek...");
        scheduleRestart(1200);
      } else if (event.error === "network") {
        setMicStatus("A böngésző beszédfelismerője internetkapcsolatot igényel.", "error");
      } else if (event.error !== "aborted") {
        setMicStatus("Mikrofon hiba, újra próbálom...");
        scheduleRestart(1200);
      }
    };

    recognition.onend = () => {
      isListening = false;
      introMicStatus.classList.remove("listening");
      micStatusEl.classList.remove("listening");
      endMicStatus.classList.remove("listening");
      if (!micCheckbox.checked || isBusy || isSpeaking || getActiveMode() === "done") {
        if (!micCheckbox.checked) {
          introMicStatus.textContent = "";
          micStatusEl.textContent = "";
          endMicStatus.textContent = "";
        }
      } else {
        scheduleRestart(1200);
      }
    };

    try {
      recognition.start();
    } catch (_) {}
  }

  micCheckbox.addEventListener("change", () => {
    if (micCheckbox.checked) {
      if (!SpeechRecognition) {
        setMicStatus("Ez a böngésző nem támogatja a hangfelismerést (Chrome/Edge ajánlott).", "error");
        micCheckbox.checked = false;
        return;
      }
      const micReadyText = "Bekapcsoltad a mikrofont! Mielőtt válaszolsz egy kérdésre, mindig várd meg, amíg megjelenik a zöld Figyelek felirat!";
      speakText(micReadyText, () => {
        if (micCheckbox.checked && getActiveMode() !== "done") startListening();
      }, ["mic_ready.mp3"]);
    } else {
      stopListening();
      introMicStatus.textContent = "";
      micStatusEl.textContent = "";
      endMicStatus.textContent = "";
    }
  });

  // ===========================================================================
  // JÁTÉK FOLYAMAT
  // ===========================================================================
  function setButtonsDisabled(disabled) {
    answerButtons.forEach((btn) => {
      btn.disabled = disabled;
    });
  }

  function showIntro(autoSpeak = false) {
    stopAudio();
    stopListening();
    currentQuestion = null;
    currentGuess = null;
    isGuessConfirming = false;
    isBusy = false;

    introView.classList.remove("hidden");
    gameView.classList.add("hidden");
    endView.classList.add("hidden");
    introMicStatus.textContent = "";
    micStatusEl.textContent = "";
    endMicStatus.textContent = "";

    const introPrompt = "Szia! Gondolj egy állatra vagy egy tárgyra! Ha hanggal szeretnél játszani, kapcsold be a mikrofont! Ha megvan, mire gondolsz, mondd, hogy oké, vagy nyomd meg a gombot!";
    currentSpokenText = introPrompt;
    currentAudioKeys = ["intro.mp3"];

    if (autoSpeak) {
      speakText(introPrompt, () => {
        if (micCheckbox.checked && getActiveMode() === "intro") startListening();
      }, ["intro.mp3"]);
    } else if (micCheckbox.checked) {
      startListening();
    }
  }

  function beginQuestions() {
    stopAudio();
    stopListening();
    gameHistory = [];
    rejectedIds = new Set();
    maxQ = MAX_QUESTIONS_DEFAULT;
    minExtraQ = 0;
    isGuessConfirming = false;

    introView.classList.add("hidden");
    gameView.classList.remove("hidden");
    endView.classList.add("hidden");
    celebrationBox.classList.add("hidden");
    giveUpBox.classList.add("hidden");
    confirmGuessButtons.classList.remove("hidden");
    guessSub.classList.remove("hidden");
    micStatusEl.textContent = "";
    setButtonsDisabled(false);

    const items = getAllItems();
    const questions = getAllQuestions();
    const scored = scoreItems(items, gameHistory, rejectedIds);
    const firstQ = selectBestQuestion(scored, questions, new Set(), new Set());
    showQuestion(firstQ, 1, maxQ);
  }

  function showQuestion(question, qNum, currentMaxQ) {
    currentQuestion = question;
    progressText.textContent = `${qNum}. kérdés / ${currentMaxQ}`;
    const pct = Math.min(100, Math.max(5, Math.round((qNum / currentMaxQ) * 100)));
    progressFill.style.width = `${pct}%`;

    const reactions = [
      "Értem! ",
      "Aha, szóval így állunk! ",
      "Ez érdekes! ",
      "Jó, akkor nézzük a következőt! ",
    ];
    let spoken = question.text;
    let audioKeys = [`q_${question.id}.mp3`];
    if (qNum > 1 && qNum % 4 === 0) {
      const rIdx = Math.floor(Math.random() * reactions.length);
      spoken = reactions[rIdx] + question.text;
      audioKeys = [`react_${rIdx}.mp3`, `q_${question.id}.mp3`];
    }

    questionTextEl.textContent = question.text;
    speakText(spoken, () => {
      if (micCheckbox.checked) startListening();
    }, audioKeys);
  }

  function submitAnswer(answerKey) {
    if (isBusy || !currentQuestion) return;
    isBusy = true;
    setButtonsDisabled(true);
    stopListening();

    const ansMap = { yes: 1, no: 0, maybe: 2, unknown: null };
    const ansVal = ansMap[answerKey];

    gameHistory = gameHistory.filter((h) => h.question_id !== currentQuestion.id);
    gameHistory.push({ question_id: currentQuestion.id, answer: ansVal });

    const items = getAllItems();
    const questions = getAllQuestions();
    const scored = scoreItems(items, gameHistory, rejectedIds);
    const askedIds = new Set(gameHistory.map((h) => h.question_id));
    const excludedIds = getExcludedQuestions(gameHistory);
    const nextQ = selectBestQuestion(scored, questions, askedIds, excludedIds);

    isBusy = false;
    setButtonsDisabled(false);

    if (shouldGuess(scored, gameHistory, nextQ, maxQ, minExtraQ)) {
      const top = scored[0] || { id: null, name: "Valami különleges", category: "Egyéb", prob: 0 };
      showGuessWithThinking(top);
    } else {
      showQuestion(nextQ, gameHistory.length + 1, maxQ);
    }
  }

  function showGuessWithThinking(guess) {
    stopListening();
    const thinkIdx = Math.floor(Math.random() * THINKING_PHRASES.length);
    const thinkingText = THINKING_PHRASES[thinkIdx];
    questionTextEl.textContent = `🦉 ${thinkingText}`;
    micStatusEl.textContent = "";

    let shown = false;
    const revealGuess = () => {
      if (shown) return;
      shown = true;
      showGuess(guess);
    };

    // Mobilon akkor is jelenjen meg a tipp, ha a TTS/hang nem jelez vissza
    const fallbackTimer = setTimeout(revealGuess, 2600);

    speakText(thinkingText, () => {
      clearTimeout(fallbackTimer);
      setTimeout(revealGuess, 250);
    }, [`think_${thinkIdx}.mp3`]);
  }

  function showGuess(guess) {
    stopListening();
    currentGuess = guess;
    isGuessConfirming = true;
    gameView.classList.add("hidden");
    endView.classList.remove("hidden");
    confirmGuessButtons.classList.remove("hidden");
    guessSub.classList.remove("hidden");
    endMicStatus.textContent = "";

    const sentence = formatGuessSentence(guess);
    const baseItems = (window.BARKOBA_DATA && window.BARKOBA_DATA.items) || [];
    const isBuiltIn = guess && guess.id !== null && baseItems.some((it) => it.id === guess.id);
    const audioKeys = isBuiltIn ? [`item_${guess.id}.mp3`] : null;
    guessBadge.textContent = `Kategória: ${guess.category}`;
    guessTitle.textContent = sentence;
    speakText(sentence, () => {
      if (micCheckbox.checked && getActiveMode() === "confirm") startListening();
    }, audioKeys);
  }

  answerButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      unlockMobileAudio();
      submitAnswer(btn.dataset.answer);
    });
  });

  guessYesBtn.addEventListener("click", () => {
    isGuessConfirming = false;
    stopListening();
    endMicStatus.textContent = "";
    confirmGuessButtons.classList.add("hidden");
    guessSub.classList.add("hidden");
    celebrationBox.classList.remove("hidden");
    speakText("Szuper! Eltaláltam! Nagyon ügyesen játszottál!", null, ["win.mp3"]);
  });

  guessNoBtn.addEventListener("click", () => {
    isGuessConfirming = false;
    stopListening();
    endMicStatus.textContent = "";
    confirmGuessButtons.classList.add("hidden");
    guessSub.classList.add("hidden");

    if (currentGuess && currentGuess.id !== null) {
      rejectedIds.add(currentGuess.id);
    }

    const items = getAllItems();
    const questions = getAllQuestions();
    const askedIds = new Set(gameHistory.map((h) => h.question_id));
    const excludedIds = getExcludedQuestions(gameHistory);
    const scored = scoreItems(items, gameHistory, rejectedIds);
    const nextQ = selectBestQuestion(scored, questions, askedIds, excludedIds);

    if (rejectedIds.size <= 2 && nextQ && scored.some((it) => it.weight > 0)) {
      maxQ = Math.min(questions.length, gameHistory.length + 4);
      minExtraQ = Math.min(maxQ, gameHistory.length + 2);
      endView.classList.add("hidden");
      gameView.classList.remove("hidden");
      currentQuestion = nextQ;
      const qNum = gameHistory.length + 1;
      progressText.textContent = `${qNum}. kérdés / ${maxQ}`;
      const pct = Math.min(100, Math.max(5, Math.round((qNum / maxQ) * 100)));
      progressFill.style.width = `${pct}%`;
      questionTextEl.textContent = nextQ.text;

      speakText(`Akkor még próbálkozom! Kérdezek még párat! ${nextQ.text}`, () => {
        if (micCheckbox.checked) startListening();
      }, ["retry.mp3", `q_${nextQ.id}.mp3`]);
      return;
    }

    giveUpBox.classList.remove("hidden");
    speakText("Ó, ezúttal kifogtál rajtam! Szép volt, legközelebb biztosan kitalálom!", null, ["giveup.mp3"]);
  });

  readyBtn.addEventListener("click", () => {
    unlockMobileAudio();
    beginQuestions();
  });
  restartTopBtn.addEventListener("click", () => {
    unlockMobileAudio();
    showIntro(true);
  });
  newGameBtn.addEventListener("click", () => {
    unlockMobileAudio();
    showIntro(true);
  });

  showIntro(false);
})();
