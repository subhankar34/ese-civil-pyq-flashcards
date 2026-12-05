// @ts-nocheck
/* Doubt-assistant search, ported verbatim from the previous build of this
   deck. Answers are assembled only from content already in the deck: the
   88 theory cards, the key data / formulas / IS codes, the PYQ explanations
   and the section index of the full notes text. Nothing is invented: when
   no section scores as a real match, the reply says the topic is not in
   the notes and offers the closest theory cards instead. */

import { ALL, CARD_BY_ID, ISDATA as KD_ALL, NOTES_INDEX as NOTES_IDX } from "./deck";
import { esc, formatMath, theoryHTML, splitTheorySegs, splitSubtopic } from "./mathfmt";
import { figuresHTML, keyDataHTML } from "./cardSections";

var ASK_STOP = { what:1, is:1, are:1, was:1, were:1, the:1, a:1, an:1, of:1, for:1, in:1, on:1,
  at:1, to:1, and:1, or:1, between:1, difference:1, diff:1, explain:1, define:1, meaning:1,
  meant:1, does:1, do:1, did:1, why:1, how:1, which:1, who:1, when:1, where:1, can:1, could:1,
  should:1, would:1, will:1, shall:1, may:1, might:1, be:1, been:1, being:1, it:1, its:1,
  this:1, that:1, these:1, those:1, there:1, here:1, from:1, with:1, without:1, into:1,
  about:1, tell:1, me:1, give:1, show:1, please:1, formula:1, code:1, governs:1, governed:1,
  governing:1, vs:1, versus:1, cause:1, causes:1, caused:1, get:1, got:1, by:1, as:1, if:1,
  than:1, then:1, so:1, such:1, any:1, all:1, one:1, two:1, used:1, use:1, using:1 };
var ASK_ALIAS = { cpm: ["critical", "path"], pert: ["programme", "evaluation", "review"],
  spt: ["standard", "penetration", "test"], cbr: ["california", "bearing", "ratio"],
  bod: ["biochemical", "oxygen", "demand"], cod: ["chemical", "oxygen", "demand"] };
/* a query word that names a subject pulls that subject's cards up */
var ASK_SUBJ = { steel: "Steel", soil: "Soil", survey: "Survey", highway: "Highway",
  railway: "Railway", airport: "Railway", hydrology: "Hydrology", irrigation: "Irrigation",
  fluid: "Fluid", cement: "BMC", brick: "BMC", bricks: "BMC", timber: "BMC",
  environment: "Environment", wastewater: "Environment", sewage: "Environment",
  channel: "OCF", pavement: "Highway", traffic: "Highway", canal: "Irrigation",
  canals: "Irrigation", dam: "Irrigation", dams: "Irrigation", rainfall: "Hydrology",
  runoff: "Hydrology", consolidation: "Soil", permeability: "Soil", levelling: "Survey",
  traverse: "Survey", cpm: "CPM", pert: "CPM", prestressed: "RCC", footing: "Soil",
  footings: "Soil", foundation: "Soil", foundations: "Soil" };

function askNorm(s){ return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function askToks(s){
  var raw = askNorm(s).split(" "), out = [], seen = {}, i, w, al, j;
  for (i = 0; i < raw.length; i++){
    w = raw[i];
    if (!w || w.length < 2 || ASK_STOP[w] || seen[w]) continue;
    seen[w] = 1; out.push(w);
    al = ASK_ALIAS[w];
    if (al) for (j = 0; j < al.length; j++) if (!seen[al[j]]){ seen[al[j]] = 1; out.push(al[j]); }
  }
  return out;
}
function askCount(hay, tok){
  var n = 0, i = 0;
  while ((i = hay.indexOf(tok, i)) !== -1){ n++; i += tok.length; if (n >= 6) break; }
  return n;
}
function askScoreTheory(c, toks, phrase, subjBoost){
  var title = askNorm(c.title), s = 0, i, t;
  var hay = (c.title + " " + c.theory + " " + (c.back || "") + " " + c.subjName).toLowerCase();
  if (phrase && phrase.length > 3 && title.indexOf(phrase) !== -1) s += 40;
  if (subjBoost && subjBoost[c.subj]) s += 16;
  for (i = 0; i < toks.length; i++){
    t = toks[i];
    if (title.indexOf(t) !== -1) s += 12;
    s += Math.min(askCount(hay, t), 5) * 1.6;
  }
  return s;
}
function askFindTheory(toks, preferSubj, extraCards){
  var phrase = toks.length >= 2 ? toks.join(" ") : "";
  var subjBoost = {}, i;
  for (i = 0; i < toks.length; i++) if (ASK_SUBJ[toks[i]]) subjBoost[ASK_SUBJ[toks[i]]] = 1;
  var ranked = [];
  var pool = ALL.concat(extraCards || []);
  pool.forEach(function(c){
    if (c.kind !== "theory" && !(c.kind === "uploaded" && c.uplKind === "theory")) return;
    var s = askScoreTheory(c, toks, phrase, subjBoost);
    if (preferSubj && c.subj === preferSubj) s += 10;
    ranked.push({ c: c, s: s });
  });
  ranked.sort(function(a, b){ return b.s - a.s; });
  return ranked;
}
function askTopChunks(toks, subjKey, limit, minHit, extraNotes){
  var scored = [];
  var idx = NOTES_IDX.concat(extraNotes || []);
  for (var i = 0; i < idx.length; i++){
    var ch = idx[i], h = ch.h.toLowerCase(), t = ch.t.toLowerCase(), s = 0, hit = 0, j, tok, c;
    for (j = 0; j < toks.length; j++){
      tok = toks[j];
      var inH = h.indexOf(tok) !== -1;
      c = askCount(t, tok);
      if (inH) s += 7;
      if (c || inH) hit++;
      s += Math.min(c, 4) * 1.4;
    }
    if (!hit || hit < (minHit || 1)) continue;
    if (subjKey && ch.k === subjKey) s += 9;
    scored.push({ ch: ch, s: s, hit: hit });
  }
  scored.sort(function(a, b){ return b.s - a.s; });
  var out = [], seenH = {};
  for (var k = 0; k < scored.length && out.length < limit; k++){
    if (seenH[scored[k].ch.h]) continue;
    seenH[scored[k].ch.h] = 1;
    out.push(scored[k]);
  }
  return out;
}
function askSearchKD(toks, kind){
  var out = [];
  ALL.forEach(function(c){
    if (c.kind !== "theory") return;
    var kd = KD_ALL[c.id];
    if (!kd || !kd[kind]) return;
    kd[kind].forEach(function(it){
      var hay = (it.join(" ") + " " + c.title + " " + c.subjName).toLowerCase(), s = 0, j, t;
      for (j = 0; j < toks.length; j++){
        t = toks[j];
        if (hay.indexOf(t) === -1) continue;
        s += (askNorm(c.title).indexOf(t) !== -1 ? 6 : 2) + Math.min(askCount(hay, t), 3);
      }
      if (s >= 6) out.push({ card: c, it: it, s: s });
    });
  });
  out.sort(function(a, b){ return b.s - a.s; });
  return out.slice(0, 4);
}
function askRelatedPYQ(card, toks, limit, extraCards){
  var scored = [];
  var pool = ALL.concat(extraCards || []);
  pool.forEach(function(c){
    if (c.kind === "theory") return;
    if (c.kind === "uploaded" && c.uplKind === "theory") return;
    var hay = ((c.stem || c.title || "") + " " + c.theory + " " + (c.back || "") + " " + c.subjName).toLowerCase(), s = 0, j;
    for (j = 0; j < toks.length; j++) s += Math.min(askCount(hay, toks[j]), 3);
    if (card && c.subj === card.subj) s += 2;
    if (s >= 5) scored.push({ c: c, s: s });
  });
  scored.sort(function(a, b){ return b.s - a.s; });
  return scored.slice(0, limit).map(function(x){ return x.c; });
}
function askKdLead(hits, kind){
  var h = "", i, it;
  if (kind === "f"){
    h += '<h4 class="da-h">Formula — from the notes</h4>';
    for (i = 0; i < hits.length; i++){
      it = hits[i].it;
      h += '<div class="kdformula"><div class="kdfeq">' + formatMath(it[0]) + "</div>" +
        (it[1] ? '<div class="kdsym">' + formatMath(it[1]) + "</div>" : "") +
        '<span class="segref">Theory card “' + esc(hits[i].card.title) + "”" +
        (it[2] ? " · Notes: " + esc(it[2]) : "") + "</span></div>";
    }
  } else {
    h += '<h4 class="da-h">IS code — from the notes</h4>';
    for (i = 0; i < hits.length; i++){
      it = hits[i].it;
      h += '<div class="kdcode"><span class="kdcodeno">' + esc(it[0]) + "</span>" +
        (it[1] ? '<span class="kdcodetitle">' + esc(it[1]) + "</span>" : "") +
        (it[2] ? '<div class="kdapplies">' + formatMath(it[2]) + "</div>" : "") +
        '<span class="segref">Theory card “' + esc(hits[i].card.title) + "”</span></div>";
    }
  }
  return h;
}
function askNotesBlocks(chunks){
  var h = "", i, sc;
  for (i = 0; i < chunks.length; i++){
    sc = chunks[i];
    h += '<div class="da-note"><div class="da-noteh">From the notes — ' + esc(sc.ch.f) +
      " · " + esc(sc.ch.h) + "</div><p>" + esc(sc.ch.t) + "</p></div>";
  }
  return h;
}
function askOpenBtns(cards){
  var h = '<div class="da-btns">', i, c, seen = {};
  for (i = 0; i < cards.length; i++){
    c = cards[i];
    if (!c || seen[c.id]) continue;
    seen[c.id] = 1;
    if (c.kind === "theory")
      h += '<button class="da-btn primary" data-open="' + c.id + '" type="button">Open full theory card — ' + esc(c.title) + "</button>";
    else if (c.kind === "uploaded" && c.uplKind === "theory")
      h += '<button class="da-btn primary" data-open="' + c.id + '" type="button">Open uploaded section — ' + esc(c.title) + " (" + esc(c.sourceFile || "") + ")</button>";
    else if (c.kind === "uploaded")
      h += '<button class="da-btn" data-open="' + c.id + '" type="button">Uploaded card — ' + esc(String(c.stem || "").slice(0, 60)) + " (" + esc(c.sourceFile || "") + ")</button>";
    else
      h += '<button class="da-btn" data-open="' + c.id + '" type="button">PYQ · ESE ' + c.year + " Q" + c.q + " — " + esc(c.subjName) + "</button>";
  }
  return h + "</div>";
}
function askNotFound(q, ranked, hasUploads){
  var h = '<div class="da-topic">Not in your notes</div>' +
    "<p>“" + esc(q) + "” doesn’t match anything in your notes. I searched the 16 notes files, " +
    "the 88 theory cards, the formulas, data values and IS codes, and the PYQ explanations" +
    (hasUploads ? ", plus the files you uploaded" : "") +
    " — no section covers it, so I haven’t guessed an answer.</p>";
  var close = [];
  for (var i = 0; i < ranked.length && close.length < 3; i++)
    if (ranked[i].s > 0) close.push(ranked[i].c);
  if (!close.length) close = [CARD_BY_ID[67], CARD_BY_ID[30], CARD_BY_ID[56]].filter(Boolean);
  h += '<p class="da-lead">Closest topics that are in the deck — tap one to see its explanation:</p><div class="da-btns">';
  close.forEach(function(c){
    h += '<button class="da-btn" data-ask="' + esc(c.title) + '" type="button">' + esc(c.title) + " — " + esc(c.subjName) + "</button>";
  });
  return { html: h + "</div>", found: false };
}
function askSegsFor(card, toks){
  var segs = splitTheorySegs(splitSubtopic(card.theory).body), picked = [], i, j, low;
  for (i = 0; i < segs.length; i++){
    low = segs[i].toLowerCase();
    for (j = 0; j < toks.length; j++)
      if (toks[j].length >= 3 && low.indexOf(toks[j]) !== -1){ picked.push(segs[i]); break; }
  }
  if (!picked.length) picked = segs.slice(0, 2);
  return picked.slice(0, 4).join(" ");
}
function askBuildDiff(aRaw, bRaw, qRaw, extra){
  extra = extra || {};
  var toksA = askToks(aRaw), toksB = askToks(bRaw);
  var rA = askFindTheory(toksA, null, extra.cards);
  var rB = askFindTheory(toksB, rA[0] ? rA[0].c.subj : null, extra.cards);
  var TA = rA[0], TB = rB[0];
  /* both sides often live on one card (smoothing vs levelling, CPM vs
     PERT): if side A's card also covers side B well, use it for both */
  if (TA && TB && TA.c.id !== TB.c.id &&
      askScoreTheory(TA.c, toksB, "", null) >= TB.s * 0.5)
    TB = { c: TA.c, s: TB.s };
  if ((!TA || TA.s < 6) && (!TB || TB.s < 6)) return askNotFound(qRaw, rA.concat(rB), !!(extra.cards && extra.cards.length));
  if (!TA || TA.s < 6) return askBuildSingle(qRaw, toksB, rB, "“" + aRaw.trim() + "” isn’t covered as its own topic in the notes — here is the side that is:", extra);
  if (!TB || TB.s < 6) return askBuildSingle(qRaw, toksA, rA, "“" + bRaw.trim() + "” isn’t covered as its own topic in the notes — here is the side that is:", extra);
  var aName = aRaw.trim().replace(/\?+$/, ""), bName = bRaw.trim().replace(/\?+$/, "");
  var h = '<div class="da-topic">' + esc(aName) + " vs " + esc(bName) + '</div>' +
    '<div class="da-subj">Difference · from your notes</div><div class="da-cols">';
  [[aName, TA, toksA], [bName, TB, toksB]].forEach(function(side){
    h += '<div class="da-col"><div class="da-colh">' + esc(side[0]) + '</div>' +
      '<div class="da-colsub">Theory card “' + esc(side[1].c.title) + "” · " + esc(side[1].c.subjName) + "</div>" +
      theoryHTML(askSegsFor(side[1].c, side[2])) + "</div>";
  });
  h += "</div>";
  // segments that put the two side by side in one place
  var both = [], seenSeg = {};
  [TA.c, TB.c].forEach(function(card){
    splitTheorySegs(splitSubtopic(card.theory).body).forEach(function(seg){
      var low = seg.toLowerCase(), hasA = false, hasB = false, j;
      for (j = 0; j < toksA.length; j++) if (toksA[j].length >= 3 && low.indexOf(toksA[j]) !== -1) hasA = true;
      for (j = 0; j < toksB.length; j++) if (toksB[j].length >= 3 && low.indexOf(toksB[j]) !== -1) hasB = true;
      if (hasA && hasB && !seenSeg[seg]){ seenSeg[seg] = 1; both.push(seg); }
    });
  });
  if (both.length)
    h += '<h4 class="da-h">Put side by side in the notes</h4>' + theoryHTML(both.slice(0, 2).join(" "));
  var chA = askTopChunks(toksA, TA.c.subj, 1, 1, extra.notes), chB = askTopChunks(toksB, TB.c.subj, 1, 1, extra.notes);
  h += askNotesBlocks(chA.concat(chB));
  var src = "Source: theory cards “" + TA.c.title + "” and “" + TB.c.title + "”";
  if (chA.length) src += " · Notes file " + chA[0].ch.f + " — " + chA[0].ch.h;
  if (chB.length) src += " · Notes file " + chB[0].ch.f + " — " + chB[0].ch.h;
  h += '<div class="da-src">' + esc(src) + "</div>";
  var rel = askRelatedPYQ(TA.c, toksA.concat(toksB), 2, extra.cards);
  h += askOpenBtns([TA.c, TB.c].concat(rel));
  return { html: h, found: true };
}
function askBuildSingle(qRaw, toks, ranked, leadNote, extra){
  extra = extra || {};
  var low = qRaw.toLowerCase();
  var wantFormula = /\bformula/.test(low);
  var wantCode = /\b(is\s*code|code|govern|is\s*\d{3,4})\b/.test(low);
  var kdF = wantFormula ? askSearchKD(toks, "f") : [];
  var kdC = wantCode ? askSearchKD(toks, "c") : [];
  /* Pull from the notes text itself: if the best-matching notes section
     belongs to another subject and that subject's best card is a real
     contender, answer from that subject. */
  if (ranked[0]){
    var rawTop = askTopChunks(toks, null, 1, 1, extra.notes);
    if (rawTop.length && rawTop[0].s >= 12 && rawTop[0].ch.k !== ranked[0].c.subj){
      for (var ci = 0; ci < ranked.length; ci++)
        if (ranked[ci].c.subj === rawTop[0].ch.k && ranked[ci].s >= ranked[0].s * 0.45){
          var cent = ranked.splice(ci, 1)[0];
          ranked.unshift(cent);
          break;
        }
    }
  }
  /* When the strongest formula / IS-code hit lives on another theory card,
     answer from that card — it is the one the notes attach the item to.
     This runs last so it wins over the notes-section pull above. */
  var kdTop = (wantCode && kdC.length) ? kdC[0] : (wantFormula && kdF.length) ? kdF[0] : null;
  if (kdTop && ranked[0] && kdTop.card.id !== ranked[0].c.id){
    for (var ki = 0; ki < ranked.length; ki++)
      if (ranked[ki].c.id === kdTop.card.id && ranked[ki].s >= ranked[0].s * 0.5){
        var kent = ranked.splice(ki, 1)[0];
        ranked.unshift(kent);
        break;
      }
  }
  var top = ranked[0], T = top.c;
  var chunks = askTopChunks(toks, T.subj, 2, toks.length >= 3 ? 2 : 1, extra.notes);
  if (!chunks.length) chunks = askTopChunks(toks, T.subj, 2, 1, extra.notes);
  var h = '<div class="da-topic">' + formatMath(T.title) + '</div>' +
    '<div class="da-subj">' + esc(T.subjName) + " · theory card</div>";
  if (leadNote) h += '<p class="da-lead">' + esc(leadNote) + "</p>";
  if (wantFormula && kdF.length) h += askKdLead(kdF, "f");
  if (wantCode && kdC.length) h += askKdLead(kdC, "c");
  if (wantFormula && !kdF.length && !(KD_ALL[T.id] && KD_ALL[T.id].f && KD_ALL[T.id].f.length))
    h += '<p class="da-lead">No separate formula is listed for this topic in the notes — the formula, where the notes give one, is inside the key points below.</p>';
  if (wantCode && !kdC.length && !(KD_ALL[T.id] && KD_ALL[T.id].c && KD_ALL[T.id].c.length))
    h += '<p class="da-lead">No IS code is listed for this topic in the notes — I haven’t guessed one. What the notes do say is below.</p>';
  h += '<h4 class="da-h">Key points — from the theory card</h4>' +
    theoryHTML(splitSubtopic(T.theory).body) + keyDataHTML(T) + figuresHTML(T);
  if (T.back) h += '<h4 class="da-h">Watch out — the trap PYQs set</h4>' + theoryHTML(T.back);
  h += askNotesBlocks(chunks);
  var src = "Source: theory card “" + T.title + "” (" + T.subjName + ")";
  if (T.kind === "uploaded") src = "Source: uploaded file " + (T.sourceFile || "") + " — section “" + T.title + "”";
  if (chunks.length) src += " · Notes file " + chunks[0].ch.f + " — " + chunks[0].ch.h;
  h += '<div class="da-src">' + esc(src) + "</div>";
  h += askOpenBtns([T].concat(askRelatedPYQ(T, toks, 3, extra.cards)));
  return { html: h, found: true };
}
function buildAnswer(qRaw, extra){
  extra = extra || {};
  var raw = String(qRaw || "").trim();
  if (!raw) return { html: "<p> Type a topic or a question — for example a formula, a difference, or an IS code.</p>", found: false };
  var dm = /(?:difference|diff\.?)\s+between\s+(.+?)\s+and\s+(.+?)\s*\??$/i.exec(raw) ||
           /^(.+?)\s+(?:vs\.?|versus)\s+(.+?)\s*\??$/i.exec(raw);
  if (dm) return askBuildDiff(dm[1], dm[2], raw, extra);
  var toks = askToks(raw);
  if (!toks.length) return askNotFound(raw, [], !!(extra.cards && extra.cards.length));
  var ranked = askFindTheory(toks, null, extra.cards);
  var chunks = askTopChunks(toks, ranked[0] ? ranked[0].c.subj : null, 1, 1, extra.notes);
  var kdHit = askSearchKD(toks, "f").length || askSearchKD(toks, "c").length || askSearchKD(toks, "d").length;
  var found = (ranked[0] && ranked[0].s >= 10) || (chunks.length && chunks[0].s >= 9) || kdHit > 0;
  if (!found) return askNotFound(raw, ranked, !!(extra.cards && extra.cards.length));
  return askBuildSingle(raw, toks, ranked, "", extra);
}
/* Structured retrieval for the AI assistant (server action
   agentChat): the same scoring the deterministic answers above use,
   returned as plain-text evidence the model may quote — the top theory
   card with its key-point segments and trap note, the best-matching
   notes sections, formula / data / IS-code hits, and the related PYQ
   cards. `found` mirrors the deterministic answer's gate, so the assistant
   can say plainly when a topic is not in the notes. */
function agentEvidence(qRaw, extra){
  extra = extra || {};
  var raw = String(qRaw || "").trim();
  var out = { found: false, theoryCard: null, chunks: [], formulas: [], data: [], codes: [], related: [] };
  if (!raw) return out;
  var toks = askToks(raw);
  if (!toks.length) return out;
  var ranked = askFindTheory(toks, null, extra.cards);
  var top = ranked[0];
  var chunks = askTopChunks(toks, top ? top.c.subj : null, 2, 1, extra.notes);
  var kdF = askSearchKD(toks, "f"), kdD = askSearchKD(toks, "d"), kdC = askSearchKD(toks, "c");
  out.found = !!((top && top.s >= 10) || (chunks.length && chunks[0].s >= 9) || kdF.length || kdD.length || kdC.length);
  if (top && top.s >= 6){
    var T = top.c;
    out.theoryCard = {
      id: T.id,
      title: T.title || "",
      subjName: T.subjName,
      keyPoints: askSegsFor(T, toks),
      trap: T.back || "",
      uploaded: T.kind === "uploaded",
      sourceFile: T.sourceFile || "",
    };
  }
  out.chunks = chunks.map(function(x){ return { f: x.ch.f, h: x.ch.h, t: x.ch.t }; });
  out.formulas = kdF.map(function(x){ return { eq: x.it[0], sym: x.it[1] || "", card: x.card.title }; });
  out.data = kdD.map(function(x){ return { item: x.it[0], val: x.it[1] || "", card: x.card.title }; });
  out.codes = kdC.map(function(x){ return { code: x.it[0], title: x.it[1] || "", card: x.card.title }; });
  if (top) out.related = askRelatedPYQ(top.c, toks, 4, extra.cards).map(function(c){
    return {
      id: c.id, kind: c.kind, year: c.year || null, q: c.q || null,
      subjName: c.subjName, stem: String(c.stem || c.title || "").slice(0, 160),
    };
  });
  return out;
}
export { buildAnswer, agentEvidence };
