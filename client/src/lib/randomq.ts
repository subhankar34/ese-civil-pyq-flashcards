// @ts-nocheck
/* Random-question generator, ported verbatim from the previous build.
   Every generated question is assembled from content already in this deck:
   the key data, formulas and IS codes compiled onto the theory cards and
   the theory cards' own key-point segments. Distractors are other real
   values, formulas or codes — same subject first, deck-wide only when a
   subject pool is too small to fill four options. Nothing is invented. */

import { ALL, ISDATA, shuffled } from "./deck";
import { findSegLabel, isSourceRef, splitTheorySegs, splitSubtopic } from "./mathfmt";
import bankData from "../data/bankq.json";
import pyqData from "../data/pyqq.json";
import pyqIrrData from "../data/pyqi.json";
import pyqHwyData from "../data/pyqh.json";
import pyqBmcData from "../data/pyqb.json";
import pyqSaData from "../data/pyqs.json";

/* Fresh question bank (data/bankq.json): 99 MCQs written for this deck in
   the style, topics and difficulty of the ESE PYQ bank and the Made Easy
   re-attempt bank (Test-23 aptitude topics included), each grounded in a
   notes theory card or a worked formula and carrying its source citation.
   Every stem was screened at build time against all 1,500 PYQ stems and
   all 250 Made Easy stems (word-set Jaccard < 0.50 for every question) —
   none is a copy or near-duplicate of an existing question. */
var BANK = (bankData && bankData.bank) || [];
function rqBuildBankItem(item){
  return { kind: "mcq", bank: true, qtype: "MCQ", type: "Fresh bank · " + item.topic, subjName: item.subjName,
    q: item.q,
    options: shuffled(item.options, ((Math.random() * 1e6) | 0) + 29),
    correct: item.correct, explain: item.explain, cite: item.cite };
}
function rqBuildBank(sp, subj){
  var pool = BANK.filter(function(b){ return subj === "all" || b.subj === subj; });
  if (!pool.length) return null;
  return rqBuildBankItem(rqPick(pool));
}

/* Verified PYQ files (data/pyqq.json + data/pyqi.json +
   data/pyqh.json + data/pyqb.json + data/pyqs.json): real
   previous-year questions the user supplied as CSVs, in five
   subject pools.
   — Hydrology (hydrology_pyq_verified.csv): all 200 questions
     HYD-001…HYD-200 (SSC JE, state JE/AE, GATE CE and others),
     replacing the earlier 12-question starter file. 177 rows are
     marked PASS in the file's own verification and 23 are marked
     WARN; the user explicitly asked for all 200, WARN included.
   — Irrigation Engineering (irrigation_engineering_pyq_verified.csv):
     all 200 questions IRR-001…IRR-200 (SSC JE, state JE/AE, TGPSC /
     UKPSC / UPPSC and others). 159 rows are marked PASS in the file's
     own verification and 41 are marked WARN; the user explicitly
     asked for all 200, WARN included. Every one is a single-answer
     question (the file's question_type column is its category tag —
     Conceptual, Numerical, Factual, Formula-based, Statement-Based,
     Assertion-Reason, Matching — shown as the question's type tag).
   — Highway Engineering (highway_engineering_pyq_verified.csv):
     all 200 questions HWY-001…HWY-200 (DSSSB / JKSSB / TSPSC JE and
     others). 109 rows are marked PASS in the file's own verification
     and 91 are marked WARN — every WARN row is flagged only on its
     tag (an auto-appended detected concept); options and solutions
     are verified PASS on all 200. The user explicitly asked for all
     200, WARN included. Every one is a single-answer question (the
     file's question_type column is its category tag — Conceptual,
     Numerical, Factual, Code/Standard-based, Statement-Based,
     Formula, Formula-based, Match the Following — shown as the
     question's type tag).
   — Building Materials & Construction (bmc_pyq_verified.csv):
     all 200 questions BMC-001…BMC-200 (SSC JE, state JE/AE, DSSSB /
     DDA and others). 22 rows are marked PASS in the file's own
     verification and 178 are marked WARN — every WARN row is
     flagged only on its tag (an auto-appended detected concept);
     options and solutions are verified PASS on all 200. The user
     explicitly asked for all 200, WARN included. Every one is a
     single-answer question (the file's question_type column is its
     category tag — MCQ, Conceptual, Factual, IS Code, Match the
     Following and others — shown as the question's type tag).
   — Structural Analysis (structural_analysis_pyq_verified.csv):
     all 200 questions SA-001…SA-200 (GATE CE, SSC JE, state JE/AE,
     RRB JE and others). 18 rows are marked PASS in the file's own
     verification and 182 are marked WARN — every WARN row is
     flagged only on its tag (an auto-appended detected concept);
     options and solutions are verified PASS on all 200. The user
     explicitly asked for all 200, WARN included. Every one is a
     single-answer question (the file's question_type column is its
     category tag — Conceptual, Numerical, MCQ, Formula MCQ,
     Statement-Based, Match the Following and others — shown as the
     question's type tag).
   Each question carries its chapter (the file's subtopic — 80
   Hydrology chapters, 62 Irrigation chapters, 72 Highway chapters,
   88 BMC chapters, 116 Structural Analysis chapters),
   exam, year, worked solution summary and solution source URL,
   copied verbatim. Five Hydrology questions are MSQ (multiple
   correct options): they carry correctSet and are marked with the
   ESE scheme extrapolated to multi-select (see RandomView). */
var PYQ_SOURCES = [
  { name: "hydrology_pyq_verified.csv", rows: (pyqData && pyqData.pyq) || [] },
  { name: "irrigation_engineering_pyq_verified.csv", rows: (pyqIrrData && pyqIrrData.pyq) || [] },
  { name: "highway_engineering_pyq_verified.csv", rows: (pyqHwyData && pyqHwyData.pyq) || [] },
  { name: "bmc_pyq_verified.csv", rows: (pyqBmcData && pyqBmcData.pyq) || [] },
  { name: "structural_analysis_pyq_verified.csv", rows: (pyqSaData && pyqSaData.pyq) || [] },
];
var PYQ_ALL = [];
PYQ_SOURCES.forEach(function(s){
  s.rows.forEach(function(p){ PYQ_ALL.push({ item: p, file: s.name }); });
});
/* Chapter filter entries for the Random view's dropdown: one per
   (subject, chapter) pair across all five files, keyed
   "subj|chapter" so a chapter draw always lands in the right
   subject's file. */
var PYQ_CHAPTERS: { key: string; subj: string; subjName: string; chapter: string }[] = [];
PYQ_ALL.forEach(function(e){
  var key = e.item.subj + "|" + e.item.chapter;
  if (!PYQ_CHAPTERS.some(function(c){ return c.key === key; }))
    PYQ_CHAPTERS.push({ key: key, subj: e.item.subj, subjName: e.item.subjName, chapter: e.item.chapter });
});
function rqBuildPyqEntry(e){
  var item = e.item;
  var base = { kind: "mcq", bank: true, pyq: true,
    type: "Verified PYQ", qtype: item.qtype, exam: item.exam, year: item.year,
    subjName: item.subjName + " · " + item.chapter,
    q: item.q,
    /* Options stay in the file's own order — NOT shuffled. Each
       file's explain text names its answer by the file's letter
       ("Option A is correct because…", "Hence, option C is
       correct"), so shuffling the options moved the correct answer
       to a different letter than the explanation states (the green
       highlight and verdict follow the answer text, the explanation
       kept the old letter — the mismatch the user reported). */
    options: item.options.slice(),
    explain: item.explain,
    cite: "Source: " + item.exam + " · " + item.year + " · " + item.id +
      " — verified question from the file " + e.file,
    link: item.url };
  if (item.qtype === "MSQ"){ base.msq = true; base.correctSet = item.correct.slice(); }
  else base.correct = item.correct[0];
  return base;
}
function rqBuildPyqFrom(entries){
  if (!entries.length) return null;
  return rqBuildPyqEntry(rqPick(entries));
}
function rqBuildPyqFile(chapterKey){
  var cut = String(chapterKey).indexOf("|");
  var subj = String(chapterKey).slice(0, cut), chapter = String(chapterKey).slice(cut + 1);
  return rqBuildPyqFrom(PYQ_ALL.filter(function(e){
    return e.item.subj === subj && e.item.chapter === chapter;
  }));
}
function rqBuildPyqSubject(subj){
  return rqBuildPyqFrom(subj === "all" ? PYQ_ALL : PYQ_ALL.filter(function(e){
    return e.item.subj === subj;
  }));
}

/* ---- shuffle sets for the Random view (user request 2026-11-25) ----
   A shuffled set is exam-first: it is dealt from the verified PYQ
   files — the real questions from the different exams (SSC JE, state
   JE/AE, GATE CE, …) — and only topped up with fresh-bank questions
   when the exam pool for the chosen filters runs short. Questions
   generated from the theory cards (IS code / data / formula / symbol
   / concept recall) and questions from the user's uploaded (Anki)
   cards never enter a shuffled set; they remain available in the
   plain random draws (rqGenerate above), in the doubt assistant and
   in the Shaky Review's per-card tests. A chosen chapter stays
   strict: the set is that chapter's file questions alone, with no
   bank top-up, since bank questions belong to no chapter. */
function rqExamQueue(subj, chapter, limit){
  var entries;
  if (chapter && chapter !== "all"){
    var cut = String(chapter).indexOf("|");
    var cSubj = String(chapter).slice(0, cut), cName = String(chapter).slice(cut + 1);
    entries = PYQ_ALL.filter(function(e){
      return e.item.subj === cSubj && e.item.chapter === cName;
    });
  } else {
    entries = subj === "all" ? PYQ_ALL.slice() : PYQ_ALL.filter(function(e){
      return e.item.subj === subj;
    });
  }
  var seen = {};
  var out = [];
  shuffled(entries, ((Math.random() * 1e6) | 0) + 53).forEach(function(e){
    if (out.length >= limit) return;
    var q = rqBuildPyqEntry(e);
    if (!q || seen[q.q]) return;
    seen[q.q] = 1;
    out.push(q);
  });
  if (out.length < limit && !(chapter && chapter !== "all")){
    var bankPool = BANK.filter(function(b){ return subj === "all" || b.subj === subj; });
    shuffled(bankPool, ((Math.random() * 1e6) | 0) + 59).forEach(function(b){
      if (out.length >= limit) return;
      var q = rqBuildBankItem(b);
      if (!q || seen[q.q]) return;
      seen[q.q] = 1;
      out.push(q);
    });
  }
  return out;
}

const KD_ALL = ISDATA;
var RQ_POOLS = {};
function rqPool(subj){
  if (RQ_POOLS[subj]) return RQ_POOLS[subj];
  var pool = { data: [], formulas: [], codes: [], symbols: [], concepts: [] };
  ALL.forEach(function(c){
    if (c.kind !== "theory") return;
    if (subj !== "all" && c.subj !== subj) return;
    var kd = KD_ALL[c.id];
    if (kd){
      (kd.d || []).forEach(function(d){ pool.data.push({ card: c, value: d[0], what: d[1] || "", ref: d[2] || "" }); });
      (kd.f || []).forEach(function(f){
        pool.formulas.push({ card: c, eq: f[0], sym: f[1] || "", ref: f[2] || "" });
        (f[1] || "").split(";").forEach(function(part){
          var m = /^\s*([^=]{1,28}?)\s*=\s*(.+)$/.exec(part);
          if (m && m[2].trim().length >= 4)
            pool.symbols.push({ card: c, eq: f[0], sym: m[1].trim(), meaning: m[2].trim(), ref: f[2] || "" });
        });
      });
      (kd.c || []).forEach(function(cd){ pool.codes.push({ card: c, code: cd[0], title: cd[1] || "", applies: cd[2] || "" }); });
    }
    var body = splitSubtopic(c.theory).body;
    splitTheorySegs(body).forEach(function(seg){
      var ref = "", m = /\s*(\((?:Notes:[^)]*)\)|\[[^\]]{3,120}\])\s*$/.exec(seg);
      if (m && (m[1].charAt(0) === "(" || isSourceRef(m[1].slice(1, -1)))){
        ref = m[1]; seg = seg.slice(0, m.index).trim();
      }
      var label = findSegLabel(seg);
      if (!label) return;
      var text = seg.slice(label.length + 2).trim();
      if (text.length < 40 || text.length > 420) return;
      pool.concepts.push({ card: c, label: label, text: text, ref: ref });
    });
  });
  RQ_POOLS[subj] = pool;
  return pool;
}
function rqPick(arr){ return arr[Math.floor(Math.random() * arr.length)]; }
function rqOptions(correctItem, subjArr, allArr, keyFn){
  var opts = [correctItem], seen = {};
  seen[keyFn(correctItem)] = 1;
  function fill(arr){
    var copy = shuffled(arr, ((Math.random() * 1e6) | 0) + 7);
    for (var i = 0; i < copy.length && opts.length < 4; i++){
      var k = keyFn(copy[i]);
      if (!seen[k]){ seen[k] = 1; opts.push(copy[i]); }
    }
  }
  fill(subjArr);
  if (opts.length < 4 && allArr !== subjArr) fill(allArr);
  if (opts.length < 4) return null;
  return shuffled(opts, ((Math.random() * 1e6) | 0) + 13);
}
function rqCite(card, ref){
  var s = "Source: " + card.subjName + " · theory card “" + card.title + "”";
  if (ref) s += " · " + (ref.charAt(0) === "(" ? ref : "Notes: " + ref);
  return s;
}
function rqBuildCode(sp, subj){
  if (!sp.codes.length) return null;
  var item = rqPick(sp.codes);
  var opts = rqOptions(item, sp.codes, rqPool("all").codes, function(x){ return x.code; });
  if (!opts) return null;
  return { kind: "mcq", qtype: "MCQ", type: "IS code", subjName: item.card.subjName,
    q: "Which code covers: " + (item.title || item.applies) + "?",
    options: opts.map(function(x){ return x.code; }), correct: item.code,
    explain: item.code + " — " + item.title + (item.applies ? ". " + item.applies : ""),
    cite: rqCite(item.card, "") };
}
function rqBuildData(sp, subj){
  if (!sp.data.length) return null;
  var item = rqPick(sp.data);
  var opts = rqOptions(item, sp.data, rqPool("all").data,
    function(x){ return String(x.value).toLowerCase().trim(); });
  if (!opts) return null;
  return { kind: "mcq", qtype: "MCQ", type: "Data recall", subjName: item.card.subjName,
    q: "Which of the following correctly states " + (item.what ? "the " + item.what : "this value from the notes") + "?",
    options: opts.map(function(x){ return x.value; }), correct: item.value,
    explain: item.what ? "That is the notes' entry for " + item.what + "." : "",
    cite: rqCite(item.card, item.ref) };
}
function rqBuildFormula(sp, subj){
  if (!sp.formulas.length) return null;
  var item = rqPick(sp.formulas);
  var opts = rqOptions(item, sp.formulas, rqPool("all").formulas,
    function(x){ return String(x.eq).toLowerCase().trim(); });
  if (!opts) return null;
  return { kind: "mcq", qtype: "MCQ", type: "Formula", subjName: item.card.subjName,
    q: "Which of the following is a correct relation from the theory card “" + item.card.title + "”?",
    options: opts.map(function(x){ return x.eq; }), correct: item.eq,
    explain: item.sym ? "Where " + item.sym : "",
    cite: rqCite(item.card, item.ref) };
}
function rqBuildSymbol(sp, subj){
  if (!sp.symbols.length) return null;
  var item = rqPick(sp.symbols);
  var opts = rqOptions(item, sp.symbols, rqPool("all").symbols,
    function(x){ return x.meaning.toLowerCase().trim(); });
  if (!opts) return null;
  return { kind: "mcq", qtype: "MCQ", type: "Formula symbol", subjName: item.card.subjName,
    q: "In the relation " + item.eq + " — the symbol " + item.sym + " stands for:",
    options: opts.map(function(x){ return x.meaning; }), correct: item.meaning,
    explain: item.sym + " = " + item.meaning + ", in " + item.eq + ".",
    cite: rqCite(item.card, item.ref) };
}
function rqBuildConcept(sp, subj){
  if (!sp.concepts.length) return null;
  var item = rqPick(sp.concepts);
  return { kind: "recall", qtype: "Recall", type: "Concept recall", subjName: item.card.subjName,
    q: "From the theory card “" + item.card.title + "” — recall the key point: " + item.label + ".",
    answer: item.text, explain: "",
    cite: rqCite(item.card, item.ref) };
}
function rqBuildUploaded(uploaded, subj){
  var pool = (uploaded || []).filter(function(c){
    return subj === "all" || c.subj === subj;
  });
  if (!pool.length) return null;
  var item = rqPick(pool);
  if (item.uplKind === "theory"){
    return { kind: "recall", qtype: "Recall", type: "Uploaded notes", subjName: item.subjName,
      q: "From your uploaded file “" + (item.sourceFile || "") + "” — recall the section: " + (item.title || "") + ".",
      answer: item.theory, explain: "",
      cite: "Source: uploaded file " + (item.sourceFile || "") + " · " + item.subjName };
  }
  return { kind: "recall", qtype: "Recall", type: "Uploaded card", subjName: item.subjName,
    q: "From your uploaded card (" + (item.sourceFile || "your file") + ") — recall the answer: " + (item.stem || ""),
    answer: item.back, explain: "",
    cite: "Source: uploaded file " + (item.sourceFile || "") + " · " + item.subjName };
}
function rqGenerate(subj, uploaded, chapter){
  // A chosen chapter filters to the verified PYQ files alone: the
  // chapter key names its subject ("subj|chapter"), so a chapter draw
  // is a file question from that chapter of that subject's file,
  // whatever the subject filter says.
  if (chapter && chapter !== "all") return rqBuildPyqFile(chapter);
  var sp = rqPool(subj);
  var builders = [];
  if (sp.codes.length) builders.push(rqBuildCode);
  if (sp.data.length) builders.push(rqBuildData);
  if (sp.formulas.length) builders.push(rqBuildFormula);
  if (sp.symbols.length) builders.push(rqBuildSymbol);
  if (sp.concepts.length) builders.push(rqBuildConcept);
  var upPool = (uploaded || []).filter(function(c){ return subj === "all" || c.subj === subj; });
  if (upPool.length) builders.push(function(){ return rqBuildUploaded(uploaded, subj); });
  // The fresh bank joins the same pool as the generated questions (three
  // slots, so roughly a third of draws come from the bank when it has
  // questions for the chosen subject).
  if (BANK.some(function(b){ return subj === "all" || b.subj === subj; })){
    builders.push(rqBuildBank); builders.push(rqBuildBank); builders.push(rqBuildBank);
  }
  // The verified PYQ files join the same pool: all five files for
  // All subjects, and each file for its own subject (Hydrology /
  // Irrigation / Highway / BMC / Structural), two slots.
  if (subj === "all" || subj === "Hydrology" || subj === "Irrigation" || subj === "Highway" || subj === "BMC" || subj === "Structural"){
    builders.push(function(){ return rqBuildPyqSubject(subj); });
    builders.push(function(){ return rqBuildPyqSubject(subj); });
  }
  if (!builders.length) return null;
  for (var t = 0; t < 10; t++){
    var q = rqPick(builders)(sp, subj);
    if (q) return q;
  }
  return null;
}

/* ---- targeted test for ONE card (the shaky review) ----
   Builds a single PYQ-style question around one specific card's own
   content; the only material from other cards is the distractors,
   which are other real values / formulas / codes (same subject first,
   deck-wide when the subject pool is too small) — nothing is invented.
   Theory card: an MCQ from the card's own key data (a data value, a
   formula, an IS code, a formula symbol), falling back to a concept
   recall drawn from the card's own theory segments, then null.
   Uploaded (Anki) card: a flash card becomes an MCQ whose options are
   its own back plus the backs of the user's other uploaded cards when
   at least three usable ones exist, otherwise a recall; an uploaded
   theory section is a recall of that section. */
function rqCardItems(card){
  var kd = KD_ALL[card.id];
  var items = { data: [], formulas: [], codes: [], symbols: [] };
  if (!kd) return items;
  (kd.d || []).forEach(function(d){ items.data.push({ card: card, value: d[0], what: d[1] || "", ref: d[2] || "" }); });
  (kd.f || []).forEach(function(f){
    items.formulas.push({ card: card, eq: f[0], sym: f[1] || "", ref: f[2] || "" });
    (f[1] || "").split(";").forEach(function(part){
      var m = /^\s*([^=]{1,28}?)\s*=\s*(.+)$/.exec(part);
      if (m && m[2].trim().length >= 4)
        items.symbols.push({ card: card, eq: f[0], sym: m[1].trim(), meaning: m[2].trim(), ref: f[2] || "" });
    });
  });
  (kd.c || []).forEach(function(cd){ items.codes.push({ card: card, code: cd[0], title: cd[1] || "", applies: cd[2] || "" }); });
  return items;
}
function rqCardConcepts(card){
  var out = [];
  var body = splitSubtopic(card.theory).body;
  splitTheorySegs(body).forEach(function(seg){
    var ref = "", m = /\s*(\((?:Notes:[^)]*)\)|\[[^\]]{3,120}\])\s*$/.exec(seg);
    if (m && (m[1].charAt(0) === "(" || isSourceRef(m[1].slice(1, -1)))){
      ref = m[1]; seg = seg.slice(0, m.index).trim();
    }
    var label = findSegLabel(seg);
    if (!label) return;
    var text = seg.slice(label.length + 2).trim();
    if (text.length < 40 || text.length > 420) return;
    out.push({ card: card, label: label, text: text, ref: ref });
  });
  return out;
}
function rqForTheoryCard(card){
  var items = rqCardItems(card);
  var sp = rqPool(card.subj);
  var all = rqPool("all");
  var tries = [];
  items.data.forEach(function(item){
    tries.push(function(){
      var opts = rqOptions(item, sp.data, all.data, function(x){ return String(x.value).toLowerCase().trim(); });
      if (!opts) return null;
      return { kind: "mcq", type: "Data recall", subjName: card.subjName,
        q: "Which of the following correctly states " + (item.what ? "the " + item.what : "this value from the notes") + "?",
        options: opts.map(function(x){ return x.value; }), correct: item.value,
        explain: item.what ? "That is the notes' entry for " + item.what + "." : "",
        cite: rqCite(card, item.ref) };
    });
  });
  items.formulas.forEach(function(item){
    tries.push(function(){
      var opts = rqOptions(item, sp.formulas, all.formulas, function(x){ return String(x.eq).toLowerCase().trim(); });
      if (!opts) return null;
      return { kind: "mcq", type: "Formula", subjName: card.subjName,
        q: "Which of the following is a correct relation from the theory card “" + card.title + "”?",
        options: opts.map(function(x){ return x.eq; }), correct: item.eq,
        explain: item.sym ? "Where " + item.sym : "",
        cite: rqCite(card, item.ref) };
    });
  });
  items.codes.forEach(function(item){
    tries.push(function(){
      var opts = rqOptions(item, sp.codes, all.codes, function(x){ return x.code; });
      if (!opts) return null;
      return { kind: "mcq", type: "IS code", subjName: card.subjName,
        q: "Which code covers: " + (item.title || item.applies) + "?",
        options: opts.map(function(x){ return x.code; }), correct: item.code,
        explain: item.code + " — " + item.title + (item.applies ? ". " + item.applies : ""),
        cite: rqCite(card, "") };
    });
  });
  items.symbols.forEach(function(item){
    tries.push(function(){
      var opts = rqOptions(item, sp.symbols, all.symbols, function(x){ return x.meaning.toLowerCase().trim(); });
      if (!opts) return null;
      return { kind: "mcq", type: "Formula symbol", subjName: card.subjName,
        q: "In the relation " + item.eq + " — the symbol " + item.sym + " stands for:",
        options: opts.map(function(x){ return x.meaning; }), correct: item.meaning,
        explain: item.sym + " = " + item.meaning + ", in " + item.eq + ".",
        cite: rqCite(card, item.ref) };
    });
  });
  var order = shuffled(tries, ((Math.random() * 1e6) | 0) + 31);
  for (var i = 0; i < order.length; i++){
    var q = order[i]();
    if (q) return q;
  }
  var concepts = rqCardConcepts(card);
  if (concepts.length){
    var item2 = rqPick(concepts);
    return { kind: "recall", type: "Concept recall", subjName: card.subjName,
      q: "From the theory card “" + card.title + "” — recall the key point: " + item2.label + ".",
      answer: item2.text, explain: "",
      cite: rqCite(card, item2.ref) };
  }
  return null;
}
function rqForUploadedCard(card, uploaded){
  var cite = "Source: uploaded file " + (card.sourceFile || "") + " · " + card.subjName;
  if (card.uplKind === "theory"){
    return { kind: "recall", type: "Uploaded notes", subjName: card.subjName,
      q: "From your uploaded file “" + (card.sourceFile || "") + "” — recall the section: " + (card.title || "") + ".",
      answer: card.theory || card.back || "", explain: "", cite: cite };
  }
  var back = (card.back || "").trim();
  if (back && back.length <= 300){
    var usable = function(c){
      var b = (c.back || "").trim();
      return c.id !== card.id && c.uplKind !== "theory" && b && b.length <= 300 && b !== back;
    };
    var others = (uploaded || []).filter(usable);
    var sameFile = others.filter(function(c){ return c.sourceFile === card.sourceFile; });
    var pool = sameFile.length >= 3 ? sameFile : others;
    var seen = {}, distract = [];
    shuffled(pool, ((Math.random() * 1e6) | 0) + 41).forEach(function(c){
      var b = (c.back || "").trim();
      var k = b.toLowerCase();
      if (!seen[k] && distract.length < 3){ seen[k] = 1; distract.push(b); }
    });
    if (distract.length >= 3){
      return { kind: "mcq", type: "Uploaded card test", subjName: card.subjName,
        q: card.stem || "",
        options: shuffled([back].concat(distract), ((Math.random() * 1e6) | 0) + 43),
        correct: back, explain: "", cite: cite };
    }
  }
  return { kind: "recall", type: "Uploaded card", subjName: card.subjName,
    q: "From your uploaded card (" + (card.sourceFile || "your file") + ") — recall the answer: " + (card.stem || ""),
    answer: card.back || "", explain: "", cite: cite };
}
function rqForCard(card, uploaded){
  if (!card) return null;
  if (card.kind === "theory") return rqForTheoryCard(card);
  if (card.kind === "uploaded") return rqForUploadedCard(card, uploaded);
  return null;
}

export { rqGenerate, rqForCard, rqExamQueue, PYQ_CHAPTERS };
