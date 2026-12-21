/**
 * Voice Assistant for Classroom Management - Lớp 1/8 Trường TH Tiểu La
 * Chế độ Micro Nhận Diện Giọng Nói Tự Động Tìm Tên Học Sinh Cộng / Trừ Điểm Trong Giờ Dạy
 * Thiết kế chuẩn theo cú pháp: [Cộng / Trừ] + [Tên học sinh] + [Số điểm]
 * Tự động sửa lỗi nhận diện âm thanh thường gặp (VD: "Trừ Gia Hưng 5 điểm" bị nghe thành "Trần Gia Hưng 5 điểm")
 */

(function () {
  'use strict';

  // Chuẩn hóa chuỗi tiếng Việt loại bỏ dấu phục vụ tìm kiếm thông minh
  function removeVietnameseTones(str) {
    if (!str) return '';
    return str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .trim();
  }

  // Chuyển đổi âm vị học tiếng Việt (Fuzzy Phonetic Key)
  // Xử lý các lỗi nhận diện STT điển hình: m/n cuối từ (Lam -> Lan, Trân -> Trâm, Tâm -> Tân), c/k/kh đầu từ, d/gi/r đầu từ, i/y đồng âm
  function toPhoneticKey(str) {
    if (!str) return '';
    let s = removeVietnameseTones(str).toLowerCase();
    s = s.replace(/\bkh/g, 'c');
    s = s.replace(/\b(?:k|c)/g, 'c');
    s = s.replace(/\b(?:d|gi|r)/g, 'd');
    s = s.replace(/(?:m|n)\b/g, 'n');
    s = s.replace(/y/g, 'i');
    return s;
  }


  // ===== So khớp mờ tên học sinh (máy nghe nhầm tên thành từ khác) =====
  // Chuẩn hóa một tiếng về dạng âm gần: bỏ dấu thanh, gộp âm đầu dễ nhầm
  // (c/k/q/kh, g/gh, ng/ngh, d/gi/r, s/x, ch/tr, l/n, ph/f, th/t, v/d),
  // gộp âm cuối dễ nhầm (m/n/ng/nh, c/t/p/ch) và vần gần giống.
  function phoneticSyllable(word) {
    let w = removeVietnameseTones(word || '').replace(/[^a-z]/g, '').replace(/y/g, 'i');
    if (!w) return '';
    const initials = [
      [/^ngh/, 'ng'], [/^ng/, 'ng'], [/^kh/, 'c'], [/^qu/, 'c'], [/^[ckq]/, 'c'],
      [/^gh/, 'g'], [/^gi/, 'd'], [/^[dr]/, 'd'], [/^v/, 'd'],
      [/^[sx]/, 's'], [/^(?:ch|tr)/, 'ch'], [/^[ln]/, 'n'], [/^ph/, 'f'], [/^th/, 't']
    ];
    for (const [re, rep] of initials) { if (re.test(w)) { w = w.replace(re, rep); break; } }
    // Âm cuối dễ nhầm khi nghe
    w = w.replace(/(?:nh|ng|m|n)$/, 'n').replace(/(?:ch|c|t|p)$/, 't');
    // Vần gần giống
    w = w.replace(/uo/g, 'o').replace(/ie/g, 'e').replace(/ia/g, 'a')
         .replace(/ai$/, 'a').replace(/ay$/, 'a').replace(/ao$/, 'o')
         .replace(/au$/, 'o').replace(/eo$/, 'o').replace(/iu$/, 'u')
         .replace(/ui$/, 'u').replace(/oi$/, 'o').replace(/ei$/, 'e');
    return w;
  }

  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // Điểm giống nhau 0..1 giữa tiếng nghe được và tiếng trong tên thật
  function syllableScore(heard, real) {
    const h = phoneticSyllable(heard), r = phoneticSyllable(real);
    if (!h || !r) return 0;
    if (h === r) return 1;
    const dist = levenshtein(h, r);
    let score = 1 - dist / Math.max(h.length, r.length);
    if (h[0] === r[0]) score += 0.08; // cùng âm đầu (sau chuẩn hóa) đáng tin hơn
    return Math.max(0, Math.min(1, score));
  }

  // Điểm khớp đoạn chữ nghe được với một tên học sinh:
  // thử tên đầy đủ, 2 tiếng cuối, tên chính (tiếng cuối), họ+tên chính.
  function studentNameScore(heardWords, studentName) {
    const nameWords = removeVietnameseTones(studentName || '').split(/\s+/).filter(Boolean);
    if (!heardWords.length || !nameWords.length) return 0;
    const variants = [nameWords];
    if (nameWords.length >= 3) variants.push(nameWords.slice(-2));
    if (nameWords.length >= 2) variants.push([nameWords[0], nameWords[nameWords.length - 1]]);
    variants.push([nameWords[nameWords.length - 1]]);
    let best = 0;
    for (const variant of variants) {
      // Căn đoạn nghe với variant theo tiếng cuối (tên chính quan trọng nhất)
      const pairs = [];
      for (let i = 1; i <= Math.min(heardWords.length, variant.length); i++) {
        pairs.push([heardWords[heardWords.length - i], variant[variant.length - i]]);
      }
      if (!pairs.length) continue;
      let sum = 0, lastScore = 0;
      pairs.forEach(([h, r], idx) => {
        const sc = syllableScore(h, r);
        sum += sc * (idx === 0 ? 2 : 1); // tiếng cuối (tên chính) nặng gấp đôi
        if (idx === 0) lastScore = sc;
      });
      let score = sum / (pairs.length + 1);
      // Chỉ đọc tên chính mà trùng nhiều bé thì điểm bị trừ ở bước xếp hạng bên ngoài
      if (variant.length === 1 && heardWords.length === 1) score = Math.min(score, 0.92);
      // Nghe đủ 2-3 tiếng mà chỉ khớp tiếng cuối: không được ngang điểm khớp cả tên
      if (variant.length < heardWords.length) score = Math.min(score, 0.8);
      if (variant.length === nameWords.length && heardWords.length >= variant.length && lastScore >= 0.99) score = Math.max(score, 0.97);
      if (lastScore < 0.5) score *= 0.7;
      // Đoạn nghe dài hơn tên nhiều khả năng chứa từ thừa/lí do
      if (heardWords.length > variant.length + 1) score *= 0.92;
      if (score > best) best = score;
    }
    return best;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Keep raw transcript intact (trim punctuation and extra spaces only, never alter or inject words)
  function normalizeTranscript(rawTranscript) {
    if (!rawTranscript) return '';
    return rawTranscript
      .trim()
      .replace(/^[-–—.…,:;!?~"'\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Chuyển đổi từ ngữ chỉ số lượng tiếng Việt thành số
  function parseVietnameseNumber(text) {
    if (!text) return null;
    const rawLower = text.toLowerCase().replace(/\b(?:tổ|to|nhóm|nhom)\s+[1-4]\b/gi, ' ');

    // Tìm số dạng chữ số trực tiếp: 1, 2, 5, 10, ...
    const digitMatch = rawLower.match(/\b(\d+)\s*(?:điểm|diem|sao|star|d|p)?\b/);
    if (digitMatch) {
      return parseInt(digitMatch[1], 10);
    }

    // Protect "tâm" (circumflex â) so it is never confused with "tám" (8) after tone stripping
    let clean = removeVietnameseTones(rawLower.replace(/tâm/gi, ' ___tam_word___ '));
    clean = clean.replace(/\b(?:to|nhom)\s+[1-4]\b/gi, ' ');

    const numMap = {
      'muoi lam': 15, 'hai muoi': 20,
      'nua': 1, 'mot': 1,
      'hai': 2, 'ba': 3, 'bon': 4,
      'nam': 5, 'sau': 6, 'bay': 7,
      'tam': 8, 'chin': 9, 'muoi': 10
    };

    for (const [w, n] of Object.entries(numMap)) {
      if (new RegExp('\\b' + w + '\\s*(?:diem|sao)?\\b', 'i').test(clean)) {
        return n;
      }
    }

    return null;
  }

  // Nối danh sách tên học sinh theo ngữ pháp tiếng Việt tự nhiên:
  // 1 bé: "Minh An"
  // 2 bé: "Minh An và Bảo Hân"
  // 3+ bé: "Minh An, Bảo Hân và Gia Hưng"
  function formatStudentNamesList(studentList) {
    if (!studentList || !studentList.length) return '';
    const names = studentList.map(s => (s && s.name ? s.name.trim() : String(s)));
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} và ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} và ${names[names.length - 1]}`;
  }

  class VoiceAssistant {
    constructor() {
      this.recognition = null;
      this.isListening = false;
      this.isSupported = false;
      this.synth = window.speechSynthesis || null;
      this.cachedVoices = [];
      this.audioPlayer = null;
      this.lastTranscript = '';

      // Động cơ nhận diện: 'webspeech' (mặc định) hoặc 'whisper' (Groq Whisper AI)
      this.engine = localStorage.getItem('vltk_voice_engine') || 'webspeech';
      this.groqApiKey = localStorage.getItem('vltk_groq_api_key') || '';
      this.mediaRecorder = null;
      this.audioChunks = [];
      this.isWhisperRecording = false;

      // Quản lý streaming văn bản thời gian thực và debounce chốt câu
      this.speechFinalDebounceTimer = null;
      this.currentInterimText = '';
      this.sessionPrefixText = '';
      this.lastSessionFinal = '';
      this._lastChipActionTime = 0;
      this.isManualStop = false;
      this.autoRestartCount = 0;
      this.autoRestartWindowStart = 0;
      this.networkRetryCount = 0;
      this.restartTimer = null;
      this.pendingExecutionCmd = null;
      this.pendingExecutionStudents = null;
      this.pendingExecutionTimer = null;
      // Chế độ thẻ Cộng/Trừ (2026-12-21): cô bấm thẻ trước, chỉ đọc tên bé + số điểm.
      // Mic nghe liên tục, KHÔNG tự chốt; chỉ bấm ➤ Gửi mới ngắt và thực thi, ✖ Hủy mới bỏ.
      this.selectedAction = 'add'; // 'add' | 'subtract', mặc định Cộng mỗi lần mở mic
      this.cardSessionActive = false; // phiên nghe theo thẻ đang mở (kể cả lúc tạm dừng để sửa từ)
      this.isEditingWord = false;
      this.normalizeTranscript = normalizeTranscript;
      this.nameOverrideId = null; // bé cô bấm đổi khi có 2 bé tên gần nhau
      this.nameOverrideText = '';

      this.loadVoices();
      if (this.synth && this.synth.onvoiceschanged !== undefined) {
        this.synth.onvoiceschanged = () => this.loadVoices();
      }

      this.init();
    }

    loadVoices() {
      if (!this.synth) return;
      try {
        const v = this.synth.getVoices();
        if (v && v.length) {
          this.cachedVoices = v;
        }
      } catch (e) { }
    }

    getAudioPlayer() {
      if (!this.audioPlayer) {
        this.audioPlayer = document.getElementById('voiceFeedbackAudio');
      }
      if (!this.audioPlayer) {
        this.audioPlayer = document.createElement('audio');
        this.audioPlayer.id = 'voiceFeedbackAudio';
        this.audioPlayer.setAttribute('referrerpolicy', 'no-referrer');
        this.audioPlayer.style.display = 'none';
        this.audioPlayer.preload = 'auto';
        document.body.appendChild(this.audioPlayer);
      }
      return this.audioPlayer;
    }

    // Mở khóa âm thanh Web Audio và thẻ Audio TTS ngay khi người dùng chạm/bấm Micro
    unlockAudio() {
      if (window.soundFx) {
        if (typeof window.soundFx.unmute === 'function') window.soundFx.unmute();
        if (typeof window.soundFx.init === 'function') window.soundFx.init();
      }
      const player = this.getAudioPlayer();
      if (player) {
        player.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        const p = player.play();
        if (p !== undefined) {
          p.then(() => player.pause()).catch(() => { });
        }
      }
      this.loadVoices();
    }

    setEngine(engine) {
      this.engine = engine;
      localStorage.setItem('vltk_voice_engine', engine);
      this.updateEngineUi();
    }

    setGroqApiKey(key) {
      this.groqApiKey = (key || '').trim();
      localStorage.setItem('vltk_groq_api_key', this.groqApiKey);
      this.updateEngineUi();
    }

    updateEngineUi() {
      const btnWebSpeech = document.getElementById('btnEngineWebSpeech');
      const btnWhisper = document.getElementById('btnEngineWhisper');
      const statusBadge = document.getElementById('voiceEngineStatusBadge');
      const configArea = document.getElementById('whisperConfigArea');
      const keyStatus = document.getElementById('whisperKeyStatus');
      const inputKey = document.getElementById('inputGroqApiKey');

      const isWhisper = (this.engine === 'whisper');

      if (btnWebSpeech && btnWhisper) {
        if (isWhisper) {
          btnWhisper.style.background = '#7C3AED';
          btnWhisper.style.color = '#FFFFFF';
          btnWhisper.style.borderColor = '#7C3AED';
          btnWebSpeech.style.background = '#FFFFFF';
          btnWebSpeech.style.color = '#475569';
          btnWebSpeech.style.borderColor = '#CBD5E1';
        } else {
          btnWebSpeech.style.background = '#8B5CF6';
          btnWebSpeech.style.color = '#FFFFFF';
          btnWebSpeech.style.borderColor = '#8B5CF6';
          btnWhisper.style.background = '#FFFFFF';
          btnWhisper.style.color = '#475569';
          btnWhisper.style.borderColor = '#CBD5E1';
        }
      }

      if (statusBadge) {
        if (isWhisper) {
          statusBadge.innerHTML = this.groqApiKey ? '🟣 Groq Whisper (Sẵn sàng)' : '⚠️ Whisper (Chưa nhập Key)';
          statusBadge.style.background = this.groqApiKey ? '#F3E8FF' : '#FEF3C7';
          statusBadge.style.color = this.groqApiKey ? '#6B21A8' : '#B45309';
        } else {
          statusBadge.innerHTML = '🟢 Web Speech (Tối ưu)';
          statusBadge.style.background = '#DCFCE7';
          statusBadge.style.color = '#15803D';
        }
      }

      if (configArea) {
        configArea.style.display = isWhisper ? 'block' : 'none';
      }

      if (keyStatus) {
        if (this.groqApiKey) {
          keyStatus.innerHTML = '✅ Đã lưu Key (' + this.groqApiKey.substring(0, 7) + '...)';
          keyStatus.style.color = '#15803D';
        } else {
          keyStatus.innerHTML = '⚠️ Chưa có Key';
          keyStatus.style.color = '#B45309';
        }
      }

      if (inputKey && !inputKey.value && this.groqApiKey) {
        inputKey.value = this.groqApiKey;
      }
    }

    init() {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        console.warn('Trình duyệt không hỗ trợ Web Speech Recognition API.');
        this.isSupported = false;
        return;
      }

      this.isSupported = true;
      try {
        this.recognition = new SpeechRecognition();
        this.recognition.lang = 'vi-VN';
        // iOS Safari: continuous=true hay tự ngắt/không ổn định -> tắt, gom câu bằng auto-restart + sessionPrefixText
        const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        this.recognition.continuous = !isIOS;
        this.recognition.interimResults = true; // Bật stream thời gian thực để cô thấy chữ ngay khi nói
        this.recognition.maxAlternatives = 1; // Chỉ lấy phương án chính xác nhất, tránh phương án phụ gây thêm/sửa từ

        this.recognition.onstart = () => {
          this.isListening = true;
          this.updateUiState(true, 'webspeech');
        };

        this.recognition.onend = () => {
          const wasListening = this.isListening;
          const wasManualStop = this.isManualStop;
          clearTimeout(this.speechFinalDebounceTimer);
          this.isListening = false;

          const pendingText = (this.currentInterimText || '').trim();
          // Phiên thẻ Cộng/Trừ: mic tự ngắt thì tự nối lại nghe tiếp, KHÔNG tự chốt lệnh.
          // Chỉ bấm ➤ Gửi mới thực thi, ✖ Hủy mới bỏ (isManualStop).
          if (this.cardSessionActive && !wasManualStop && !this.isEditingWord) {
            if (this.tryAutoRestart(pendingText)) return;
          }
          this.updateUiState(false, 'webspeech');
          // Ngoài phiên thẻ (luồng cũ): giữ nguyên hành vi chốt câu đã nghe.
          if (!this.cardSessionActive && wasListening && !wasManualStop && pendingText && !this.pendingExecutionCmd) {
            this.currentInterimText = '';
            this.sessionPrefixText = '';
            this.processCommand(pendingText);
          }
        };

        this.recognition.onerror = (event) => {
          console.warn('Lỗi nhận diện Web Speech:', event.error);
          if (event.error === 'no-speech' || (event.error === 'aborted' && this.isManualStop)) {
            return; // onend sẽ tự khởi động lại nếu cô chưa bấm dừng
          }
          if (event.error === 'aborted' && this.isListening && !this.isManualStop) {
            return;
          }
          if (event.error === 'network' && !this.isManualStop && (this.cardSessionActive || this.networkRetryCount < 2)) {
            this.networkRetryCount++;
            if (this.networkRetryCount === 3) {
              this.showStatusToast('Mạng đang chập chờn, app vẫn đang cố nghe tiếp. Cô cứ nói tên bé và số điểm nhé!', '⚠️');
            }
            return; // thử lại qua onend (tự nối lại), chưa tắt mic
          }
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            this.cardSessionActive = false;
            this.isManualStop = true;
          }
          this.isListening = false;
          this.updateUiState(false, 'webspeech');
          this.updateActionCardsUi();
          this.updateCommandPreview();
          let errMsg = 'Không nhận diện được giọng nói.';
          if (event.error === 'not-allowed') {
            errMsg = 'Trình duyệt chưa được cấp quyền dùng Micro. Cô hãy bấm vào biểu tượng ổ khóa/camera trên thanh địa chỉ để BẬT Micro nhé!';
          } else if (event.error === 'network') {
            errMsg = 'Mạng internet đang chập chờn. Cô hãy thử bấm lại hoặc chuyển sang Whisper AI!';
          }
          this.showStatusToast(errMsg, '⚠️');
        };

        this.recognition.onresult = (event) => {
          if (this.isManualStop || this.isEditingWord) return;
          if (!this.cardSessionActive && this.pendingExecutionCmd) return;

          let sessionFinal = '';
          let sessionInterim = '';
          let prevSegment = '';

          // Accumulate all finalized and interim segments of this session, deduplicating overlapping mobile/desktop repeats
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const t = (res[0] && res[0].transcript) ? res[0].transcript.trim() : '';
            if (!t) continue;
            if (res.isFinal) {
              if (t.toLowerCase() === prevSegment.toLowerCase()) continue;
              prevSegment = t;
              sessionFinal += (sessionFinal ? ' ' : '') + t;
            } else {
              sessionInterim += (sessionInterim ? ' ' : '') + t;
            }
          }

          this.lastSessionFinal = sessionFinal;
          let fullFinal = sessionFinal;
          if (this.sessionPrefixText) {
            if (!sessionFinal) {
              fullFinal = this.sessionPrefixText;
            } else if (sessionFinal.toLowerCase().startsWith(this.sessionPrefixText.toLowerCase())) {
              fullFinal = sessionFinal;
            } else {
              fullFinal = `${this.sessionPrefixText} ${sessionFinal}`.trim();
            }
          }
          const fullLive = [fullFinal, sessionInterim].filter(Boolean).join(' ').trim();

          if (fullLive) {
            this.autoRestartCount = 0;
            this.networkRetryCount = 0;
            this.updateInterimDisplay(fullLive);
          }

          // Phiên thẻ Cộng/Trừ: nghe liên tục, chữ gom dần, KHÔNG tự chốt theo im lặng.
          // Cô sửa/xóa từ, nói tiếp nghe tiếp; chỉ bấm ➤ Gửi mới ngắt và thực thi.
          if (this.cardSessionActive) return;

          if (sessionInterim) {
            clearTimeout(this.speechFinalDebounceTimer);
            return;
          }

          if (fullFinal) {
            clearTimeout(this.speechFinalDebounceTimer);
            this.speechFinalDebounceTimer = setTimeout(() => {
              const textToProcess = fullFinal;
              this.currentInterimText = '';
              this.stop();
              this.processCommand(textToProcess);
            }, 2200);
          }
        };
      } catch (e) {
        console.error('Không thể khởi tạo SpeechRecognition:', e);
        this.isSupported = false;
      }
    }

    toggleListening() {
      this.unlockAudio();
      if (this.cardSessionActive) {
        // Đang trong phiên thẻ: chỉ ➤ Gửi (thực thi) hoặc ✖ Hủy (bỏ) mới ngắt lệnh.
        this.showStatusToast('Cô đọc tên bé và số điểm, xong bấm ➤ Gửi nhé. Muốn bỏ thì bấm ✖ Hủy ạ.', '🎙️');
        return;
      }
      if (this.isListening) {
        this.stopAndProcess();
      } else {
        this.start();
      }
    }

    // Chọn thẻ Cộng / Trừ (đổi bất cứ lúc nào trước khi Gửi, thẻ thắng chữ nói trong câu)
    selectAction(action) {
      this.selectedAction = (action === 'subtract') ? 'subtract' : 'add';
      this.updateActionCardsUi();
      this.updateCommandPreview();
    }

    updateActionCardsUi() {
      const wrap = document.getElementById('voiceActionCards');
      const btnAdd = document.getElementById('btnVoiceActionAdd');
      const btnSub = document.getElementById('btnVoiceActionSubtract');
      const show = this.cardSessionActive;
      if (wrap) wrap.style.display = show ? 'flex' : 'none';
      if (btnAdd) {
        btnAdd.classList.toggle('selected', this.selectedAction === 'add');
        btnAdd.setAttribute('aria-pressed', this.selectedAction === 'add' ? 'true' : 'false');
      }
      if (btnSub) {
        btnSub.classList.toggle('selected', this.selectedAction === 'subtract');
        btnSub.setAttribute('aria-pressed', this.selectedAction === 'subtract' ? 'true' : 'false');
      }
    }

    // Xem trước lệnh sẽ thực thi: thẻ + điểm (kèm mặc định) + tên bé đã nhận diện
    updateCommandPreview() {
      const previewEl = document.getElementById('floatingVoicePreview');
      if (!previewEl) return;
      if (!this.cardSessionActive) { previewEl.style.display = 'none'; previewEl.innerHTML = ''; return; }
      const isSub = this.selectedAction === 'subtract';
      const text = (this.currentInterimText || '').trim();
      let cmd = null;
      if (text) {
        try {
          const data = (window.StorageManager && window.StorageManager.loadData()) || { students: [] };
          cmd = this.parseCommandGrammar(text, normalizeTranscript(text), data.students || []);
        } catch (e) { }
      }
      const points = cmd ? cmd.points : (isSub ? 2 : 5);
      const badge = isSub
        ? `<span class="voice-preview-badge subtract">➖ TRỪ ${points} ⭐</span>`
        : `<span class="voice-preview-badge add">➕ CỘNG ${points} ⭐</span>`;
      let targetHtml;
      const hasTarget = cmd && (cmd.isClassWide || cmd.targetGroupId || (cmd.students && cmd.students.length > 0) || cmd.student);
      if (hasTarget) {
        let targetText = 'Cả lớp';
        if (cmd.targetGroupId) targetText = `Tổ ${cmd.targetGroupId}`;
        else if (!cmd.isClassWide) {
          const list = (cmd.students && cmd.students.length > 0) ? cmd.students : [cmd.student];
          targetText = formatStudentNamesList(list);
        }
        targetHtml = `cho <strong>${escapeHtml(targetText)}</strong>`;
      } else {
        targetHtml = `<span class="voice-preview-missing">chưa nghe tên bé — cô đọc tên bé nhé</span>`;
      }
      const defaultNote = (!cmd || !cmd.pointsExplicit)
        ? ` <span class="voice-preview-default">(mặc định ${points} ⭐ vì chưa đọc số điểm)</span>` : '';
      const reasonNote = (cmd && cmd.naturalReason)
        ? ` <span class="voice-preview-reason">lí do: ${escapeHtml(cmd.naturalReason)}</span>` : '';
      // Hai bé tên gần nhau cùng khớp cao: hiện nút đổi nhanh sang bé kia
      let swapHtml = '';
      if (cmd && cmd.nameCandidates && cmd.nameCandidates.length >= 2 && cmd.students && cmd.students.length === 1) {
        const top = cmd.nameCandidates[0], second = cmd.nameCandidates[1];
        const current = cmd.students[0];
        const other = (second.student.id === current.id) ? top : second;
        if (other && other.score >= 0.62 && Math.abs(top.score - second.score) <= 0.06) {
          swapHtml = ` <button type="button" class="voice-preview-swap" data-swap-student="${escapeHtml(other.student.id)}" title="Đổi sang bé này">⇄ ${escapeHtml(other.student.name)}?</button>`;
        }
      }
      previewEl.innerHTML = `${badge} ${targetHtml}${defaultNote}${reasonNote}${swapHtml}`;
      const swapBtn = previewEl.querySelector('[data-swap-student]');
      if (swapBtn) swapBtn.addEventListener('click', () => this.swapPreviewStudent(swapBtn.dataset.swapStudent));
      previewEl.style.display = 'flex';
    }

    stopAndProcess() {
      const pendingText = (this.currentInterimText || '').trim();
      this.currentInterimText = '';
      this.stop();
      if (pendingText && !this.pendingExecutionCmd) {
        this.processCommand(pendingText);
      }
    }

    // Nút ➤ Gửi: chỉ lúc này mới ngắt mic và thực thi lệnh (phiên thẻ Cộng/Trừ)
    sendNow() {
      if (this._sendingNow) return;
      if (this.pendingExecutionCmd && !this.cardSessionActive) { this.confirmPendingCommand(); return; }
      const text = (this.currentInterimText || '').trim();
      const isSub = this.selectedAction === 'subtract';
      if (!text) {
        this.showStatusToast(`Chưa nghe tên bé. Cô đọc tên bé và số điểm rồi bấm ➤ Gửi nhé! (Thẻ đang chọn: ${isSub ? '➖ Trừ' : '➕ Cộng'})`, '❓');
        this.updateCommandPreview();
        return; // mic vẫn nghe tiếp
      }
      const data = (window.StorageManager && window.StorageManager.loadData()) || { students: [] };
      const students = data.students || [];
      const cmd = this.parseCommandGrammar(text, normalizeTranscript(text), students);
      const hasTarget = cmd.isClassWide || cmd.targetGroupId || (cmd.students && cmd.students.length > 0) || cmd.student;
      if (!hasTarget) {
        this.showStatusToast(`Chưa rõ tên bé trong câu "${text}". Cô đọc lại tên bé (hoặc bấm vào từ sai để sửa) rồi bấm ➤ Gửi nhé, app vẫn đang nghe ạ.`, '❓');
        this.updateCommandPreview();
        if (!this.isListening && !this.isEditingWord) this.resumeCardListening();
        return; // không thực thi, mic nghe tiếp để cô nói bổ sung
      }
      this._sendingNow = true;
      try {
        clearTimeout(this.speechFinalDebounceTimer);
        clearTimeout(this.restartTimer);
        this.cardSessionActive = false;
        this.isEditingWord = false;
        this.currentInterimText = '';
        this.sessionPrefixText = '';
        this.stop();
        this.updateActionCardsUi();
        this.updateCommandPreview();
        this.updateTranscriptDisplay(cmd.raw, cmd, false);
        this.applyCommandToDatabase(cmd, students);
      } finally {
        this._sendingNow = false;
      }
    }

    // Nối lại phiên nghe thẻ sau khi sửa từ / mic tự ngắt (giữ chữ đã có làm tiền tố)
    resumeCardListening() {
      if (!this.cardSessionActive || !this.recognition) return;
      this.isManualStop = false;
      this.sessionPrefixText = (this.currentInterimText || '').trim();
      this.lastSessionFinal = '';
      try {
        this.recognition.start();
      } catch (e) {
        if (e && e.name === 'InvalidStateError') {
          try { this.recognition.abort(); } catch (err) { }
          clearTimeout(this.restartTimer);
          this.restartTimer = setTimeout(() => {
            if (!this.cardSessionActive || this.isManualStop || this.isEditingWord) return;
            try { this.recognition.start(); } catch (err) { }
          }, 200);
        }
      }
    }

    start() {
      this.isManualStop = false;
      this.unlockAudio();
      if (this.engine !== 'whisper') {
        // Mở phiên thẻ: mặc định Cộng, cô bấm thẻ Trừ nếu muốn trừ, chỉ đọc tên bé + số điểm
        this.selectedAction = 'add';
        this.cardSessionActive = true;
        this.nameOverrideId = null;
        this.nameOverrideText = '';
        this.isEditingWord = false;
        this.currentInterimText = '';
        this.sessionPrefixText = '';
      }
      if (this.engine === 'whisper') {
        if (!this.groqApiKey) {
          this.showStatusToast('Cô chưa nhập Groq API Key. Đang mở hộp cài đặt...', '⚠️');
          const modal = document.getElementById('voiceAssistantModal');
          if (modal) modal.classList.add('active');
          this.setEngine('whisper');
          return;
        }
        this.startWhisper();
      } else {
        this.startWebSpeech();
      }
    }

    stop() {
      this.isManualStop = true;
      clearTimeout(this.restartTimer);
      if (this.engine === 'whisper') {
        this.stopWhisper();
      } else {
        this.stopWebSpeech();
      }
    }

    startWebSpeech() {
      if (!this.recognition) return;
      try {
        clearTimeout(this.speechFinalDebounceTimer);
        clearTimeout(this.restartTimer);
        this.currentInterimText = '';
        this.sessionPrefixText = '';
        this.lastSessionFinal = '';
        this.autoRestartCount = 0;
        this.autoRestartWindowStart = Date.now();
        this.networkRetryCount = 0;
        this.updateActionCardsUi();
        this.updateCommandPreview();
        this.recognition.start();
      } catch (e) {
        if (e && e.name === 'InvalidStateError') {
          try { this.recognition.abort(); } catch (err) { }
          setTimeout(() => {
            if (!this.isManualStop) {
              try { this.recognition.start(); } catch (err) { }
            }
          }, 150);
        } else {
          console.warn('Lỗi start recognition:', e);
        }
      }
    }

    // Tự khởi động lại mic khi trình duyệt tự ngắt.
    // Phiên thẻ: nghe liên tục tới khi cô bấm Gửi/Hủy; ngắt dồn dập thì chờ lâu dần, không bỏ cuộc.
    tryAutoRestart(pendingText) {
      const now = Date.now();
      if (!this.autoRestartWindowStart || now - this.autoRestartWindowStart > 15000) {
        this.autoRestartWindowStart = now;
        this.autoRestartCount = 0;
      }
      this.autoRestartCount++;
      if (!this.cardSessionActive && this.autoRestartCount > 5) return false;
      // Giữ chữ đã nghe để gom câu qua các phiên (điện thoại continuous=false)
      if (pendingText) this.sessionPrefixText = pendingText;
      this.isListening = true;
      this.updateUiState(true, 'webspeech');
      const delay = this.autoRestartCount <= 5 ? 250 : Math.min(2000, 250 * this.autoRestartCount);
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => {
        if (this.isManualStop || this.isEditingWord) return;
        if (!this.cardSessionActive && this.pendingExecutionCmd) return;
        try { this.recognition.start(); } catch (e) {
          if (this.cardSessionActive) {
            // Chưa start lại được: thử tiếp sau 1s, vẫn giữ phiên và chữ đã nghe
            clearTimeout(this.restartTimer);
            this.restartTimer = setTimeout(() => {
              if (this.cardSessionActive && !this.isManualStop && !this.isEditingWord) this.resumeCardListening();
            }, 1000);
          } else {
            const text = (this.currentInterimText || '').trim();
            this.isListening = false;
            this.updateUiState(false, 'webspeech');
            if (text) { this.currentInterimText = ''; this.sessionPrefixText = ''; this.processCommand(text); }
          }
        }
      }, delay);
      return true;
    }

    stopWebSpeech() {
      if (!this.recognition) return;
      try {
        clearTimeout(this.speechFinalDebounceTimer);
        clearTimeout(this.restartTimer);
        this.recognition.stop();
      } catch (e) {
        console.warn('Lỗi stop recognition:', e);
      }
    }

    // --- GHI ÂM VÀ NHẬN DIỆN VỚI GROQ WHISPER AI SIÊU NHẠY ---
    async startWhisper() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
        this.audioChunks = [];
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4');

        this.mediaRecorder = new MediaRecorder(stream, { mimeType });
        this.mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            this.audioChunks.push(e.data);
          }
        };

        this.mediaRecorder.onstart = () => {
          this.isListening = true;
          this.isWhisperRecording = true;
          this.updateUiState(true, 'whisper');
        };

        this.mediaRecorder.onstop = async () => {
          this.isListening = false;
          this.isWhisperRecording = false;
          this.updateUiState(false, 'whisper');

          // Dừng track mic
          stream.getTracks().forEach(t => t.stop());

          if (this.audioChunks.length === 0) return;
          const audioBlob = new Blob(this.audioChunks, { type: mimeType });
          this.sendAudioToGroqWhisper(audioBlob);
        };

        this.mediaRecorder.start(100);
      } catch (err) {
        console.error('Lỗi khởi tạo Microphone Whisper:', err);
        this.showStatusToast('Không thể mở Micro: ' + (err.message || 'Chưa cấp quyền'), '⚠️');
        this.isListening = false;
        this.updateUiState(false, 'whisper');
      }
    }

    stopWhisper() {
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        try {
          this.mediaRecorder.stop();
        } catch (e) { }
      }
    }

    async sendAudioToGroqWhisper(audioBlob) {
      if (!audioBlob || audioBlob.size < 800) {
        this.showStatusToast('Âm thanh quá ngắn. Hãy giữ Micro và nói rõ câu lệnh nhé!', '⚠️');
        return;
      }

      const liveBar = document.getElementById('floatingVoiceLiveBar');
      const liveText = document.getElementById('floatingVoiceLiveText');
      if (liveBar && liveText) {
        liveBar.classList.add('active');
        liveText.innerHTML = `⚡ <strong>Whisper AI</strong> đang nhận diện siêu tốc...`;
      }

      try {
        const data = (window.StorageManager && window.StorageManager.loadData()) || {};
        const students = data.students || [];
        const studentNames = students.map(s => s.name).join(', ');

        const formData = new FormData();
        formData.append('file', audioBlob, 'audio.webm');
        formData.append('model', 'whisper-large-v3');
        formData.append('language', 'vi');
        formData.append('temperature', '0.0');
        // Nạp toàn bộ danh sách 36 tên học sinh lớp 1/8 làm prompt mồi ngữ cảnh
        formData.append('prompt', `Danh sách học sinh Lớp 1/8 Trường Tiểu La: ${studentNames}. Lệnh: Cộng, Trừ, Khen thưởng, sao, điểm.`);
        formData.append('response_format', 'json');

        const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${this.groqApiKey}`
          },
          body: formData
        });

        if (!response.ok) {
          const errJson = await response.json().catch(() => ({}));
          throw new Error(errJson.error ? errJson.error.message : `Lỗi HTTP ${response.status}`);
        }

        const resJson = await response.json();
        const transcribedText = (resJson && resJson.text) ? resJson.text.trim() : '';

        if (!transcribedText) {
          this.showStatusToast('Whisper AI chưa nghe rõ. Cô hãy thử lại nhé!', '⚠️');
          return;
        }

        this.processCommand(transcribedText);
      } catch (err) {
        console.error('Groq Whisper API error:', err);
        this.showStatusToast(`Lỗi Whisper AI: ${err.message}`, '⚠️');
        if (liveBar) liveBar.classList.remove('active');
      }
    }

    updateInterimDisplay(interimText) {
      const transcriptEl = document.getElementById('voiceTranscriptResult');
      const liveBar = document.getElementById('floatingVoiceLiveBar');
      const liveText = document.getElementById('floatingVoiceLiveText');
      const chipsEl = document.getElementById('floatingVoiceChips');
      const cancelBtn = document.getElementById('btnCancelVoiceLive');
      const confirmBtn = document.getElementById('btnConfirmVoiceLive');

      if (!this.cardSessionActive) {
        // Clear any pending command when new speech starts (luồng cũ)
        if (this.pendingExecutionTimer) {
          clearTimeout(this.pendingExecutionTimer);
          this.pendingExecutionTimer = null;
        }
        this.pendingExecutionCmd = null;
        this.pendingExecutionStudents = null;
      }

      // Keep exact interim text without substituting words
      const displayText = (interimText || '').trim();

      this.currentInterimText = displayText;

      if (transcriptEl) {
        transcriptEl.innerHTML = `<span style="color: #6D28D9; font-weight: 700;">🎙️ "${displayText}..."</span>`;
      }
      if (liveBar && liveText) {
        liveBar.classList.add('active');
        liveText.innerHTML = this.cardSessionActive
          ? `🔴 <strong>Đang nghe:</strong> <em>"${escapeHtml(displayText)}"</em> <span style="font-size:11.5px;color:#FCD34D;">(đọc tiếp thoải mái, xong bấm ➤ Gửi)</span>`
          : `🔴 <strong>Đang nghe:</strong> <em>"${displayText}..."</em>`;
        if (cancelBtn) cancelBtn.style.display = 'inline-flex';
        if (confirmBtn) { confirmBtn.textContent = '➤ Gửi'; confirmBtn.style.display = (this.cardSessionActive || displayText) ? 'inline-flex' : 'none'; }

        this.renderWordChips(displayText);
        this.updateActionCardsUi();
        this.updateCommandPreview();
      }
    }

    // Render interactive word chips: click word text to edit/replace, click ✖ to delete
    renderWordChips(text) {
      const chipsEl = document.getElementById('floatingVoiceChips');
      if (!chipsEl) return;
      const words = (text || '').trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        chipsEl.style.display = 'none';
        chipsEl.innerHTML = '';
        return;
      }
      chipsEl.style.display = 'flex';
      chipsEl.innerHTML = words.map((w, idx) => {
        const safe = escapeHtml(w);
        return `<span class="voice-word-chip" data-word-idx="${idx}"><span class="chip-word-text" title="Bấm để sửa hoặc thay thế từ '${safe}'">${safe}</span><span class="chip-delete-x" role="button" aria-label="Xóa từ ${safe}" title="Xóa từ '${safe}'">&times;</span></span>`;
      }).join('');
    }

    // Open inline editor to replace a misheard word at idx
    openWordEditor(idx) {
      const now = Date.now();
      if (now - this._lastChipActionTime < 280) return;
      this._lastChipActionTime = now;

      if (!this.currentInterimText) return;
      const words = this.currentInterimText.trim().split(/\s+/).filter(Boolean);
      if (idx < 0 || idx >= words.length) return;

      // Tạm dừng nghe khi sửa từ để chữ mới không ghi đè; sửa xong nghe tiếp nối vào
      this.pauseForWordEdit();
      clearTimeout(this.speechFinalDebounceTimer);
      const chipsEl = document.getElementById('floatingVoiceChips');
      if (!chipsEl) return;

      // Re-render chips cleanly then append the inline editor
      this.renderWordChips(this.currentInterimText);
      const targetChip = chipsEl.querySelector(`.voice-word-chip[data-word-idx="${idx}"]`);
      if (targetChip) targetChip.classList.add('editing');

      const currentWord = words[idx];
      const editor = document.createElement('div');
      editor.className = 'voice-word-editor';
      editor.innerHTML = `
        <input type="text" class="voice-word-edit-input" value="${escapeHtml(currentWord)}" placeholder="Nhập từ đúng..." aria-label="Sửa từ">
        <button type="button" class="voice-word-apply-btn" title="Áp dụng từ mới">✔ Đổi</button>
        <button type="button" class="voice-quick-pick-btn" data-val="Cộng">Cộng</button>
        <button type="button" class="voice-quick-pick-btn" data-val="Trừ">Trừ</button>
        <button type="button" class="voice-quick-pick-btn" data-val="5">5</button>
        <button type="button" class="voice-quick-pick-btn" data-val="10">10</button>
        <button type="button" class="voice-word-cancel-edit-btn" title="Đóng">✖</button>
      `;
      chipsEl.appendChild(editor);

      const input = editor.querySelector('.voice-word-edit-input');
      const applyBtn = editor.querySelector('.voice-word-apply-btn');
      const closeBtn = editor.querySelector('.voice-word-cancel-edit-btn');

      const commitEdit = () => {
        this.replaceWordAt(idx, input.value);
      };

      applyBtn.addEventListener('click', (e) => { e.stopPropagation(); commitEdit(); });
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.renderWordChips(this.currentInterimText);
        this.finishWordEdit();
      });
      editor.querySelectorAll('.voice-quick-pick-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.replaceWordAt(idx, btn.dataset.val);
        });
      });
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commitEdit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.renderWordChips(this.currentInterimText);
          this.finishWordEdit();
        }
      });
      setTimeout(() => {
        input.focus();
        input.select();
      }, 20);
    }

    pauseForWordEdit() {
      if (!this.cardSessionActive) { if (this.isListening) this.stop(); return; }
      this.isEditingWord = true;
      clearTimeout(this.restartTimer);
      clearTimeout(this.speechFinalDebounceTimer);
      if (this.recognition) { try { this.recognition.abort(); } catch (e) { } }
      this.isListening = false;
      const liveBar = document.getElementById('floatingVoiceLiveBar');
      if (liveBar) liveBar.classList.add('active');
      this.updateActionCardsUi();
      this.updateCommandPreview();
    }

    finishWordEdit() {
      if (!this.cardSessionActive) return;
      this.isEditingWord = false;
      this.sessionPrefixText = (this.currentInterimText || '').trim();
      this.updateActionCardsUi();
      this.updateCommandPreview();
      const confirmBtn = document.getElementById('btnConfirmVoiceLive');
      if (confirmBtn) confirmBtn.style.display = 'inline-flex';
      const cancelBtn = document.getElementById('btnCancelVoiceLive');
      if (cancelBtn) cancelBtn.style.display = 'inline-flex';
      this.resumeCardListening(); // nói tiếp, app nghe tiếp nối vào chữ đã sửa
    }

    // Replace word at idx with newWord; in card session just update preview and keep listening
    replaceWordAt(idx, newWord) {
      if (!this.currentInterimText) return;
      const words = this.currentInterimText.trim().split(/\s+/).filter(Boolean);
      if (idx < 0 || idx >= words.length) return;

      if (!this.cardSessionActive && this.isListening) this.stop();
      const oldWord = words[idx];
      const replacement = (newWord || '').trim();
      if (!replacement) {
        this._lastChipActionTime = 0;
        this.deleteWordAt(idx);
        return;
      }

      words.splice(idx, 1, ...replacement.split(/\s+/).filter(Boolean));
      this.currentInterimText = words.join(' ');
      this.showStatusToast(`Đã đổi "${oldWord}" ➔ "${replacement}"`, '✏️');
      if (this.cardSessionActive) {
        this.renderWordChips(this.currentInterimText);
        this.finishWordEdit();
      } else {
        this.processCommand(this.currentInterimText);
      }
    }

    // Xóa 1 từ cụ thể tại vị trí idx khi cô bấm vào dấu ✖ của từ đó
    deleteWordAt(idx) {
      const now = Date.now();
      if (now - this._lastChipActionTime < 280) return;
      this._lastChipActionTime = now;

      if (!this.currentInterimText) return;
      const words = this.currentInterimText.trim().split(/\s+/).filter(Boolean);
      if (idx >= 0 && idx < words.length) {
        if (this.cardSessionActive) this.pauseForWordEdit();
        else if (this.isListening) this.stop();
        const deletedWord = words[idx];
        words.splice(idx, 1);
        this.currentInterimText = words.join(' ');
        this.showStatusToast(`Đã xóa từ: "${deletedWord}"`, '🗑️');

        if (this.cardSessionActive) {
          // Xóa xong nghe tiếp; xóa hết chữ cũng giữ phiên, cô đọc lại tên bé
          this.renderWordChips(this.currentInterimText);
          const liveText = document.getElementById('floatingVoiceLiveText');
          if (liveText && !this.currentInterimText) {
            liveText.innerHTML = `🔴 <strong>Đang nghe:</strong> <em>cô đọc tên bé và số điểm nhé</em>`;
          }
          this.finishWordEdit();
        } else if (words.length > 0) {
          this.processCommand(this.currentInterimText);
        } else {
          this.cancelCommand('Đã xóa hết câu lệnh.');
        }
      }
    }

    // Hủy bỏ hoàn toàn câu lệnh đang nói hoặc đang chờ chốt (khi cô bấm ✖ hoặc ấn Esc)
    cancelCommand(reason = 'Cô đã hủy lệnh.') {
      clearTimeout(this.speechFinalDebounceTimer);
      if (this.pendingExecutionTimer) {
        clearTimeout(this.pendingExecutionTimer);
        this.pendingExecutionTimer = null;
      }
      this.pendingExecutionCmd = null;
      this.pendingExecutionStudents = null;
      this.currentInterimText = '';
      this.sessionPrefixText = '';
      this.lastSessionFinal = '';
      this.cardSessionActive = false;
      this.isEditingWord = false;
      this.stop();
      this.updateActionCardsUi();
      this.updateCommandPreview();

      const liveBar = document.getElementById('floatingVoiceLiveBar');
      const liveText = document.getElementById('floatingVoiceLiveText');
      const chipsEl = document.getElementById('floatingVoiceChips');
      const cancelBtn = document.getElementById('btnCancelVoiceLive');
      const confirmBtn = document.getElementById('btnConfirmVoiceLive');
      const cancelFab = document.getElementById('btnCancelVoiceFab');

      if (chipsEl) {
        chipsEl.style.display = 'none';
        chipsEl.innerHTML = '';
      }
      if (confirmBtn) confirmBtn.style.display = 'none';
      if (cancelBtn) cancelBtn.style.display = 'none';
      if (cancelFab) cancelFab.style.display = 'none';

      if (liveText) {
        liveText.innerHTML = `⚠️ <em>${reason}</em>`;
      }
      setTimeout(() => {
        if (liveBar) liveBar.classList.remove('active');
      }, 1000);

      this.showStatusToast(reason, '⚠️');
    }

    // Parse and prepare the exact spoken transcript without substituting alternatives
    processCommand(transcript) {
      if (!transcript) return;

      const data = (window.StorageManager && window.StorageManager.loadData()) || { students: [] };
      const students = data.students || [];
      const normalized = normalizeTranscript(transcript);
      const bestCommand = this.parseCommandGrammar(transcript, normalized, students);

      this.executeParsedCommand(bestCommand, students);
    }

    // Bộ phân tích ngữ pháp tiếng Việt theo cú pháp chuẩn của giáo viên
    parseCommandGrammar(raw, normalized, students) {
      const clean = removeVietnameseTones(normalized);

      // 1. Kiểm tra lệnh cho CẢ LỚP hoặc CHO TỔ
      const isClassWide = clean.includes('ca lop') || clean.includes('toan lop') || clean.includes('tat ca lop') || clean.includes('tat ca cac ban');

      // Kiểm tra lệnh theo TỔ (ví dụ: "cộng tổ 1 5 điểm", "trừ tổ 2 10 điểm", "tổ 3 cộng 5 sao")
      let targetGroupId = null;
      const groupMatch = clean.match(/\b(?:to|nhom)\s+([1-4])\b/i);
      if (groupMatch) {
        targetGroupId = parseInt(groupMatch[1], 10);
      }

      // 2. Xác định hành động (Cộng hay Trừ)
      let isNegative = false;
      let actionFound = false;

      const rawLower = (raw || '').toLowerCase();
      const words = clean.split(/\s+/).filter(Boolean);
      const firstWord = words[0] || '';
      const firstTwoWords = words.slice(0, 2).join(' ');

      // Nhóm động từ CỘNG
      const positiveVerbs = ['cong', 'coc', 'khen', 'thuong', 'tang', 'them', 'nap', 'uong']; // 'coc': máy nghe nhầm 'cộng' thành 'cọc'

      // Kiểm tra xem từ "phát" có phải là "phát biểu", "phát thưởng" hay không
      const isPhatBieu = clean.includes('phat bieu') || clean.includes('phat thuong') || rawLower.includes('phát biểu') || rawLower.includes('phát');

      // BƯỚC 2.1: Động từ mở đầu câu lệnh
      if (positiveVerbs.includes(firstWord) || firstTwoWords === 'khen thuong' || clean.startsWith('phat bieu')) {
        isNegative = false;
        actionFound = true;
      } else if ((firstWord === 'phat' && !isPhatBieu) || ['tru', 'bot', 'nhac', 'rut', 'ha'].includes(firstWord) || firstTwoWords === 'nhac nho' || firstTwoWords === 'thu lai') {
        isNegative = true;
        actionFound = true;
      }

      // BƯỚC 2.2: Nếu từ đầu câu chưa xác định, tìm kiếm vị trí xuất hiện của động từ Cộng vs Trừ trong câu
      if (!actionFound) {
        let posIndex = -1;
        for (const pv of positiveVerbs) {
          const match = clean.match(new RegExp('(?:^|[\\s,;!?])' + pv + '(?=[\\s,;!?]|$)', 'i'));
          if (match) {
            const idx = match.index || 0;
            if (posIndex === -1 || idx < posIndex) posIndex = idx;
          }
        }
        if (clean.includes('phat bieu')) {
          const idx = clean.indexOf('phat bieu');
          if (posIndex === -1 || idx < posIndex) posIndex = idx;
        }

        let negIndex = -1;
        const negativeVerbsList = ['tru', 'bot', 'nhac', 'nhac nho', 'rut', 'ha', 'thu lai'];
        if (!isPhatBieu && (clean.includes('phat ') || rawLower.includes('phạt'))) {
          negativeVerbsList.push('phat');
        }
        for (const nv of negativeVerbsList) {
          const match = clean.match(new RegExp('(?:^|[\\s,;!?])' + nv + '(?=[\\s,;!?]|$)', 'i'));
          if (match) {
            const idx = match.index || 0;
            if (negIndex === -1 || idx < negIndex) negIndex = idx;
          }
        }

        if (posIndex !== -1 && negIndex === -1) {
          isNegative = false;
          actionFound = true;
        } else if (negIndex !== -1 && posIndex === -1) {
          isNegative = true;
          actionFound = true;
        } else if (posIndex !== -1 && negIndex !== -1) {
          if (posIndex <= negIndex) {
            isNegative = false;
            actionFound = true;
          } else {
            isNegative = true;
            actionFound = true;
          }
        }
      }

      // BƯỚC 2.3: Nếu vẫn chưa tìm thấy động từ cốt lõi, đối sánh theo ngữ cảnh hành vi rõ rệt
      if (!actionFound) {
        const hasSpecificViolation = [
          'mat trat tu', 'noi chuyen', 'chua ngoan', 'quay cop', 'khong lam bai',
          'chua lam bai', 'quen vo', 'quen sach', 'choi trong lop', 'choi', 'nghich',
          'nghich ngom', 'lam viec rieng', 'khong tap trung', 'khong chu y', 'an qua vat', 'ngu gat'
        ].some(v => new RegExp('(?:^|[\\s,;!?])' + v + '(?=[\\s,;!?]|$)', 'i').test(clean));

        const hasSpecificPraise = [
          'cham ngoan', 'phat bieu', 'doc to', 'viet dep', 'chu dep', 'lam dung', 'lam nhanh', 'tich cuc', 'gioi', 'xuat sac'
        ].some(p => new RegExp('(?:^|[\\s,;!?])' + p + '(?=[\\s,;!?]|$)', 'i').test(clean));

        if (hasSpecificViolation && !hasSpecificPraise) {
          isNegative = true;
          actionFound = true;
        } else if (hasSpecificPraise && !hasSpecificViolation) {
          isNegative = false;
          actionFound = true;
        }
      }

      // 3. Tìm danh sách học sinh khớp trong câu nói trước (để loại trừ tên học sinh trước khi trích xuất số điểm & lý do)
      let matchedStudents = (isClassWide || targetGroupId) ? [] : this.findAllStudentMatches(clean, students);
      let nameCandidates = [];
      if (!matchedStudents.length && !isClassWide && !targetGroupId) {
        // Cấu trúc cố định [thẻ] + tên + điểm + lí do: truy tìm mờ đoạn tên trước số điểm
        const fuzzy = this.fuzzyFindStudents(clean, students);
        matchedStudents = fuzzy.students;
        nameCandidates = fuzzy.candidates;
        // Cô đã bấm đổi bé ở preview cho đúng câu này thì dùng bé cô chọn
        if (this.nameOverrideId && this.nameOverrideText === (raw || '').trim()) {
          const chosen = (students || []).find(st => st.id === this.nameOverrideId);
          if (chosen) matchedStudents = [chosen];
        }
      } else if (matchedStudents.length === 1 && !isClassWide && !targetGroupId) {
        // Khớp đúng 1 bé nhưng có bé tên gần giống: vẫn đưa ứng viên để preview cho đổi nhanh
        const fuzzy = this.fuzzyFindStudents(clean, students);
        nameCandidates = fuzzy.candidates;
        if (this.nameOverrideId && this.nameOverrideText === (raw || '').trim()) {
          const chosen = (students || []).find(st => st.id === this.nameOverrideId);
          if (chosen) matchedStudents = [chosen];
        }
      }

      // Nếu không tìm thấy tên học sinh trong câu nói, nhưng đang mở bảng Khen thưởng của 1 học sinh cụ thể
      if (matchedStudents.length === 0 && !isClassWide && !targetGroupId) {
        if (typeof window.getActiveModalStudent === 'function') {
          const activeStudent = window.getActiveModalStudent();
          if (activeStudent) {
            matchedStudents = [activeStudent];
          }
        }
      }
      const student = matchedStudents.length > 0 ? matchedStudents[0] : null;

      // 4. Trích xuất số điểm (đã loại bỏ tên học sinh đã khớp khỏi văn bản để tránh bắt nhầm chữ trong tên thành số)
      let numberSearchText = normalized || raw;
      if (matchedStudents && matchedStudents.length > 0) {
        matchedStudents.forEach(s => {
          if (s && s.name) {
            numberSearchText = numberSearchText.replace(new RegExp('\\b' + s.name + '\\b', 'giu'), ' ');
            const sClean = removeVietnameseTones(s.name);
            if (sClean) numberSearchText = numberSearchText.replace(new RegExp('\\b' + sClean + '\\b', 'giu'), ' ');
            const sVowel = sClean.replace(/y/g, 'i');
            if (sVowel) numberSearchText = numberSearchText.replace(new RegExp('\\b' + sVowel + '\\b', 'giu'), ' ');
          }
        });
      }

      // Thẻ Cộng/Trừ đã chọn thắng chữ nói trong câu (cô lỡ nói cộng/trừ cũng không xung đột)
      const actionFromCard = !!this.cardSessionActive;
      if (actionFromCard) {
        isNegative = this.selectedAction === 'subtract';
        actionFound = true;
      }

      let points = parseVietnameseNumber(numberSearchText, targetGroupId);
      const pointsExplicit = !!(points && points > 0 && points <= 100);
      if (!pointsExplicit) {
        points = isNegative ? 2 : 5; // Mặc định: trừ 2 hoặc cộng 5 nếu cô không đọc số điểm
      }

      // 5. Trích xuất lý do tự nhiên từ câu nói (Ví dụ: "vì đọc bài to", "do giúp bạn nhặt bút", "tại nói chuyện riêng")
      let naturalReason = '';

      // Danh sách liên từ chỉ nguyên nhân / lý do
      const reasonRegex = /(?:^|[\s,;])(?:vì\s+lý\s+do|vì\s+lí\s+do|với\s+lý\s+do|với\s+lí\s+do|bởi\s+vì|tại\s+vì|lý\s+do|lí\s+do|vì|do|tại|nhờ)\s+(.+)$/iu;

      // 5.1. Thử bóc tách trực tiếp từ câu raw (văn bản gốc tiếng Việt có dấu do Web Speech API / mic trả về)
      const rawMatch = (raw || '').match(reasonRegex);
      const normMatch = (normalized || '').match(reasonRegex);
      let candidateReason = rawMatch && rawMatch[1] ? rawMatch[1] : (normMatch && normMatch[1] ? normMatch[1] : '');

      if (!candidateReason) {
        // Thử tìm theo biến thể không dấu trong clean
        const cleanReasonRegex = /(?:^|[\s,;])(?:vi\s+ly\s+do|vi\s+li\s+do|voi\s+ly\s+do|voi\s+li\s+do|boi\s+vi|tai\s+vi|ly\s+do|li\s+do|vi|do|tai|nho)\s+(.+)$/i;
        const cleanMatch = clean.match(cleanReasonRegex);
        if (cleanMatch && cleanMatch[1]) {
          candidateReason = cleanMatch[1];
        }
      }

      if (candidateReason) {
        // Cắt bỏ các trợ từ / hư từ cảm thán hoặc lịch sự ở cuối câu nói của giáo viên
        candidateReason = candidateReason
          .replace(/\s+(?:nhé\s+cô|nha\s+cô|ạ\s+cô|cô\s+nhé|nhé\s+em|nha\s+em|nhé\s+con|nha\s+con|nhé\s+các\s+em|nha\s+các\s+em|nhé|nha|nhe|ạ|nè|cô|nghe|nhen|nào)\s*[.!?~;:]*$/iu, '')
          .replace(/[.,!?~;:]+$/, '')
          .trim();

        if (candidateReason.length >= 2) {
          naturalReason = candidateReason.charAt(0).toUpperCase() + candidateReason.slice(1);
        }
      }

      // 5.2. Nếu không có từ "vì/do...", kiểm tra phần nội dung phía sau tên học sinh và số điểm
      if (!naturalReason && (normalized || raw)) {
        let remnant = normalized || raw;
        remnant = remnant.replace(/^(?:cô|thầy|em|tôi|bạn|xin|hãy|vui lòng|làm ơn)\s+/iu, '');
        remnant = remnant.replace(/^(?:cộng|cọc|khen|thưởng|tặng|thêm|trừ|bớt|phạt|nhắc|nhắc\s+nhở|cho)\s*/iu, '');
        remnant = remnant.replace(/^(?:cho\s+)?(?:bạn|bé|em|học sinh)?\s+/iu, '');
        if (Array.isArray(students)) {
          students.forEach(s => {
            remnant = remnant.replace(new RegExp('\\b(?:cho\\s+|của\\s+|bạn\\s+|bé\\s+|em\\s+)?' + s.name + '\\b', 'giu'), '');
            const sClean = removeVietnameseTones(s.name);
            if (sClean) remnant = remnant.replace(new RegExp('\\b(?:cho\\s+|cua\\s+|ban\\s+|be\\s+|em\\s+)?' + sClean + '\\b', 'giu'), '');
            const sVowel = sClean.replace(/y/g, 'i');
            if (sVowel) remnant = remnant.replace(new RegExp('\\b(?:cho\\s+|cua\\s+|ban\\s+|be\\s+|em\\s+)?' + sVowel + '\\b', 'giu'), '');
          });
        }
        // Xóa sạch mọi từ hoặc cụm từ trong remnant trùng âm vị (toPhoneticKey) với học sinh đã khớp
        if (Array.isArray(matchedStudents)) {
          matchedStudents.forEach(s => {
            if (!s || !s.name) return;
            const sKey = toPhoneticKey(s.name);
            const sParts = removeVietnameseTones(s.name).split(' ');
            const sTwoLastKey = sParts.length >= 3 ? toPhoneticKey(sParts.slice(-2).join(' ')) : null;
            const words = remnant.split(/\s+/).filter(Boolean);
            for (let len = Math.min(3, words.length); len >= 1; len--) {
              for (let i = 0; i <= words.length - len; i++) {
                const phrase = words.slice(i, i + len).join(' ');
                const pKey = toPhoneticKey(phrase);
                if (pKey === sKey || (sTwoLastKey && pKey === sTwoLastKey)) {
                  remnant = (' ' + remnant + ' ').replace(' ' + phrase + ' ', ' ').trim();
                }
              }
            }
          });
        }
        // Bỏ đoạn tên nghe được (trước số điểm) khỏi lí do, kể cả khi nghe sai thành từ khác
        if (matchedStudents.length && pointsExplicit) {
          const segMatch = remnant.match(/^(.+?)(?=\s+\d+\s*(?:điểm|sao|star)?\b)/iu);
          if (segMatch && segMatch[1].trim().split(/\s+/).length <= 5) remnant = remnant.slice(segMatch[1].length);
        }
        remnant = remnant.replace(/\b\d+\s*(?:điểm|sao|star|d|p)?\b/giu, '');
        remnant = remnant.replace(/^(?:điểm|sao|star)\s+/iu, '');
        remnant = remnant
          .replace(/\s+(?:nhé\s+cô|nha\s+cô|ạ\s+cô|cô\s+nhé|nhé\s+em|nha\s+em|nhé\s+con|nha\s+con|nhé\s+các\s+em|nha\s+các\s+em|nhé|nha|nhe|ạ|nè|cô|nghe|nhen|nào)\s*[.!?~;:]*$/iu, '')
          .replace(/^[.,!?~;:\s]+|[.,!?~;:\s]+$/g, '')
          .trim();
        const remnantClean = removeVietnameseTones(remnant);
        if (['cho', 'cho ban', 'cho be', 'cho em', 'diem', 'sao', 'coc', 'cot', 'choc', 'cong'].includes(remnantClean)) {
          remnant = '';
        }
        if (remnant.length >= 3 && !/^\d+$/.test(remnant)) {
          naturalReason = remnant.charAt(0).toUpperCase() + remnant.slice(1);
        }
      }

      let reason = naturalReason;

      // 5.3. Nếu chưa có lý do cụ thể, đối sánh theo các từ khóa hành vi thường gặp
      if (!reason) {
        if (clean.includes('mat trat tu')) reason = 'Mất trật tự trong giờ học';
        else if (clean.includes('noi chuyen')) reason = 'Nói chuyện riêng trong lớp';
        else if (clean.includes('khong lam bai') || clean.includes('chua lam bai')) reason = 'Chưa làm bài tập';
        else if (clean.includes('quen vo') || clean.includes('quen sach')) reason = 'Quên sách vở đồ dùng học tập';
        else if (clean.includes('phat bieu')) reason = 'Hăng hái phát biểu xây dựng bài';
        else if (clean.includes('doc to') || clean.includes('doc bai to')) reason = 'Đọc bài to rõ ràng';
        else if (clean.includes('viet dep') || clean.includes('chu dep')) reason = 'Chữ viết sạch đẹp nắn nót';
        else if (clean.includes('cham ngoan')) reason = 'Chăm ngoan gương mẫu';
        else if (clean.includes('lam dung') || clean.includes('lam nhanh')) reason = 'Làm bài nhanh và chính xác';
        else if (clean.includes('giup ban')) reason = 'Biết giúp đỡ bạn bè';
        else if (clean.includes('ve sinh') || clean.includes('truc nhat')) reason = 'Vệ sinh trực nhật sạch sẽ';
        else if (clean.includes('uong nuoc') || clean.includes('nap nuoc') || clean.includes('nuoc')) reason = 'Uống đủ nước mỗi ngày';
        else {
          reason = isNegative ? 'Nhắc nhở qua giọng nói' : 'Khen thưởng qua giọng nói';
        }
      }

      return {
        raw,
        normalized,
        isClassWide,
        targetGroupId,
        isNegative,
        actionFound,
        actionUnknown: !actionFound,
        actionFromCard,
        points,
        pointsExplicit,
        reason,
        naturalReason,
        student: matchedStudents.length ? matchedStudents[0] : student,
        students: matchedStudents,
        nameCandidates
      };
    }

    // Strict student name matching: full name, 2-word suffix, or prefixed single unique name only
    findAllStudentMatches(cleanTranscript, students) {
      if (!students || students.length === 0 || !cleanTranscript) return [];

      const sortedStudents = [...students].sort((a, b) => b.name.length - a.name.length);
      const normVowels = (str) => removeVietnameseTones(str).toLowerCase().replace(/y/g, 'i');
      let workingText = ' ' + normVowels(cleanTranscript) + ' ';
      const matchedWithIndex = [];
      const matchedIds = new Set();

      // Step 1: Exact full name match
      for (const s of sortedStudents) {
        const sClean = normVowels(s.name);
        if (!sClean) continue;
        const reg = new RegExp('(^|[^a-z0-9])' + sClean + '([^a-z0-9]|$)', 'i');
        const match = workingText.match(reg);
        if (match) {
          if (!matchedIds.has(s.id)) {
            matchedWithIndex.push({ student: s, index: match.index });
            matchedIds.add(s.id);
          }
          workingText = workingText.replace(new RegExp(sClean, 'gi'), ' ___ ');
        }
      }

      // Step 2: Last 2 words for 3+ word names when unambiguous
      for (const s of sortedStudents) {
        if (matchedIds.has(s.id)) continue;
        const parts = normVowels(s.name).split(' ');
        if (parts.length >= 3) {
          const twoLast = parts.slice(-2).join(' ');
          const isConflict = students.some(other => other.id !== s.id && normVowels(other.name) === twoLast);
          if (!isConflict) {
            const reg = new RegExp('(^|[^a-z0-9])' + twoLast + '([^a-z0-9]|$)', 'i');
            const match = workingText.match(reg);
            if (match) {
              matchedWithIndex.push({ student: s, index: match.index });
              matchedIds.add(s.id);
              workingText = workingText.replace(new RegExp(twoLast, 'gi'), ' ___ ');
            }
          }
        }
      }

      // Step 3: Single unique last name ONLY when preceded by "bạn / bé / em / học sinh"
      const lastNameCounts = {};
      students.forEach(s => {
        const parts = normVowels(s.name).split(' ');
        const l = parts[parts.length - 1];
        if (l) lastNameCounts[l] = (lastNameCounts[l] || 0) + 1;
      });

      const prefixRegex = '(?:ban|be|em|hoc sinh)\\s+';
      for (const s of sortedStudents) {
        if (matchedIds.has(s.id)) continue;
        const parts = normVowels(s.name).split(' ');
        const l = parts[parts.length - 1];
        if (!l || lastNameCounts[l] !== 1) continue;

        const reg = new RegExp('(^|[^a-z0-9])' + prefixRegex + l + '([^a-z0-9]|$)', 'i');
        const match = workingText.match(reg);
        if (match) {
          matchedWithIndex.push({ student: s, index: match.index });
          matchedIds.add(s.id);
          workingText = workingText.replace(new RegExp(prefixRegex + l, 'gi'), ' ___ ');
        }
      }

      matchedWithIndex.sort((a, b) => a.index - b.index);
      return matchedWithIndex.map(m => m.student);
    }


    // Truy tìm tên HS theo cấu trúc cố định: [thẻ] + tên HS + số điểm + lí do.
    // Đoạn tên = chữ nằm trước số điểm (hoặc trước vì/do/tại); so khớp mờ với danh sách lớp.
    fuzzyFindStudents(clean, students) {
      if (!clean || !students || !students.length) return { students: [], candidates: [] };
      let tokens = clean.split(/\s+/).filter(Boolean);
      // Bỏ động từ/hư từ mở đầu nếu cô lỡ nói
      const leadSkip = ['cong','coc','tru','khen','thuong','tang','them','bot','phat','cho','ban','be','em','hoc','sinh','co','thay'];
      while (tokens.length && leadSkip.includes(tokens[0])) tokens.shift();
      // Cắt tại số điểm: chữ số, hoặc số bằng chữ kèm điểm/sao, hoặc vì/do/tại (lí do)
      const numWords = ['mot','hai','ba','bon','nam','sau','bay','tam','chin','muoi','muoi lam','hai muoi'];
      let cut = tokens.length;
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (/^\d+$/.test(t) || t === 'diem' || t === 'sao') { cut = i; break; }
        if (['vi','do','tai','nho'].includes(t) && i > 0) { cut = i; break; }
        if (numWords.includes(t) && (tokens[i + 1] === 'diem' || tokens[i + 1] === 'sao')) { cut = i; break; }
        if (t === 'muoi' && ['lam','diem','sao'].includes(tokens[i + 1] || '')) { cut = i; break; }
      }
      let nameTokens = tokens.slice(0, cut).filter(t => !['va','voi'].includes(t) || false);
      // Nhiều bé: tách theo 'va' trong đoạn tên gốc
      const rawNamePart = tokens.slice(0, cut);
      const chunks = [[]];
      rawNamePart.forEach(t => { if (t === 'va') chunks.push([]); else chunks[chunks.length - 1].push(t); });
      const nameChunks = chunks.filter(c => c.length);
      if (!nameChunks.length) return { students: [], candidates: [] };

      const matched = [];
      let topCandidates = [];
      for (const chunk of nameChunks) {
        // Thử cả đoạn, và các đoạn con 1-3 tiếng cuối (bỏ từ thừa ở đầu)
        const tries = [];
        for (let len = Math.min(3, chunk.length); len >= 1; len--) tries.push(chunk.slice(-len));
        if (chunk.length > 3) tries.push(chunk);
        let ranked = [];
        for (const st of students) {
          let best = 0;
          for (const tr of tries) best = Math.max(best, studentNameScore(tr, st.name) * (tr.length < chunk.length ? 0.85 : 1));
          // Tên chính trùng nhiều bé mà chỉ nghe 1 tiếng: trừ điểm để hiện lựa chọn đổi
          const lastWord = removeVietnameseTones(st.name).split(' ').pop();
          const sameLast = students.filter(o => removeVietnameseTones(o.name).split(' ').pop() === lastWord).length;
          if (chunk.length === 1 && sameLast > 1) best *= 0.94;
          ranked.push({ student: st, score: best });
        }
        ranked.sort((a, b) => b.score - a.score);
        if (nameChunks.length === 1) topCandidates = ranked.slice(0, 3);
        const top = ranked[0];
        if (top && top.score >= 0.62 && !matched.some(m => m.id === top.student.id)) {
          matched.push(top.student);
        }
      }
      return { students: matched, candidates: topCandidates };
    }

    // Cô bấm đổi sang bé gần giống ở preview
    swapPreviewStudent(studentId) {
      this.nameOverrideId = studentId;
      this.nameOverrideText = (this.currentInterimText || '').trim();
      this.updateCommandPreview();
    }

    // Tìm kiếm học sinh khớp nhất từ câu nói (hàm tương thích ngược)
    findBestStudentMatch(cleanTranscript, students) {
      const matches = this.findAllStudentMatches(cleanTranscript, students);
      return matches.length > 0 ? matches[0] : null;
    }

    // Thực thi câu lệnh đã phân tích (có vùng đệm xác nhận 1.8s để cô có thể bấm [✖ Xóa / Hủy])
    executeParsedCommand(cmd, students) {
      if (!cmd) return;

      // 0. Trường hợp KHÔNG XÁC ĐỊNH ĐƯỢC HÀNH ĐỘNG CỘNG HAY TRỪ
      if (cmd.actionUnknown) {
        this.updateTranscriptDisplay(cmd.raw, cmd, false);
        const msg = `Chưa rõ CỘNG hay TRỪ. Cô bấm vào từ sai trên thanh đen để đổi thành Cộng/Trừ nhé!`;
        this.showStatusToast(msg, '❓');
        return;
      }

      // Kiểm tra xem có đối tượng hay không
      const hasTarget = cmd.isClassWide || cmd.targetGroupId || (cmd.students && cmd.students.length > 0) || cmd.student;
      if (!hasTarget) {
        this.updateTranscriptDisplay(cmd.raw, cmd, false);
        const msg = `Không tìm thấy học sinh trong câu "${cmd.raw}". Cô bấm vào từ sai trên thanh đen để sửa hoặc bấm ✖ Hủy nhé.`;
        this.showStatusToast(msg, '❓');
        return;
      }

      // Wait for explicit user confirmation ([✔ Chốt] or [✖ Hủy]) — no auto-confirm timer
      clearTimeout(this.pendingExecutionTimer);
      this.pendingExecutionTimer = null;
      this.pendingExecutionCmd = cmd;
      this.pendingExecutionStudents = students;
      this.updateTranscriptDisplay(cmd.raw, cmd, true);
    }

    // Chốt lệnh áp dụng điểm ngay
    confirmPendingCommand() {
      if (this.pendingExecutionTimer) {
        clearTimeout(this.pendingExecutionTimer);
        this.pendingExecutionTimer = null;
      }
      if (!this.pendingExecutionCmd) return;

      const cmd = this.pendingExecutionCmd;
      const students = this.pendingExecutionStudents || [];
      this.pendingExecutionCmd = null;
      this.pendingExecutionStudents = null;

      const confirmBtn = document.getElementById('btnConfirmVoiceLive');
      const cancelBtn = document.getElementById('btnCancelVoiceLive');
      if (confirmBtn) confirmBtn.style.display = 'none';
      if (cancelBtn) cancelBtn.style.display = 'none';
      this.cardSessionActive = false;
      this.updateActionCardsUi();
      this.updateCommandPreview();

      this.currentInterimText = '';
      this.updateTranscriptDisplay(cmd.raw, cmd, false);
      this.applyCommandToDatabase(cmd, students);
    }

    // Áp dụng câu lệnh vào cơ sở dữ liệu
    applyCommandToDatabase(cmd, students) {
      // 1. Trường hợp áp dụng cho CẢ LỚP
      if (cmd.isClassWide) {
        const actualPoints = cmd.isNegative ? -cmd.points : cmd.points;
        const reason = cmd.reason || (cmd.isNegative ? 'Nhắc nhở chung cả lớp' : 'Cả lớp cùng chăm ngoan');
        const icon = cmd.isNegative ? '⚠️' : '⭐';

        // Luôn phát âm thanh chuông hiệu ứng tức thì
        if (window.soundFx) {
          if (cmd.isNegative && typeof window.soundFx.playPenalty === 'function') {
            window.soundFx.playPenalty();
          } else if (typeof window.soundFx.playStar === 'function') {
            window.soundFx.playStar();
          }
        }

        students.forEach(s => {
          window.StorageManager.addPointsToStudent(s.id, actualPoints, reason, icon);
        });

        if (typeof window.refreshData === 'function') window.refreshData();

        const feedbackReason = cmd.naturalReason ? ` vì ${cmd.naturalReason}` : '';
        const feedback = cmd.isNegative
          ? `Đã nhắc nhở trừ ${cmd.points} sao của cả lớp${feedbackReason}!`
          : `Đã cộng ${cmd.points} sao cho cả lớp${feedbackReason}!`;

        setTimeout(() => {
          this.speakFeedback(feedback);
        }, 400);

        this.showStatusToast(`🎙️ <strong>Cả Lớp</strong>: ${cmd.isNegative ? '-' : '+'}${cmd.points} ⭐ (${reason})`, '🌟');
        return;
      }

      // 1.5. Trường hợp áp dụng cho TỔ (ví dụ: "Cộng tổ 1 5 điểm", "Trừ tổ 2 10 điểm")
      if (cmd.targetGroupId) {
        const actualPoints = cmd.isNegative ? -cmd.points : cmd.points;
        const icon = cmd.isNegative ? '⚠️' : '⭐';
        const reason = cmd.reason || (cmd.isNegative ? 'Nhắc nhở thi đua tổ' : 'Khen thưởng thi đua tổ');

        if (window.soundFx) {
          if (cmd.isNegative && typeof window.soundFx.playPenalty === 'function') {
            window.soundFx.playPenalty();
          } else if (typeof window.soundFx.playStar === 'function') {
            window.soundFx.playStar();
          }
        }

        const res = window.StorageManager.addPointsToGroup(cmd.targetGroupId, actualPoints, reason, icon);
        if (typeof window.refreshData === 'function') window.refreshData(res ? res.data : null);

        const groupName = (res && res.group && res.group.name) || `Tổ ${cmd.targetGroupId}`;
        const feedbackReason = cmd.naturalReason ? ` vì ${cmd.naturalReason}` : '';
        const feedback = cmd.isNegative
          ? `Đã trừ ${cmd.points} sao của ${groupName}${feedbackReason}!`
          : `Đã cộng ${cmd.points} sao cho ${groupName}${feedbackReason}!`;

        setTimeout(() => {
          this.speakFeedback(feedback);
        }, 400);

        this.showStatusToast(`🎙️ <strong>${groupName}</strong>: ${cmd.isNegative ? '-' : '+'}${cmd.points} ⭐ (${reason})`, cmd.isNegative ? '⚠️' : '🌟');
        return;
      }

      // 2. Trường hợp áp dụng cho HỌC SINH (HỖ TRỢ 1 HOẶC NHIỀU BẠN CÙNG LÚC)
      const targetStudents = (cmd.students && cmd.students.length > 0)
        ? cmd.students
        : (cmd.student ? [cmd.student] : []);

      if (targetStudents.length === 0) {
        if (window.soundFx && typeof window.soundFx.playPenalty === 'function') {
          window.soundFx.playPenalty();
        }
        const msg = `Không tìm thấy học sinh trong câu nói: "${cmd.raw}". Cô hãy đọc rõ theo cú pháp: "Cộng [Tên] [Số điểm]" hoặc "Trừ [Tên] [Số điểm]".`;
        this.showStatusToast(msg, '❓');
        setTimeout(() => {
          this.speakFeedback('Không tìm thấy học sinh. Cô vui lòng đọc lại nhé.');
        }, 400);
        return;
      }

      const actualPoints = cmd.isNegative ? -cmd.points : cmd.points;
      const icon = cmd.isNegative ? '⚠️' : '⭐';
      const namesText = formatStudentNamesList(targetStudents);

      // Thực thi cộng / trừ điểm cho từng học sinh với độ trễ nhỏ để hiệu ứng sao bay và âm thanh diễn ra mượt mà
      targetStudents.forEach((student, idx) => {
        setTimeout(() => {
          const studentEl = document.querySelector(`.student-card[data-id="${student.id}"], [data-id="${student.id}"]`);

          if (typeof window.applyStudentPoints === 'function') {
            // skipConfirm = true vì giáo viên đã trực tiếp ra lệnh bằng giọng nói
            window.applyStudentPoints(student.id, actualPoints, cmd.reason, icon, studentEl, true);
          } else {
            if (window.soundFx) {
              if (cmd.isNegative && typeof window.soundFx.playPenalty === 'function') {
                window.soundFx.playPenalty();
              } else if (typeof window.soundFx.playStar === 'function') {
                window.soundFx.playStar();
              }
            }
            const res = window.StorageManager.addPointsToStudent(student.id, actualPoints, cmd.reason, icon);
            if (typeof window.refreshData === 'function') window.refreshData(res ? res.data : null);
          }

          // Tự động nâng mực nước trong bình Trạm Nước nếu câu lệnh là uống nước / nạp nước
          if (window.WaterStation && typeof window.WaterStation.recordWaterOnly === 'function' && !cmd.isNegative) {
            if ((cmd.reason && cmd.reason.toLowerCase().includes('nước')) || (cmd.raw && /nước|nuoc/i.test(cmd.raw))) {
              window.WaterStation.recordWaterOnly(student.id);
            }
          }
        }, idx * 140);
      });

      // Hiển thị thông báo Toast với danh sách học sinh
      const actionText = cmd.isNegative ? 'trừ' : 'cộng';
      const toastSubject = targetStudents.length > 1 ? `các bé <strong>${namesText}</strong>` : `bé <strong>${namesText}</strong>`;
      this.showStatusToast(`🎙️ Đã ${actionText} ${Math.abs(actualPoints)} ⭐ cho ${toastSubject} (${cmd.reason})`, cmd.isNegative ? '⚠️' : '🌟');

      // Phản hồi giọng nói trợ lý AI sau khi hoàn tất hiệu ứng (trì hoãn tương ứng số lượng bé để nghe rõ chuông và giọng nói)
      const feedbackReason = cmd.naturalReason ? ` vì ${cmd.naturalReason}` : '';
      const feedbackText = cmd.isNegative
        ? `Đã trừ ${cmd.points} sao của ${targetStudents.length > 1 ? 'các bạn' : 'bạn'} ${namesText}${feedbackReason}!`
        : `Đã cộng ${cmd.points} sao cho ${targetStudents.length > 1 ? 'các bạn' : 'bạn'} ${namesText}${feedbackReason}!`;

      const voiceDelay = Math.max(500, targetStudents.length * 140 + 250);
      setTimeout(() => {
        this.speakFeedback(feedbackText);
      }, voiceDelay);
    }

    // Phát âm thanh phản hồi giọng nói (Ưu tiên Google Cloud TTS Tiếng Việt, dự phòng WebSpeech)
    speakFeedback(text) {
      if (!text) return;
      // Dừng nhận diện ngay lập tức khi loa phát âm thanh phản hồi để mic không tự nghe lại tiếng từ loa
      this.stop();

      const cleanText = text.replace(/[!⭐⚠️🎙️✨🎉]/g, '').trim();
      const player = this.getAudioPlayer();

      // Danh sách các nguồn TTS Tiếng Việt chuẩn
      const sources = [
        'https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=' + encodeURIComponent(cleanText),
        'https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=vi&client=gtx&q=' + encodeURIComponent(cleanText),
        'https://translate.google.com.vn/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=' + encodeURIComponent(cleanText)
      ];

      let idx = 0;
      let isPlaying = false;

      const playNextSource = () => {
        if (isPlaying) return;
        if (idx < sources.length) {
          const url = sources[idx++];
          player.src = url;
          player.playbackRate = 1.05;
          const p = player.play();
          if (p !== undefined) {
            p.then(() => {
              isPlaying = true;
            }).catch(err => {
              playNextSource();
            });
          }
        } else {
          // Fallback sang Web Speech Synthesis nếu không tải được audio online
          this.fallbackWebSpeech(cleanText);
        }
      };

      player.onended = () => {
        isPlaying = false;
      };
      player.onerror = () => {
        if (!isPlaying) playNextSource();
      };

      playNextSource();
    }

    fallbackWebSpeech(text) {
      if (!this.synth) return;
      try {
        this.synth.cancel();
        const voices = (this.cachedVoices && this.cachedVoices.length) ? this.cachedVoices : (this.synth.getVoices() || []);

        // Tìm giọng Tiếng Việt
        let viVoice = voices.find(v => {
          const l = (v.lang || '').toLowerCase();
          const n = (v.name || '').toLowerCase();
          return l.includes('vi-vn') || l === 'vi' || l.startsWith('vi_') || n.includes('vietnam') || n.includes('tiếng việt') || n.includes('hoaimy') || n.includes('namminh');
        });

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'vi-VN';
        utterance.rate = 1.0;
        utterance.pitch = 1.0;

        if (viVoice) {
          utterance.voice = viVoice;
          this.synth.speak(utterance);
        } else {
          console.warn('Thiết bị không có giọng tiếng Việt SAPI.');
        }
      } catch (e) {
        console.warn('Fallback WebSpeech error:', e);
      }
    }

    // Cập nhật giao diện khi Micro Bật / Tắt
    updateUiState(isListening, engineType = null) {
      const activeEngine = engineType || this.engine;
      const isWhisper = (activeEngine === 'whisper');
      const btnHeader = document.getElementById('btnVoiceAssistant');
      const btnToolbar = document.getElementById('btnToolbarVoiceMic');
      const btnFloating = document.getElementById('floatingVoiceBtn');
      const liveBar = document.getElementById('floatingVoiceLiveBar');
      const liveText = document.getElementById('floatingVoiceLiveText');
      const modal = document.getElementById('voiceAssistantModal');
      const wave = document.getElementById('voiceWaveAnim');
      const statusText = document.getElementById('voiceStatusText');

      const pulseDot = isWhisper ? '<span class="mic-pulse-dot">🟣</span>' : '<span class="mic-pulse-dot">🔴</span>';
      const listeningText = isWhisper ? 'Đang Thu Âm (Whisper)...' : 'Đang Nghe...';

      // 1. Nút trên Header
      if (btnHeader) {
        if (isListening) {
          btnHeader.classList.add('recording-active');
          btnHeader.innerHTML = `${pulseDot} ${listeningText}`;
        } else {
          btnHeader.classList.remove('recording-active');
          btnHeader.innerHTML = `🎙️ Mic AI Chấm Điểm`;
        }
      }

      // 2. Nút ngay trên thanh tìm kiếm danh sách học sinh
      if (btnToolbar) {
        if (isListening) {
          btnToolbar.classList.add('listening');
          btnToolbar.innerHTML = `${pulseDot} ${listeningText}`;
        } else {
          btnToolbar.classList.remove('listening');
          btnToolbar.innerHTML = `🎙️ <span>Nói Chấm Điểm</span>`;
        }
      }

      // 3. Nút Micro nổi cố định ở góc màn hình
      if (btnFloating) {
        if (isListening) {
          btnFloating.classList.add('listening');
          btnFloating.innerHTML = `<span class="voice-fab-icon mic-pulse-dot">${isWhisper ? '🟣' : '🔴'}</span> <span class="voice-fab-text">${isWhisper ? 'Đang thu...' : 'Đang nghe...'}</span>`;
        } else {
          btnFloating.classList.remove('listening');
          btnFloating.innerHTML = `<span class="voice-fab-icon">🎙️</span> <span class="voice-fab-text">Nói Chấm Điểm</span>`;
        }
      }

      // Nút Xóa / Hủy nhanh ngay trên cụm Micro nổi
      const btnCancelFab = document.getElementById('btnCancelVoiceFab');
      if (btnCancelFab) {
        btnCancelFab.style.display = isListening ? 'flex' : 'none';
      }

      // 4. Thanh trạng thái nổi thông minh Dynamic Island trên đầu màn hình
      if (liveBar) {
        if (isListening) {
          liveBar.classList.add('active');
          if (liveText) {
            const hint = isWhisper
              ? `🟣 <strong>Whisper AI:</strong> Đang thu âm... <em>(Thả tay hoặc bấm dừng để nhận diện siêu tốc)</em>`
              : (this.cardSessionActive && this.currentInterimText
                ? `🔴 <strong>Đang nghe:</strong> <em>"${escapeHtml(this.currentInterimText)}"</em> <span style="font-size:11.5px;color:#FCD34D;">(đọc tiếp thoải mái, xong bấm ➤ Gửi)</span>`
                : `🔴 <strong>Đang nghe:</strong> <em>chọn thẻ Cộng/Trừ rồi đọc tên bé và số điểm, ví dụ "Minh An 10 điểm"</em>`);
            liveText.innerHTML = hint;
            if (this.cardSessionActive) {
              const cancelBtn = document.getElementById('btnCancelVoiceLive');
              const confirmBtn = document.getElementById('btnConfirmVoiceLive');
              if (cancelBtn) cancelBtn.style.display = 'inline-flex';
              if (confirmBtn) { confirmBtn.textContent = '➤ Gửi'; confirmBtn.style.display = 'inline-flex'; }
              this.updateActionCardsUi();
              this.updateCommandPreview();
            }
          }
        } else {
          setTimeout(() => {
            if (!this.isListening && !this.pendingExecutionCmd && !this.cardSessionActive && liveBar) {
              liveBar.classList.remove('active');
            }
          }, 1200);
        }
      }

      // 5. Cập nhật modal (nếu modal đang mở)
      if (modal && modal.classList.contains('active')) {
        if (isListening) {
          if (statusText) {
            statusText.innerHTML = isWhisper
              ? '🟣 Whisper AI: <strong>Đang thu âm...</strong> Cô hãy nói xong rồi bấm dừng hoặc thả tay!'
              : 'Cô bấm thẻ <strong>➕ Cộng / ➖ Trừ</strong> rồi đọc: <strong>"Tên học sinh + Số điểm"</strong>, xong bấm ➤ Gửi...';
          }
          if (wave) wave.style.display = 'flex';
        } else {
          if (wave) wave.style.display = 'none';
        }
      }
    }

    updateTranscriptDisplay(rawText, parsedCmd = null, isPending = false) {
      const transcriptEl = document.getElementById('voiceTranscriptResult');
      const liveBar = document.getElementById('floatingVoiceLiveBar');
      const liveText = document.getElementById('floatingVoiceLiveText');
      const chipsEl = document.getElementById('floatingVoiceChips');
      const cancelBtn = document.getElementById('btnCancelVoiceLive');
      const confirmBtn = document.getElementById('btnConfirmVoiceLive');

      // Keep currentInterimText synced with the transcript being displayed so chips stay editable
      const cleanRaw = (rawText || '').trim();
      if (isPending || (parsedCmd && parsedCmd.actionUnknown) || !(parsedCmd && (parsedCmd.isClassWide || parsedCmd.targetGroupId || (parsedCmd.students && parsedCmd.students.length > 0) || parsedCmd.student))) {
        this.currentInterimText = cleanRaw;
        this.renderWordChips(cleanRaw);
      } else if (chipsEl) {
        chipsEl.style.display = 'none';
        chipsEl.innerHTML = '';
      }

      // 1. Trường hợp không rõ Cộng hay Trừ
      if (parsedCmd && parsedCmd.actionUnknown) {
        if (transcriptEl) {
          transcriptEl.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 4px; width: 100%;">
              <div style="font-size: 13px; color: #64748B;">🎙️ Nghe được: <em>"${cleanRaw}"</em></div>
              <div style="font-size: 14px; font-weight: 700; color: #DC2626; display: flex; align-items: center; justify-content: center; gap: 6px;">
                <span>⚠️ Chưa rõ CỘNG hay TRỪ. Cô hãy nói kèm từ: <strong>"Cộng"</strong> hoặc <strong>"Trừ"</strong> nhé!</span>
              </div>
            </div>
          `;
        }
        if (liveBar && liveText) {
          liveBar.classList.add('active');
          liveText.innerHTML = `⚠️ Nghe được: <em>"${cleanRaw}"</em> (Chưa rõ lệnh Cộng hay Trừ — bấm vào từ sai bên dưới để sửa)`;
          if (cancelBtn) cancelBtn.style.display = 'inline-flex';
          if (confirmBtn) confirmBtn.style.display = 'none';
        }
        return;
      }

      const hasTarget = parsedCmd && (parsedCmd.isClassWide || parsedCmd.targetGroupId || (parsedCmd.students && parsedCmd.students.length > 0) || parsedCmd.student);

      if (hasTarget) {
        const actionBadge = parsedCmd.isNegative
          ? `<span style="background: #FEE2E2; color: #DC2626; padding: 2px 8px; border-radius: 8px; font-weight: 800;">[-] TRỪ ${parsedCmd.points} ⭐</span>`
          : `<span style="background: #DCFCE7; color: #16A34A; padding: 2px 8px; border-radius: 8px; font-weight: 800;">[+] CỘNG ${parsedCmd.points} ⭐</span>`;

        let targetText = 'Cả Lớp';
        let prefix = '';
        if (parsedCmd.targetGroupId) {
          targetText = `Tổ ${parsedCmd.targetGroupId}`;
          prefix = 'cho: ';
        } else if (!parsedCmd.isClassWide) {
          const list = (parsedCmd.students && parsedCmd.students.length > 0) ? parsedCmd.students : (parsedCmd.student ? [parsedCmd.student] : []);
          targetText = formatStudentNamesList(list);
          prefix = list.length > 1 ? 'cho các bé: ' : 'cho bé: ';
        }

        // Cập nhật trên modal (nếu mở)
        if (transcriptEl) {
          transcriptEl.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 4px; width: 100%;">
              <div style="font-size: 13px; color: #64748B;">🎙️ Nghe được: <em>"${cleanRaw}"</em></div>
              <div style="font-size: 15px; font-weight: 800; color: #1E293B; display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;">
                ${actionBadge} <span>${prefix}<strong style="color: #6D28D9;">${targetText}</strong></span>
              </div>
            </div>
          `;
        }

        // Cập nhật trên thanh trạng thái nổi Dynamic Island
        if (liveBar && liveText) {
          liveBar.classList.add('active');
          if (isPending) {
            liveText.innerHTML = `✨ <strong>Đã nhận diện:</strong> ${actionBadge} ${prefix}<strong>${targetText}</strong> <span style="font-size: 11.5px; color: #F59E0B; margin-left: 6px;">(Bấm ➤ Gửi để thực hiện hoặc ✖ Hủy để bỏ)</span>`;
            if (cancelBtn) cancelBtn.style.display = 'inline-flex';
            if (confirmBtn) { confirmBtn.textContent = '➤ Gửi'; confirmBtn.style.display = 'inline-flex'; }
          } else {
            liveText.innerHTML = `✨ <strong>Đã thực hiện:</strong> ${actionBadge} ${prefix}<strong>${targetText}</strong>`;
            if (cancelBtn) cancelBtn.style.display = 'none';
            if (confirmBtn) confirmBtn.style.display = 'none';
            this.updateActionCardsUi();
            this.updateCommandPreview();
            setTimeout(() => {
              if (liveBar) liveBar.classList.remove('active');
            }, 3000);
          }
        }
      } else {
        if (transcriptEl) transcriptEl.innerHTML = `💬 <em>"${cleanRaw}"</em>`;
        if (liveBar && liveText) {
          liveBar.classList.add('active');
          liveText.innerHTML = `💬 <em>"${cleanRaw}"</em> (Chưa rõ tên bé — bấm vào từ bên dưới để sửa hoặc ✖ để xóa)`;
          if (cancelBtn) cancelBtn.style.display = 'inline-flex';
          if (confirmBtn) confirmBtn.style.display = 'none';
        }
      }
    }

    showStatusToast(msg, icon = '🎙️') {
      if (typeof window.showSyncToast === 'function') {
        window.showSyncToast(msg, icon);
      } else {
        const container = document.getElementById('liveSyncToastContainer');
        if (container) {
          const toast = document.createElement('div');
          toast.className = 'live-sync-toast';
          toast.innerHTML = `
            <span style="font-size: 26px;">${icon}</span>
            <div>${msg}</div>
          `;
          container.appendChild(toast);

          setTimeout(() => {
            toast.classList.add('fade-out');
            setTimeout(() => toast.remove(), 400);
          }, 4500);
        }
      }
    }
  }

  // Khởi tạo và gắn vào window
  window.VoiceAssistant = new VoiceAssistant();

  // Khởi tạo các nút bấm giao diện khi DOM sẵn sàng
  document.addEventListener('DOMContentLoaded', () => {
    // 1. Cập nhật giao diện Động cơ AI từ dữ liệu đã lưu
    if (window.VoiceAssistant && typeof window.VoiceAssistant.updateEngineUi === 'function') {
      window.VoiceAssistant.updateEngineUi();
    }

    // Kéo thả tự do nút Micro nổi và thu nhỏ/mở rộng để không bao giờ che nút +5, +10
    function initDraggableFab() {
      const container = document.getElementById('floatingVoiceContainer');
      if (!container) return;

      // Khôi phục vị trí đã lưu của cô giáo
      const savedPos = localStorage.getItem('floating_voice_pos');
      if (savedPos) {
        try {
          const { left, top } = JSON.parse(savedPos);
          if (typeof left === 'number' && typeof top === 'number') {
            const maxLeft = window.innerWidth - 60;
            const maxTop = window.innerHeight - 60;
            container.style.left = Math.max(10, Math.min(left, maxLeft)) + 'px';
            container.style.top = Math.max(10, Math.min(top, maxTop)) + 'px';
            container.style.bottom = 'auto';
            container.style.right = 'auto';
          }
        } catch (e) { }
      }

      // Khôi phục chế độ thu nhỏ (compact)
      const isCompact = localStorage.getItem('floating_voice_compact') === 'true';
      if (isCompact) {
        container.classList.add('compact');
      }

      // Nút thu nhỏ / mở rộng
      const minBtn = document.getElementById('btnMinimizeFloatingVoice');
      if (minBtn) {
        minBtn.innerText = isCompact ? '+' : '−';
        minBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          container.classList.toggle('compact');
          const nowCompact = container.classList.contains('compact');
          minBtn.innerText = nowCompact ? '+' : '−';
          localStorage.setItem('floating_voice_compact', nowCompact ? 'true' : 'false');
        });
      }

      // Kéo thả mượt mà trên cả máy tính lẫn màn hình cảm ứng
      let isDragging = false;
      let startX = 0, startY = 0;
      let initLeft = 0, initTop = 0;
      let hasMoved = false;

      function onPointerDown(e) {
        if (e.target && e.target.closest('#btnMinimizeFloatingVoice')) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        const rect = container.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        initLeft = rect.left;
        initTop = rect.top;
        isDragging = true;
        hasMoved = false;
      }

      function onPointerMove(e) {
        if (!isDragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!hasMoved && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
          hasMoved = true;
          container.classList.add('dragging');
        }
        if (hasMoved) {
          e.preventDefault();
          let newLeft = initLeft + dx;
          let newTop = initTop + dy;
          const maxLeft = window.innerWidth - container.offsetWidth - 10;
          const maxTop = window.innerHeight - container.offsetHeight - 10;
          newLeft = Math.max(10, Math.min(newLeft, maxLeft));
          newTop = Math.max(10, Math.min(newTop, maxTop));
          container.style.left = newLeft + 'px';
          container.style.top = newTop + 'px';
          container.style.bottom = 'auto';
          container.style.right = 'auto';
        }
      }

      function onPointerUp() {
        if (!isDragging) return;
        isDragging = false;
        container.classList.remove('dragging');
        if (hasMoved) {
          container.dataset.wasDragged = 'true';
          setTimeout(() => { container.dataset.wasDragged = 'false'; }, 200);
          const rect = container.getBoundingClientRect();
          localStorage.setItem('floating_voice_pos', JSON.stringify({ left: rect.left, top: rect.top }));
        }
      }

      container.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    }

    // Thiết lập nút Micro ổn định (1 chạm là bật/tắt dứt khoát, không bị tự ngắt nhầm)
    function setupDualModeMicBtn(btn) {
      if (!btn) return;

      btn.addEventListener('click', (e) => {
        const container = document.getElementById('floatingVoiceContainer');
        if (container && container.dataset.wasDragged === 'true') {
          return;
        }

        if (window.VoiceAssistant && typeof window.VoiceAssistant.unlockAudio === 'function') {
          window.VoiceAssistant.unlockAudio();
        }
        if (window.soundFx) {
          if (typeof window.soundFx.unmute === 'function') window.soundFx.unmute();
          if (typeof window.soundFx.playMicBeep === 'function') window.soundFx.playMicBeep();
        }
        if (window.VoiceAssistant) {
          window.VoiceAssistant.toggleListening();
        }
      });
    }

    // Gắn hỗ trợ cả 2 chế độ (Tap & Push-to-Talk) cho tất cả các nút Micro
    setupDualModeMicBtn(document.getElementById('btnVoiceAssistant'));
    setupDualModeMicBtn(document.getElementById('btnToolbarVoiceMic'));
    setupDualModeMicBtn(document.getElementById('floatingVoiceBtn'));
    setupDualModeMicBtn(document.getElementById('btnToggleVoiceInModal'));

    // Khởi tạo kéo thả nút Micro nổi
    initDraggableFab();

    // Nút [✖ Hủy (Xóa)] trên thanh Live Bar
    const btnCancelVoiceLive = document.getElementById('btnCancelVoiceLive');
    if (btnCancelVoiceLive) {
      btnCancelVoiceLive.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.cancelCommand('Cô đã bấm hủy lệnh.');
      });
    }

    // Nút [✖] Xóa / Hủy nhanh ngay cạnh Micro nổi
    const btnCancelVoiceFab = document.getElementById('btnCancelVoiceFab');
    if (btnCancelVoiceFab) {
      btnCancelVoiceFab.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.VoiceAssistant) window.VoiceAssistant.cancelCommand('Cô đã bấm hủy lệnh.');
      });
    }

    // Hai thẻ ➕ Cộng / ➖ Trừ: bấm chọn trước, chỉ đọc tên bé + số điểm
    const btnVoiceActionAdd = document.getElementById('btnVoiceActionAdd');
    if (btnVoiceActionAdd) {
      btnVoiceActionAdd.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.selectAction('add');
      });
    }
    const btnVoiceActionSubtract = document.getElementById('btnVoiceActionSubtract');
    if (btnVoiceActionSubtract) {
      btnVoiceActionSubtract.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.selectAction('subtract');
      });
    }

    // Nút [➤ Gửi] trên thanh Live Bar: chỉ bấm Gửi mới ngắt mic và thực thi lệnh
    const btnConfirmVoiceLive = document.getElementById('btnConfirmVoiceLive');
    if (btnConfirmVoiceLive) {
      btnConfirmVoiceLive.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.sendNow();
      });
    }

    // Click word text to edit/replace, or click ✖ to delete
    const floatingVoiceChips = document.getElementById('floatingVoiceChips');
    if (floatingVoiceChips) {
      floatingVoiceChips.addEventListener('click', (e) => {
        if (!window.VoiceAssistant) return;
        const deleteBtn = e.target.closest('.chip-delete-x');
        if (deleteBtn) {
          const chip = deleteBtn.closest('.voice-word-chip');
          if (chip && chip.dataset.wordIdx !== undefined) {
            window.VoiceAssistant.deleteWordAt(parseInt(chip.dataset.wordIdx, 10));
          }
          return;
        }
        const wordText = e.target.closest('.chip-word-text');
        if (wordText) {
          const chip = wordText.closest('.voice-word-chip');
          if (chip && chip.dataset.wordIdx !== undefined) {
            window.VoiceAssistant.openWordEditor(parseInt(chip.dataset.wordIdx, 10));
          }
        }
      });
    }

    // Nhấn phím Escape để hủy ngay lập tức câu lệnh đang nói hoặc đang đếm ngược
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && window.VoiceAssistant && (window.VoiceAssistant.isListening || window.VoiceAssistant.pendingExecutionCmd || window.VoiceAssistant.cardSessionActive)) {
        window.VoiceAssistant.cancelCommand('Đã bấm phím Esc để hủy lệnh.');
      }
    });

    // Nút đóng modal
    const btnCloseModal = document.getElementById('btnCloseVoiceModal');
    if (btnCloseModal) {
      btnCloseModal.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.stop();
        const modal = document.getElementById('voiceAssistantModal');
        if (modal) modal.classList.remove('active');
      });
    }

    // Các nút chuyển đổi Động cơ AI trong Modal
    const btnEngineWebSpeech = document.getElementById('btnEngineWebSpeech');
    if (btnEngineWebSpeech) {
      btnEngineWebSpeech.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.setEngine('webspeech');
      });
    }

    const btnEngineWhisper = document.getElementById('btnEngineWhisper');
    if (btnEngineWhisper) {
      btnEngineWhisper.addEventListener('click', () => {
        if (window.VoiceAssistant) window.VoiceAssistant.setEngine('whisper');
      });
    }

    const btnSaveGroqApiKey = document.getElementById('btnSaveGroqApiKey');
    if (btnSaveGroqApiKey) {
      btnSaveGroqApiKey.addEventListener('click', () => {
        const inputKey = document.getElementById('inputGroqApiKey');
        const key = inputKey ? inputKey.value.trim() : '';
        if (window.VoiceAssistant) {
          window.VoiceAssistant.setGroqApiKey(key);
          window.VoiceAssistant.showStatusToast(key ? 'Đã lưu Groq API Key thành công!' : 'Đã xóa Groq API Key!', '✅');
        }
      });
    }
  });

})();
