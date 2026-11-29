/* 예습 플랫폼 — 질문 저장소 연결
   API_URL이 있으면 구글 Apps Script로, 없으면 이 기기(localStorage) '체험 모드'로 동작한다. */
window.Api = (function () {
  var C = window.YESEUP_CONFIG || {};
  var URL_ = String(C.API_URL || "").trim();
  var demo = !URL_;
  var DK = "yeseup_demo_db";

  /* ── 체험 모드 저장소 ── */
  function dload() {
    try { return JSON.parse(localStorage.getItem(DK)) || { rows: [], tags: null }; }
    catch (e) { return { rows: [], tags: null }; }
  }
  function dsave(d) { try { localStorage.setItem(DK, JSON.stringify(d)); } catch (e) {} }
  function uid() { return Math.random().toString(36).slice(2, 10); }
  function later(v) { return new Promise(function (res) { setTimeout(function () { res(v); }, 120); }); }

  var D = {
    submit: function (lesson, cls, group, qs) {
      var d = dload();
      d.rows.forEach(function (r) {
        if (r.lesson === lesson && r.group === group && r.status === "active") r.status = "replaced";
      });
      var t = new Date().toISOString();
      qs.forEach(function (q, i) {
        d.rows.push({ id: uid(), time: t, lesson: lesson, cls: cls, group: group, order: i + 1,
          text: q, status: "active", tag: "", star: false, cluster: "" });
      });
      dsave(d);
      return D.group(lesson, group);
    },
    group: function (lesson, group) {
      var rows = dload().rows.filter(function (r) {
        return r.lesson === lesson && r.group === group && r.status === "active";
      }).sort(function (a, b) { return a.order - b.order; })
        .map(function (r) { return { text: r.text, order: r.order, time: r.time }; });
      return { ok: true, rows: rows };
    },
    list: function (lesson) {
      var d = dload();
      return { ok: true, tags: d.tags, rows: d.rows.filter(function (r) { return !lesson || r.lesson === lesson; })
        .map(function (r) { var o = {}; for (var k in r) if (k !== "device") o[k] = r[k]; o.pick = !!r.pick; return o; }) };
    },
    update: function (items) {
      var d = dload();
      items.forEach(function (it) {
        d.rows.forEach(function (r) {
          if (r.id !== it.id) return;
          ["tag", "star", "cluster", "status"].forEach(function (k) { if (k in it) r[k] = it[k]; });
        });
      });
      dsave(d);
      return { ok: true };
    },
    tags: function (tags) { var d = dload(); d.tags = tags; dsave(d); return { ok: true }; },
    submitOne: function (lesson, cls, group, device, text) {
      var d = dload();
      d.rows.forEach(function (r) { if (r.lesson === lesson && r.device === device && r.status === "active") r.status = "replaced"; });
      var id = uid();
      d.rows.push({ id: id, time: new Date().toISOString(), lesson: lesson, cls: cls, group: group, order: 1,
        text: text, status: "active", tag: "", star: false, cluster: "", device: device, pick: false });
      dsave(d);
      return { ok: true, id: id };
    },
    board: function (lesson, device) {
      var rows = dload().rows.filter(function (r) { return r.lesson === lesson && r.status === "active"; })
        .sort(function (a, b) { return a.group - b.group || (a.time < b.time ? -1 : 1); })
        .map(function (r) { return { id: r.id, group: r.group, text: r.text, pick: !!r.pick, time: r.time, mine: !!device && r.device === device }; });
      return { ok: true, rows: rows };
    },
    pick: function (lesson, group, id) {
      var d = dload();
      d.rows.forEach(function (r) { if (r.lesson === lesson && r.group === group && r.status === "active") r.pick = r.id === id; });
      dsave(d);
      return { ok: true };
    }
  };

  /* ── Apps Script 연결 ── */
  /* 2026-11-29 점검: 수업 중 여러 명이 한꺼번에 내면 가끔 실패하던 문제
     - 원인 ① 서버가 잠금(lock)을 15초 기다리다 포기 → {ok:false, error:"Lock timeout…"}
     - 원인 ② 동시에 요청이 몰리면 구글이 JSON 대신 오류 화면(HTML)을 돌려줌 → r.json()에서 실패
     - 원인 ③ 학교 와이파이 순간 끊김 → "Failed to fetch"
     → 응답을 글자로 받아 JSON인지 확인하고, 일시적 실패는 잠깐 쉬었다가 최대 4번까지 다시 보낸다.
       (질문 내기는 같은 기기의 이전 질문을 '바뀜'으로 처리하므로 다시 보내도 질문이 겹치지 않는다) */
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function once(u, opt, ms) {
    var ctl = window.AbortController ? new AbortController() : null, t = null;
    if (ctl) { opt.signal = ctl.signal; t = setTimeout(function () { ctl.abort(); }, ms); }
    return fetch(u, opt).then(function (r) { return r.text(); }).then(function (s) {
      clearTimeout(t);
      try { return JSON.parse(s); }
      catch (e) { var er = new Error("서버가 잠깐 바빠요"); er.retry = true; throw er; }
    }, function (e) {
      clearTimeout(t);
      var er = new Error(e && e.name === "AbortError" ? "응답이 늦어요" : "인터넷 연결이 잠깐 끊겼어요"); er.retry = true; throw er;
    });
  }
  var BUSY = /lock|잠금|timeout|시간 초과|too many|simultaneous|Service|과부하|일시|try again/i;
  function call(u, mk, tries) {
    var n = 0;
    function attempt() {
      n++;
      return once(u, mk(), n === 1 ? 20000 : 30000).then(function (r) {
        if (r && r.ok === false && BUSY.test(r.error || "") && n < tries) return wait(800 * n + Math.random() * 1200).then(attempt);
        return r;
      }, function (e) {
        if (e.retry && n < tries) return wait(800 * n + Math.random() * 1200).then(attempt);
        throw e;
      });
    }
    return attempt();
  }
  function get(params, tries) {
    var u = URL_ + "?" + new URLSearchParams(params).toString();
    return call(u, function () { return { redirect: "follow" }; }, tries || 2);
  }
  function post(body) {
    return call(URL_, function () {
      return { method: "POST", redirect: "follow", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) };
    }, 4);
  }

  return {
    demo: demo,
    submit: function (lesson, group, qs) {
      return demo ? later(D.submit(lesson, C.CLASS_NAME || "", group, qs))
        : post({ action: "submit", lesson: lesson, cls: C.CLASS_NAME || "", group: group, questions: qs });
    },
    group: function (lesson, group) {
      return demo ? later(D.group(lesson, group)) : get({ action: "group", lesson: lesson, group: group });
    },
    check: function (key) { return demo ? later({ ok: true }) : get({ action: "check", key: key }); },
    list: function (lesson, key) {
      return demo ? later(D.list(lesson)) : get({ action: "list", lesson: lesson || "", key: key });
    },
    update: function (key, items) {
      return demo ? later(D.update(items)) : post({ action: "update", key: key, items: items });
    },
    setTags: function (key, tags) {
      return demo ? later(D.tags(tags)) : post({ action: "tags", key: key, tags: tags });
    },
    /* 학생 한 명 질문 하나 · 조별 질문 보기 · 조 대표 고르기 */
    submitOne: function (lesson, group, device, text) {
      return demo ? later(D.submitOne(lesson, C.CLASS_NAME || "", group, device, text))
        : post({ action: "submitOne", lesson: lesson, cls: C.CLASS_NAME || "", group: group, device: device, text: text });
    },
    board: function (lesson, device) {
      return demo ? later(D.board(lesson, device)) : get({ action: "board", lesson: lesson, device: device || "" });
    },
    pick: function (lesson, group, id) {
      return demo ? later(D.pick(lesson, group, id)) : post({ action: "pick", lesson: lesson, group: group, id: id || "" });
    },
    /* 체험 모드 전용: samples = [[조, 질문, 대표?], ...] (질문 하나씩, 예전 [[조, [질문들]]] 꼴도 됨) */
    seedDemo: function (lesson, samples) {
      samples.forEach(function (s, i) {
        var qs = Array.isArray(s[1]) ? s[1] : [s[1]];
        qs.forEach(function (q, j) {
          var r = D.submitOne(lesson, C.CLASS_NAME || "", s[0], "demo" + i + "_" + j, q);
          if (s[2] && j === 0) D.pick(lesson, s[0], r.id);
        });
      });
    },
    clearDemo: function () { try { localStorage.removeItem(DK); } catch (e) {} }
  };
})();
