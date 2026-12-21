// js/auth.js - Phân quyền: giáo viên đăng nhập / BGK chỉ xem / phụ huynh mã riêng từng bé
(function (global) {
  'use strict';
  var CAPS = { readingPerSubmit: 5, writingPerSubmit: 10, stickerPerSubmit: 2, choresStars: 5, homeworkStarsPerDay: 30, likesPerDay: 20 };
  function validateParentRequest(req, now) {
    now = now || Date.now();
    if (!req || typeof req !== 'object') return 'Yêu cầu không hợp lệ';
    if (['homework','like','milestone','gift'].indexOf(req.type) < 0) return 'Loại yêu cầu không hợp lệ';
    if (!req.studentId || typeof req.studentId !== 'string' || req.studentId.length > 80) return 'Thiếu học sinh';
    if (!req.createdAt || Math.abs(now - req.createdAt) > 7*24*3600*1000) return 'Thời gian yêu cầu không hợp lệ';
    var p = req.payload || {};
    if (req.type === 'homework') {
      if (!(p.readingCount >= 0 && p.readingCount <= CAPS.readingPerSubmit)) return 'Số lượt đọc vượt trần ' + CAPS.readingPerSubmit;
      if (!(p.writingStars >= 0 && p.writingStars <= CAPS.writingPerSubmit)) return 'Sao viết vượt trần ' + CAPS.writingPerSubmit;
      if (!(p.stickerCount >= 0 && p.stickerCount <= CAPS.stickerPerSubmit)) return 'Sticker vượt trần ' + CAPS.stickerPerSubmit;
      if (typeof p.choresDone !== 'boolean') return 'Dặn dò không hợp lệ';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dateStr || '')) return 'Ngày không hợp lệ';
    }
    if (req.type === 'milestone' && ['accumulate','claim'].indexOf(p.choice) < 0) return 'Lựa chọn mốc không hợp lệ';
    if (req.type === 'gift' && (!p.gift || !p.gift.name || String(p.gift.name).length > 80)) return 'Quà không hợp lệ';
    return null;
  }
  function homeworkStars(p){return (p.readingCount||0)+(p.writingStars||0)+(p.choresDone?CAPS.choresStars:0)+(p.stickerCount||0)*5;}
  if (typeof module !== 'undefined' && module.exports) { module.exports = { CAPS: CAPS, validateParentRequest: validateParentRequest, homeworkStars: homeworkStars }; return; }

  var isParentPage = /parent\.html$/.test(location.pathname);
  // Mã phụ huynh từ #k= (không lọt log server), lưu máy rồi xoá khỏi thanh địa chỉ
  var token = null, tokenStudentId = null;
  try {
    var m = location.hash.match(/[#&]k=([A-Za-z0-9_-]{32,})/);
    if (m) { token = m[1]; localStorage.setItem('parent_access_token', token);
      var idq = new URLSearchParams(location.search).get('id');
      if (idq) localStorage.setItem('parent_access_student_id', idq);
      history.replaceState(null, '', location.pathname + location.search);
    } else token = localStorage.getItem('parent_access_token');
    tokenStudentId = new URLSearchParams(location.search).get('id') || localStorage.getItem('parent_access_student_id');
  } catch (e) {}

  var Auth = {
    CAPS: CAPS, validateParentRequest: validateParentRequest, homeworkStars: homeworkStars,
    user: null, isTeacher: false, enforced: false, ready: false, isParentPage: isParentPage,
    parentToken: token, parentStudentId: tokenStudentId, _cbs: [],
    onChange: function(cb){ this._cbs.push(cb); if (this.ready) cb(this); },
    _emit: function(){ var s=this; this._cbs.forEach(function(cb){try{cb(s);}catch(e){}}); applyUi(); },
    // Chuyển tiếp: chưa có node /teachers (rules mở, cô chưa tạo tài khoản) thì chưa khoá cứng để không tự khoá cô ngoài app.
    // Ngay khi cô tạo teachers/<uid> (hoặc rules đã publish khiến node này không đọc được) -> enforced=true trên mọi máy.
    canWriteTeacher: function(){ return this.isTeacher || !this.enforced; },
    isViewOnly: function(){ return !isParentPage && this.enforced && !this.isTeacher; },
    hasParentAccess: function(){ return !!this.parentToken; },
    signIn: function(email, pw){ return firebase.auth().signInWithEmailAndPassword(email, pw); },
    signOut: function(){ return firebase.auth().signOut(); }
  };
  global.AppAuth = Auth;

  function init() {
    if (window.FirebaseSync) FirebaseSync.init();
    if (!window.firebase || !firebase.auth) { Auth.ready = true; Auth._emit(); return; }
    firebase.auth().onAuthStateChanged(function(user){
      Auth.user = user;
      var db = firebase.database();
      var checkTeachers = db.ref('teachers').once('value').then(function(snap){
        var v = snap.val();
        Auth.enforced = !!(v && Object.keys(v).length);
        Auth.isTeacher = !!(user && v && v[user.uid] === true);
      }).catch(function(){ // rules đã publish: không đọc được teachers = đã bật phân quyền
        Auth.enforced = true;
        if (user) return db.ref('teachers/' + user.uid).once('value').then(function(s){ Auth.isTeacher = s.val() === true; }).catch(function(){ Auth.isTeacher = false; });
        Auth.isTeacher = false;
      });
      Promise.resolve(checkTeachers).then(function(){
        Auth.ready = true; Auth._emit();
        if (Auth.isTeacher && window.FirebaseSync && FirebaseSync.startInboxListener) FirebaseSync.startInboxListener();
      });
    });
  }

  var WRITE_RE = /(addPoints|subtract|delete|remove|reset|import|clearAll|save|claim|spin|toggleGift|updateStudent|setSleeping|wakeUp|water|voice|soibai|submitHomework|addParentLike|setMilestone|finishAndReset|registerClass|syncToServer)/i;
  var _applying=false, _lastSig='';
  function applyUi() {
    if (!document.body || _applying) return;
    var sig=[Auth.ready,Auth.isTeacher,Auth.enforced,Auth.hasParentAccess()].join('|');
    _applying=true;
    try { applyUiInner(sig); } finally { _applying=false; }
  }
  function applyUiInner(sig) {
    var banner = document.getElementById('auth-banner');
    if (!banner) {
      banner = document.createElement('div'); banner.id = 'auth-banner';
      banner.style.cssText = 'position:fixed;top:8px;right:8px;z-index:99999;background:rgba(30,58,95,.94);color:#fff;padding:6px 10px;border-radius:999px;font:13px system-ui;display:flex;gap:6px;align-items:center;flex-wrap:wrap;max-width:94vw;box-shadow:0 2px 10px rgba(0,0,0,.25)';
      document.body.appendChild(banner);
    }
    if (_lastSig===sig && banner.innerHTML) { /* banner unchanged, still lock new buttons below */ }
    else { _lastSig=sig;
    if (isParentPage) {
      banner.innerHTML = Auth.hasParentAccess()
        ? '🔒 Phụ huynh: bạn chỉ tương tác được trên tên con mình. Gửi xong cô sẽ ghi nhận khi mở app.'
        : '👀 Chế độ chỉ xem. Muốn nộp điểm/quay quà cho con, bố mẹ xin cô link riêng của bé nhé.';
    } else if (Auth.isTeacher) {
      banner.innerHTML = '✅ Giáo viên đã đăng nhập <button id="auth-inbox-btn">📥 Yêu cầu phụ huynh <span id="auth-inbox-count"></span></button> <button id="auth-tokens-btn">🔑 Mã phụ huynh</button> <button id="auth-out">Đăng xuất</button>';
      document.getElementById('auth-out').onclick = function(){ Auth.signOut(); };
      document.getElementById('auth-tokens-btn').onclick = showTokenManager;
      document.getElementById('auth-inbox-btn').onclick = function(){ alert('Yêu cầu phụ huynh gửi sẽ tự được ghi nhận khi app giáo viên đang mở. Số chờ xử lý hiện cạnh nút này.'); };
    } else if (Auth.enforced) {
      banner.innerHTML = '👀 Chỉ xem <button id="auth-open" style="border-radius:999px">Giáo viên đăng nhập</button>';
      document.getElementById('auth-open').onclick = function(){
        banner.innerHTML = '<input id="auth-email" type="email" placeholder="Email giáo viên" style="max-width:150px;border-radius:8px;padding:4px"> <input id="auth-pw" type="password" placeholder="Mật khẩu" style="max-width:110px;border-radius:8px;padding:4px"> <button id="auth-in" style="border-radius:999px">Đăng nhập</button>';
        document.getElementById('auth-in').onclick = function(){
          Auth.signIn(document.getElementById('auth-email').value.trim(), document.getElementById('auth-pw').value)
            .catch(function(e){ alert('Đăng nhập chưa được: ' + e.message); });
        };
      };
    } else {
      banner.innerHTML = '⚠️ Giai đoạn chuyển tiếp: phân quyền chưa bật (chưa có tài khoản giáo viên trong Firebase). Xem HUONG_DAN_PHAN_QUYEN.md để bật.';
    }
    }
    var lock = Auth.isViewOnly() || (isParentPage && !Auth.hasParentAccess());
    if (Auth.isViewOnly()) { var cm=document.getElementById('classManageModal'); if(cm){ cm.classList.remove('active'); cm.style.setProperty('display','none','important'); cm.style.setProperty('opacity','0','important'); cm.style.setProperty('pointer-events','none','important'); } }
    document.querySelectorAll('button,input,select,textarea').forEach(function(el){
      if (el.closest('#auth-banner')) return;
      var sig = (el.getAttribute('onclick') || '') + ' ' + (el.id || '') + ' ' + (el.textContent || '');
      // Chỉ xem: khoá MỌI nút tương tác, chỉ chừa nút xem/lọc/tìm kiếm
      var isViewNav = /^\s*[×x]\s*$/.test(el.textContent||'') || /tất cả|tổ \d|thu gọn|xem chi tiết|thẻ linh thú|danh sách|cá nhân|thi đua|tìm|search|filter|quay về|đóng|close/i.test(sig) && !/điểm|sao|quà|xoá|sửa|thêm|reset/i.test(sig);
      if (lock && !isViewNav) { el.disabled = true; el.style.opacity = '1'; el.style.filter = 'none'; el.title = 'Chế độ chỉ xem'; el.style.pointerEvents = 'none'; }
      else if (isViewNav || (!lock && el.title === 'Chế độ chỉ xem')) { el.disabled = false; el.style.opacity = ''; el.title = ''; el.style.pointerEvents = ''; }
    });
    if (isParentPage && Auth.hasParentAccess()) {
      document.querySelectorAll('button,[onclick]').forEach(function(el){
        if (/đổi bé/i.test(el.textContent || '')) { el.disabled = true; el.style.display = 'none'; }
      });
    }
  }
  // Không dùng MutationObserver: app tự vẽ lại liên tục sẽ gây vòng lặp treo trang.
  document.addEventListener('click', function(e){
    if (!Auth.ready) return;
    var lock = Auth.isViewOnly() || (isParentPage && !Auth.hasParentAccess());
    if (!lock) return;
    var el = e.target.closest('button,input,select,textarea,a') || e.target.closest('[onclick],[class*=card],[class*=btn],[class*=option]') || e.target;
    if (!el || el.closest('#auth-banner')) return;
    var sig = (el.getAttribute('onclick') || '') + ' ' + (el.id || '') + ' ' + (el.textContent || '');
    if (/^\s*[×x]\s*$/.test(el.textContent||'') || /tất cả|tổ \d|thu gọn|xem chi tiết|thẻ linh thú|danh sách|cá nhân|thi đua|quay về|đóng|close/i.test(sig) && !/điểm|sao|quà|xoá|sửa|thêm|reset/i.test(sig)) return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  setInterval(function(){ if(Auth.ready) applyUi(); }, 4000);

  function randToken(){ var a=new Uint8Array(24); crypto.getRandomValues(a); return Array.from(a).map(function(b){return b.toString(16).padStart(2,'0');}).join(''); }
  function showTokenManager() {
    var data = window.StorageManager ? StorageManager.loadData() : { students: [] };
    var classId = window.FirebaseSync ? FirebaseSync.getClassId() : '1/8';
    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.55);overflow:auto;padding:16px';
    box.innerHTML = '<div style="background:#fff;max-width:760px;margin:auto;padding:16px;border-radius:12px;font:14px system-ui"><h3>🔑 Mã/link riêng phụ huynh từng bé</h3><p>Gửi link riêng qua Zalo <b>cá nhân</b> từng phụ huynh, không gửi vào nhóm lớp. Link chung cả lớp chỉ để xem. Mã lộ thì bấm Đổi mã.</p><div id="tok-list">Đang tải…</div><button onclick="this.closest(\'div[style*=fixed]\').remove()">Đóng</button></div>';
    document.body.appendChild(box);
    var db = firebase.database();
    db.ref('accessTokens').once('value').then(function(snap){
      var tokens = snap.val() || {}; var byStudent = {};
      Object.keys(tokens).forEach(function(k){ if (tokens[k].active) byStudent[tokens[k].studentId] = k; });
      var html = '<table style="width:100%;border-collapse:collapse">';
      (data.students || []).forEach(function(s){
        var t = byStudent[s.id];
        var link = t ? location.origin + location.pathname.replace(/[^/]*$/, 'parent.html') + '?class=' + encodeURIComponent(classId) + '&id=' + encodeURIComponent(s.id) + '#k=' + t : '';
        html += '<tr><td style="padding:6px;border-bottom:1px solid #eee">' + s.name + '</td><td style="padding:6px;border-bottom:1px solid #eee;word-break:break-all">' + (link || '<i>chưa có mã</i>') + '</td>' +
          '<td style="padding:6px;border-bottom:1px solid #eee;white-space:nowrap"><button data-act="new" data-id="' + s.id + '">' + (t ? 'Đổi mã' : 'Tạo mã') + '</button> ' +
          (t ? '<button data-act="copy" data-link="' + link + '">Sao chép link</button> <button data-act="off" data-id="' + s.id + '">Tắt mã</button>' : '') + '</td></tr>';
      });
      document.getElementById('tok-list').innerHTML = html + '</table>';
      box.querySelectorAll('button[data-act]').forEach(function(btn){ btn.onclick = function(){
        var act = btn.dataset.act;
        if (act === 'copy') { navigator.clipboard.writeText(btn.dataset.link); btn.textContent = 'Đã sao chép ✓'; return; }
        var updates = {};
        Object.keys(tokens).forEach(function(k){ if (tokens[k].studentId === btn.dataset.id && tokens[k].active) updates[k + '/active'] = false; });
        if (act === 'new') updates[randToken()] = { studentId: btn.dataset.id, classId: classId, active: true, createdAt: Date.now() };
        db.ref('accessTokens').update(updates).then(function(){ box.remove(); showTokenManager(); });
      };});
    }).catch(function(e){ document.getElementById('tok-list').textContent = 'Chưa đọc được mã (cần đăng nhập giáo viên và rules): ' + e.message; });
  }
  global.showParentTokenManager = showTokenManager;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : this);
