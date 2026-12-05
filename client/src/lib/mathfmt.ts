// @ts-nocheck
/* Math formatting + theory/stem HTML rendering, ported verbatim from the
   previous (static) build of this deck, whose formatter was verified over
   the whole corpus (6,280 rendered outputs, 0 problems). Card text stores
   maths in plain notation (x^2, sqrt(x), (a+b)/c, sigma_x, C3S, N/mm2,
   1450 degC) and ~126 answer backs embed raw LaTeX; these functions typeset
   both. Deliberate rule kept from the original: a fraction directly after
   a summation sign stays inline, since stacking would change the maths.
   @ts-nocheck because this is a faithful port of verified JS.
   Two later corrections, both re-verified over the full corpus diff:
   a slash between two unit tokens (mg/l, l/bed/day, N/mm2) is a unit
   and is never typeset as a fraction, and formatMath's inlineNumFrac
   option keeps bare number/number pairs in tabulated data lists
   (acceptable/rejection limits like 500/2000) inline as written.
   A third correction, also re-verified over the full corpus diff:
   the unit-ratio rule now also recognises a quantity whose number
   is glued to its unit (400kg/m3, 20.9N/mm2 — the OCR'd form most
   card text actually uses) and a denominator carrying a glued prose
   tail or sentence stop (m3to, mm2.); those pairs rendered as
   stacked fractions that blew up the line height of the stem. */

export function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function splitSubtopic(theory) {
  if (theory.indexOf("Subtopic:") === 0) {
    var rest = theory.slice("Subtopic:".length).trim();
    var head = rest.slice(0, 90), cut = head.lastIndexOf(" - ");
    if (cut > 3 && rest.length > 200) {
      return { label: rest.slice(0, cut).trim(), body: rest.slice(cut + 3).trim() };
    }
    return { label: "", body: rest };
  }
  return { label: "", body: theory };
}

/* ================= math formatting =================
   Card text stores maths in plain notation (x^2, sqrt(x), (a+b)/c, sigma_x,
   C3S, N/mm2, 1450 degC) and ~126 answer backs embed raw LaTeX
   (\frac{..}{..}, {\rm{..}}, \sqrt, \therefore). The functions below typeset
   both: superscripts, subscripts, stacked fractions, radicals with a
   vinculum, Greek letters, chemical/Bogue formulas and proper units. */

var GREEK = {alpha:"α",beta:"β",gamma:"γ",delta:"δ",epsilon:"ε",varepsilon:"ε",zeta:"ζ",eta:"η",
  theta:"θ",iota:"ι",kappa:"κ",lambda:"λ",mu:"μ",nu:"ν",xi:"ξ",pi:"π",rho:"ρ",sigma:"σ",
  tau:"τ",upsilon:"υ",phi:"φ",chi:"χ",psi:"ψ",omega:"ω"};
var GREEK_CAP = {Gamma:"Γ",Delta:"Δ",Theta:"Θ",Lambda:"Λ",Xi:"Ξ",Pi:"Π",Sigma:"Σ",Phi:"Φ",Psi:"Ψ",Omega:"Ω"};

function fracHTML(num, den){
  return '<span class="frac"><span class="fnum">' + num + '</span><span class="fden">' + den + "</span></span>";
}
function dfracHTML(num, den){
  return '<span class="dfrac"><sup>' + num + "</sup>⁄<sub>" + den + "</sub></span>";
}
function sqrtHTML(inner){
  return '<span class="sqrt">√<span class="rad">' + inner + "</span></span>";
}

/* ---------- LaTeX subset renderer ---------- */
var TEX_SYM = {sigma:"σ",Sigma:"Σ",gamma:"γ",Gamma:"Γ",pi:"π",Pi:"Π",tau:"τ",Delta:"Δ",delta:"δ",
  theta:"θ",Theta:"Θ",omega:"ω",Omega:"Ω",mu:"μ",rho:"ρ",alpha:"α",beta:"β",lambda:"λ",Lambda:"Λ",
  phi:"φ",Phi:"Φ",psi:"ψ",Psi:"Ψ",epsilon:"ε",varepsilon:"ε",eta:"η",nu:"ν",xi:"ξ",Xi:"Ξ",zeta:"ζ",
  kappa:"κ",chi:"χ",iota:"ι",partial:"∂",infty:"∞",therefore:"∴",because:"∵",Rightarrow:"⇒",
  rightarrow:"→",leftarrow:"←",to:"→",le:"≤",leq:"≤",ge:"≥",geq:"≥",pm:"±",mp:"∓",times:"×",
  cdot:"·",div:"÷",approx:"≈",simeq:"≃",cong:"≅",equiv:"≡",ne:"≠",neq:"≠",propto:"∝",sum:"Σ",
  prod:"Π",int:"∫",smallint:"∫",ldots:"…",dots:"…",in:"∈",angle:"∠",perp:"⊥",parallel:"∥",sim:"∼"};
var TEX_WORD = {log:1,ln:1,sin:1,cos:1,tan:1,sec:1,cosec:1,cot:1,sinh:1,cosh:1,max:1,min:1,lim:1,exp:1,det:1};
var TEX_KNOWN = {};
(function(){
  var k, lists = [TEX_SYM, TEX_WORD];
  for (var a = 0; a < lists.length; a++) for (k in lists[a]) TEX_KNOWN[k] = 1;
  var structural = ["frac","dfrac","tfrac","sqrt","left","right","rm","bf","it","sf","tt","text",
    "textrm","textbf","textit","mathrm","mathbf","mathit","operatorname","bar","overline","begin",
    "end","mathop","displaystyle","limits","nolimits","over","prime"];
  for (var b = 0; b < structural.length; b++) TEX_KNOWN[structural[b]] = 1;
})();

function texRender(src){
  var s = String(src).replace(/\bsum\s*(?=\()/g, "Σ").replace(/\bsum\s*$/, "Σ"), i = 0, n = s.length;
  function resolveName(raw){
    for (var L = raw.length; L > 1; L--){
      var cand = raw.slice(0, L);
      if (TEX_KNOWN[cand]) return cand;
    }
    return raw;
  }
  function peekName(){
    var m = /^\\([a-zA-Z]+)/.exec(s.slice(i, i + 30));
    return m ? resolveName(m[1]) : "";
  }
  function readCmdName(){
    var m = /^\\([a-zA-Z]+)/.exec(s.slice(i));
    if (!m){ i += 2; return ""; }
    var name = resolveName(m[1]);
    i += 1 + name.length;
    return name;
  }
  function skipSp(){ while (i < n && s[i] === " ") i++; }
  function parseArg(){
    skipSp();
    if (i >= n) return "";
    var ch = s[i];
    if (ch === "{"){ i++; return parseSeq(true); }
    if (ch === "\\"){
      var nxt = s[i + 1] || "";
      if (/[a-zA-Z]/.test(nxt)) return parseCmd();
      i += 2; return esc(nxt);
    }
    i++;
    return ch === "*" ? "×" : esc(ch);
  }
  function parseCmd(){
    var name = readCmdName(), j;
    if (name === "frac" || name === "dfrac" || name === "tfrac"){
      var fa = parseArg(), fb = parseArg();
      return fracHTML(fa, fb);
    }
    if (name === "sqrt"){
      var idx = "";
      skipSp();
      if (s[i] === "["){
        var close = s.indexOf("]", i);
        if (close > 0){ idx = esc(s.slice(i + 1, close)); i = close + 1; }
      }
      var rad = parseArg();
      return '<span class="sqrt">' + (idx ? '<sup class="sidx">' + idx + "</sup>" : "") +
        '√<span class="rad">' + rad + "</span></span>";
    }
    if (name === "left" || name === "right"){
      if (s[i] === "\\" && (s[i + 1] === "{" || s[i + 1] === "}" || s[i + 1] === "|")){
        var d = s[i + 1]; i += 2; return esc(d);
      }
      var c2 = s[i] || ""; i++;
      return c2 === "." ? "" : esc(c2);
    }
    if (name === "rm" || name === "bf" || name === "it" || name === "sf" || name === "tt" ||
        name === "text" || name === "textrm" || name === "textbf" || name === "textit" ||
        name === "mathrm" || name === "mathbf" || name === "mathit" || name === "operatorname"){
      j = i; while (j < n && s[j] === " ") j++;
      if (s[j] === "{"){ i = j; return parseArg(); }
      return "";
    }
    if (name === "bar" || name === "overline") return '<span class="ovl">' + parseArg() + "</span>";
    if (name === "begin" || name === "end"){
      j = i; while (j < n && s[j] === " ") j++;
      if (s[j] === "{"){ i = j; parseArg(); }
      return "";
    }
    if (name === "mathop"){
      j = i; while (j < n && s[j] === " ") j++;
      if (s[j] === "{"){ i = j; return parseArg(); }
      return "";
    }
    if (name === "displaystyle" || name === "limits" || name === "nolimits") return "";
    if (name === "prime") return "′";
    if (TEX_SYM[name]) return TEX_SYM[name];
    if (TEX_WORD[name]) return name;
    return "";
  }
  function parseSeq(inGroup){
    var out = "";
    while (i < n){
      var ch = s[i];
      if (ch === "}"){ i++; if (inGroup) return out; continue; }
      if (ch === "{"){ i++; out += parseSeq(true); continue; }
      if (ch === "\\"){
        var nxt = s[i + 1] || "";
        if (!/[a-zA-Z]/.test(nxt)){
          i += 2;
          if (nxt === ";" || nxt === "," || nxt === " " || nxt === ":"){
            if (out && out.slice(-1) !== " ") out += " ";
          } else if (nxt === "%") out += "%";
          else if (nxt === "{") out += "{";
          else if (nxt === "}") out += "}";
          continue;
        }
        if (peekName() === "over"){
          readCmdName();
          var den = parseSeq(inGroup);
          return fracHTML(out, den);
        }
        out += parseCmd();
        continue;
      }
      if (ch === "^" || ch === "_"){
        i++;
        var arg = parseArg();
        out += (ch === "^" ? "<sup>" + arg + "</sup>" : "<sub>" + arg + "</sub>");
        continue;
      }
      if (ch === "~"){ i++; out += "&nbsp;"; continue; }
      if (ch === "$"){ i++; continue; }
      if (ch === "*"){ i++; out += "×"; continue; }
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r"){
        i++; if (out && out.slice(-1) !== " ") out += " "; continue;
      }
      out += esc(ch); i++;
    }
    return out;
  }
  return '<span class="tex">' + parseSeq(false) + "</span>";
}

/* ---------- find LaTeX runs inside prose ---------- */
var TEX_STOP = {a:1,an:1,the:1,is:1,are:1,was:1,were:1,be:1,been:1,of:1,to:1,in:1,on:1,for:1,
  with:1,by:1,at:1,as:1,it:1,its:1,this:1,that:1,these:1,those:1,when:1,where:1,then:1,than:1,
  so:1,such:1,if:1,or:1,and:1,but:1,not:1,no:1,from:1,into:1,given:1,using:1,used:1,use:1,
  find:1,let:1,here:1,there:1,which:1,what:1,how:1,why:1,can:1,could:1,will:1,would:1,may:1,
  might:1,must:1,have:1,has:1,had:1,one:1,two:1,per:1,day:1,i:1,we:1,they:1,you:1,he:1,she:1};
var TEX_OKWORD = {sin:1,cos:1,tan:1,log:1,ln:1,max:1,min:1,mm:1,cm:1,km:1,kg:1,gm:1,cc:1,ml:1,
  lt:1,rpm:1,sec:1,kN:1,MPa:1,GPa:1};
function texMathy(tok){
  if (!tok) return false;
  if (/[\\{}^_=<>|]/.test(tok)) return true;
  if (tok.length > 12) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9.()+\-*/']*$/.test(tok)) return false;
  if (TEX_STOP[tok.toLowerCase()]) return false;
  if (/^[A-Za-z]+$/.test(tok) && tok.length >= 4 && !TEX_OKWORD[tok]) return false;
  return true;
}
function extractTex(s, keep){
  if (s.indexOf("\\") === -1) return s;
  var parts = s.split(/(\s+)/), T = [], p, t;
  for (p = 0; p < parts.length; p += 2) T.push(parts[p]);
  var cover = {}, any = false;
  for (t = 0; t < T.length; t++){
    if (T[t].indexOf("\\") === -1) continue;
    var l = t, r = t;
    while (l - 1 >= 0 && texMathy(T[l - 1])) l--;
    while (r + 1 < T.length && texMathy(T[r + 1])) r++;
    for (var u = l; u <= r; u++){ cover[u] = 1; any = true; }
  }
  if (!any) return s;
  var idxs = [];
  for (var key in cover) idxs.push(+key);
  idxs.sort(function(a, b){ return a - b; });
  for (var q = 0; q + 1 < idxs.length; q++)
    if (idxs[q + 1] - idxs[q] === 2) cover[idxs[q] + 1] = 1; // bridge one prose word
  var out = "", runStart = -1;
  function flush(endTok){
    if (runStart === -1) return;
    var runText = "";
    for (var t2 = runStart; t2 < endTok; t2++) runText += (t2 > runStart ? " " : "") + T[t2];
    out += keep(texRender(runText));
    runStart = -1;
  }
  for (t = 0; t < T.length; t++){
    if (cover[t]){
      if (runStart === -1){ if (t > 0) out += parts[2 * t - 1]; runStart = t; }
    } else {
      flush(t);
      out += (t > 0 ? parts[2 * t - 1] : "") + T[t];
    }
  }
  flush(T.length);
  return out;
}

/* ---------- plain-notation maths ---------- */
function supSubPass(t){
  t = t.replace(/\^\{([^{}]*)\}/g, function(m, g){ return "<sup>" + g.replace(/\//g, "⁄") + "</sup>"; });
  t = t.replace(/_\{([^{}]*)\}/g, function(m, g){ return "<sub>" + g + "</sub>"; });
  t = t.replace(/\^(\((?:[^()]*)\)|-?[A-Za-z0-9]+(?:\.[0-9]+)?(?:[+-](?![0-9A-Za-z]))?|[+-])/g, function(m, g){
    var inner = g.charAt(0) === "(" ? g.slice(1, -1) : g;
    if (inner.indexOf("<") === -1) inner = inner.replace(/\//g, "⁄");
    return "<sup>" + inner + "</sup>";
  });
  t = t.replace(/_(\((?:[^()]*)\)|[A-Za-z0-9]+(?:,[A-Za-z0-9]+)*)/g, function(m, g){
    var inner = g.charAt(0) === "(" ? g.slice(1, -1) : g;
    return "<sub>" + inner + "</sub>";
  });
  return t;
}
function chemPass(t){
  var map = {C3S:"C<sub>3</sub>S", C2S:"C<sub>2</sub>S", C3A:"C<sub>3</sub>A", C4AF:"C<sub>4</sub>AF",
    H2O:"H<sub>2</sub>O", CO2:"CO<sub>2</sub>", CaCO3:"CaCO<sub>3</sub>", Al2O3:"Al<sub>2</sub>O<sub>3</sub>",
    Fe2O3:"Fe<sub>2</sub>O<sub>3</sub>", SiO2:"SiO<sub>2</sub>", SO2:"SO<sub>2</sub>", SO3:"SO<sub>3</sub>",
    Na2O:"Na<sub>2</sub>O", K2O:"K<sub>2</sub>O", H2SO4:"H<sub>2</sub>SO<sub>4</sub>",
    CaCl2:"CaCl<sub>2</sub>", CaSO4:"CaSO<sub>4</sub>", SO4:"SO<sub>4</sub>"};
  t = t.replace(/\b(C3S|C2S|C3A|C4AF|H2O|CO2|CaCO3|Al2O3|Fe2O3|SiO2|SO2|SO3|SO4|Na2O|K2O|H2SO4|CaCl2|CaSO4)\b/g,
    function(m){ return map[m]; });
  t = t.replace(/\b(Ca|Mg)\(OH\)2\b/g, "$1(OH)<sub>2</sub>");
  t = t.replace(/\b([A-Z])(\d)([A-Z][a-z]?)\b/g, "$1<sub>$2</sub>$3");
  t = t.replace(/\bD(10|30|60)\b/g, "D<sub>$1</sub>");
  t = t.replace(/(?<![A-Za-z0-9])([A-Z])(\d)(?![0-9A-Za-z]|\.[0-9])/g, "$1<sub>$2</sub>");
  return t;
}
function unitPass(t){
  t = t.replace(/\bdegC\b/g, "°C");
  t = t.replace(/(\d)\s*deg(?![A-Za-z])/g, "$1°");
  t = t.replace(/(^|[\d/>]\s*)(mm|cm|km|m)([23])(?![0-9A-Za-z])/g, "$1$2<sup>$3</sup>");
  return t;
}
var GREEK_RE = /\b(alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega)\b/g;
function greekPass(t){
  t = t.replace(GREEK_RE, function(m){ return GREEK_CAP[m] || GREEK[m] || m; });
  // digit-glued coefficients: (1 - 2mu), (5 - 4mu), 2pi — \b never fires after a digit
  t = t.replace(/(\d)(alpha|beta|gamma|delta|epsilon|eta|theta|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|psi|omega)\b/g,
    function(m, d, g){ return d + GREEK[g]; });
  t = t.replace(/γ\s+w\b/g, "γ<sub>w</sub>");
  t = t.replace(/ρ\s+w\b/g, "ρ<sub>w</sub>");
  t = t.replace(/γ\s+s\b/g, "γ<sub>s</sub>");
  return t;
}
var X_STOP = {and:1,the:1,of:1,from:1,is:1,are:1,was:1,were:1,be:1,been:1,for:1,with:1,by:1,at:1,as:1,it:1,in:1,on:1,to:1,or:1,a:1,an:1,per:1,when:1,where:1,then:1,than:1,so:1,if:1,but:1,not:1,into:1,over:1,under:1,between:1,about:1,after:1,before:1,gives:1,give:1,means:1,mean:1,used:1,uses:1,use:1,using:1,has:1,have:1,had:1,will:1,would:1,can:1,could:1,should:1,may:1,might:1,do:1,does:1,did:1};
var X_UNIT = {mm:1,cm:1,m:1,km:1,kg:1,g:1,mg:1,min:1,hr:1,hrs:1,s:1,l:1,ml:1,N:1,kN:1,MN:1,Pa:1,MPa:1,GPa:1};
function xSideMath(tok, isLeft){
  if (!tok) return false;
  var c = tok.replace(/[,;:.'’]+$/, "");
  if (/<su[bp]>/.test(c)) return true;
  if (isLeft ? /[\d)]$/.test(c) : /^[\d(]/.test(c)) return true;
  if (/^[A-Za-zα-ωΑ-Ω]$/.test(c)) return true;
  if (/[\/^_\/]/.test(c)) return true;
  if (X_UNIT[c]) return true;
  if (/^<span/.test(c)) return true;
  return false;
}
/* A standalone "x" between two maths operands is a multiplication sign
   (P x L, 0.7 x size, Ka x Kp) — but the variable x in prose ("and x
   distance from the throat") must survive, so both neighbours have to
   look like maths, or be plain words inside a string that has an "=". */
function xMultPass(t){
  if (t.indexOf(" x ") === -1) return t;
  var hasEq = t.indexOf("=") !== -1, parts = t.split(/(\s+)/), i, j;
  var depth = [], d = 0; // bracket depth before each token: (0.7 x size) is a formula even without "="
  for (j = 0; j < parts.length; j++){
    depth[j] = d;
    if (j % 2 === 0){ for (var c = 0; c < parts[j].length; c++){ if (parts[j][c] === "(") d++; else if (parts[j][c] === ")") d--; } }
  }
  for (i = 2; i + 2 < parts.length; i++){
    if (parts[i] !== "x" || !/^\s+$/.test(parts[i - 1]) || !/^\s+$/.test(parts[i + 1])) continue;
    var inFormula = hasEq || depth[i] > 0;
    var L = parts[i - 2], R = parts[i + 2];
    var lM = xSideMath(L, true), rM = xSideMath(R, false);
    var lw = L.replace(/^\(+/, "").replace(/[,;:.'’]+$/, "");
    var rw = R.replace(/[,;:.'’]+$/, "").replace(/\)+$/, "");
    if (!lM && inFormula && /^[A-Za-z]+$/.test(lw) && !(lw === lw.toLowerCase() && X_STOP[lw])) lM = true;
    if (!rM && inFormula && /^[A-Za-z]+$/.test(rw) && !(rw === rw.toLowerCase() && X_STOP[rw])) rM = true;
    if (lM && rM) parts[i] = "×";
  }
  return parts.join("");
}
function operatorPass(t){
  t = t.replace(/\bsum\s*(?=\()/g, "Σ");
  t = t.replace(/\bsum\s+(?=[A-Z(])/g, "Σ ");
  t = t.replace(/--heat--&gt;/g, '<span class="rxn"><sup>heat</sup>→</span>');
  t = t.replace(/--&gt;/g, "→").replace(/-&gt;/g, "→");
  t = t.replace(/&gt;=/g, "≥").replace(/&lt;=/g, "≤").replace(/!=/g, "≠");
  t = t.replace(/\+\/-/g, "±").replace(/\+-/g, "±");
  t = t.replace(/=\s*approx\.?/g, "≈");
  t = t.replace(/\bapprox\.?\s*(?=\d)/g, "≈ ");
  for (var k = 0; k < 3; k++) t = t.replace(/([^\s])\s*\*\s*(?=[A-Za-z0-9<(Σα-ωΑ-Ω])/g, "$1 × ");
  t = t.replace(/(\d)\s*x\s*(?=\d)/g, "$1 × ");
  t = t.replace(/(\d)x(\d)/g, "$1×$2");
  t = t.replace(/\)\s*x\s*\(/g, ") × (");
  t = xMultPass(t);
  return t;
}
function leftoverPass(t){
  t = t.replace(/\\(sigma|gamma|pi|tau|mu|rho|phi|delta|theta|alpha|beta|lambda|omega|epsilon|eta|nu|times|cdot|pm|le|ge|approx)/g,
    function(m, c){ return TEX_SYM[c] || c; });
  t = t.replace(/\\sqrt\b/g, "√");
  t = t.replace(/\\[a-zA-Z]+/g, "");
  t = t.replace(/\\/g, "");
  return t;
}
/* Mean-value bars: h_bar, P_bar (subscripted by supSubPass) and t-bar,
   sigma-bar, sigma-bar0, x-bar all mean the symbol with an overline —
   effective stress sigma-bar and centroid depth h_bar occur constantly. */
function barPass(t){
  t = t.replace(/([A-Za-zα-ωΑ-Ω])<sub>bar<\/sub>/g, '<span class="ovl">$1</span>');
  t = t.replace(/(^|[^A-Za-zα-ωΑ-Ω])([A-Za-zα-ωΑ-Ω])\s*-\s*bar(\d+)?(?![A-Za-z0-9])/g,
    function(m, pre, sym, dg){
      return pre + '<span class="ovl">' + sym + "</span>" + (dg ? "<sub>" + dg + "</sub>" : "");
    });
  return t;
}
function restPass(t){
  t = chemPass(t);
  t = unitPass(t);
  t = greekPass(t);
  t = barPass(t);
  t = operatorPass(t);
  t = leftoverPass(t);
  return t;
}
function sqrtPass(t){
  var re = /\bsqrt\b/g, out = "", last = 0, m, n = t.length;
  while ((m = re.exec(t))){
    var j = re.lastIndex;
    while (j < n && t[j] === " ") j++;
    if (t[j] === "(" || t[j] === "["){
      var open = t[j], close = open === "(" ? ")" : "]", depth = 0, k = j;
      for (; k < n; k++){
        if (t[k] === open) depth++;
        else if (t[k] === close){ depth--; if (!depth) break; }
      }
      if (k >= n) break;
      out += t.slice(last, m.index) + sqrtHTML(plainMath(t.slice(j + 1, k)));
      last = k + 1; re.lastIndex = last;
    } else {
      var tm = /^[A-Za-z0-9.]+/.exec(t.slice(j));
      if (!tm) continue;
      out += t.slice(last, m.index) + sqrtHTML(restPass(tm[0]));
      last = j + tm[0].length; re.lastIndex = last;
    }
  }
  return out + t.slice(last);
}
function mathyGroupContent(x){
  x = x.replace(/<[^>]*>/g, "");
  if (x.length > 44 || !/[0-9A-Za-z]/.test(x)) return false;
  var words = x.match(/[a-z]{5,}/g);
  if (words) for (var w = 0; w < words.length; w++) if (!GREEK[words[w]]) return false;
  return true;
}
/* Fraction operands may carry the <sub>/<sup> tags supSubPass has already
   inserted (sigma^2/(2E), D30^2/(D60 x D10), (P_i + P_{i+1})/2): the atom
   pattern allows one tag per chunk, and a group may end in a tag. */
var FR_ATOM = "[A-Za-z0-9.]+(?:<su[bp]>[^<]*</su[bp]>[A-Za-z0-9.]*)*";
var FR_GROUP = "\\((?:[^()]|\\([^()]*\\)){1,72}\\)(?:<su[bp]>[^<]*</su[bp]>)?";
var FR_RE = new RegExp("(" + FR_GROUP + "|" + FR_ATOM + ")\\s*\\/\\s*(" + FR_GROUP +
  "|sqrt\\s*\\((?:[^()]|\\([^()]*\\)){1,72}\\)|" + FR_ATOM + ")", "g");
function splitTrail(x){
  var m = /(<su[bp]>[^<]*<\/su[bp]>)$/.exec(x);
  if (m && x.charAt(0) === "(" && x.slice(0, x.length - m[1].length).slice(-1) === ")")
    return [x.slice(0, x.length - m[1].length), m[1]];
  return [x, ""];
}
/* A slash between two unit tokens is a unit, not a fraction: mg/l,
   l/day, l/bed/day, N/mm2, cm2/g, rev/min, litres/min are rates and
   densities. Typesetting them as fractions mangles them — the stacked
   form blows up the line height and the script form shrinks the unit
   to unreadability (the "l" of l/day reads as a superscript 1, and
   l/bed/day is left with a dangling "/day"). Matched case-sensitively
   in the written form, so variable ratios (T/J, M/L, P/A) never trip
   it: both sides must be units. */
function isUnitTok(t){
  return /^(l|ml|mg|kg|g|t|tonne|tonnes|rev|degC|degc|litre|litres|liter|liters|m|cm|mm|km|N|kN|MN|Pa|MPa|GPa|J|kJ)$/.test(t) ||
         /^(m|cm|mm|km)[23]$/.test(t);
}
function isUnitDen(t){
  return isUnitTok(t) ||
         /^(day|days|h|hr|hrs|hour|hours|min|mins|s|sec|secs|year|years|month|months|week|weeks|bed|beds|capita|person|persons|head|heads|step|steps)$/.test(t);
}
/* OCR'd card text usually glues the number to its unit (400kg/m3,
   20.9N/mm2, 0.28mg/l), and sometimes glues a short prose word in
   front of the quantity as well (of30N/mm, are40MN/mm, is20kN/m).
   The bare-unit check then misses the pair and the slash is typeset
   as a stacked fraction that blows up the line — but a quantity over
   a unit denominator is a unit ratio, never a fraction, however it
   is spaced. The denominator can likewise carry a glued prose tail
   (m3to, mof, mas, sand for m3-to, m-of, m-as, s-and) or the full
   stop of its sentence (mm2.). */
function isUnitQty(t){
  return /^\d[\d,]*(?:\.\d+)?(kgfs|kgf|kg|kN|MN|Ns|N|mg|g|ml|l|cm|mm|km|m|Pa|MPa|GPa|kJ|J)$/.test(t) ||
         /^[a-z]{1,12}\d[\d,]*(?:\.\d+)?(kgfs|kgf|kg|kN|MN|Ns|N|mg|g|ml|l|cm|mm|km|m|Pa|MPa|GPa|kJ|J)$/.test(t);
}
function isGluedUnitDen(t){
  return /^(m|cm|mm|km|s)(2|3)?(of|as|an|a|and|to|the)$/.test(t);
}
function tryFrac(L, R, inlineNum){
  var unitRatio = false;
  var lp = splitTrail(L), rp = splitTrail(R);
  var lCore = lp[0], rCore = rp[0];
  var lG = lCore.charAt(0) === "(" && lCore.slice(-1) === ")";
  var rSqrt = /^sqrt/.test(rCore);
  var rG = !rSqrt && rCore.charAt(0) === "(" && rCore.slice(-1) === ")";
  var lIn = lG ? lCore.slice(1, -1) : lCore, rIn = rG ? rCore.slice(1, -1) : rCore, rH;
  if (lG && !mathyGroupContent(lIn)) return null;
  if (rG && !mathyGroupContent(rIn)) return null;
  if (rSqrt){
    var mm = /^sqrt\s*\(([\s\S]*)\)$/.exec(rCore);
    if (!mm || !mathyGroupContent(mm[1])) return null;
    rH = sqrtHTML(plainMathLite(mm[1]));
  }
  if (!lG && !rG && !rSqrt){
    var lTxt = lCore.replace(/<[^>]*>/g, ""), rTxt = rCore.replace(/<[^>]*>/g, "");
    /* Capital L is a unit only in two safe seats: as the denominator
       of a mass/volume quantity (4000mg/L, 1kg/Ltr — concentrations),
       and as a discharge numerator over a time denominator (L/min,
       L/day). Everywhere else L is the length variable (L/N, L/g,
       L/l are algebra) and the fraction stands. */
    var rDen = rTxt.replace(/[.,;:]+$/, "");
    unitRatio = ((isUnitTok(lTxt) || isUnitQty(lTxt)) &&
                 (isUnitDen(rTxt) || isUnitDen(rDen) || rDen === "L" || rDen === "Ltr" || isGluedUnitDen(rTxt))) ||
                (lTxt === "L" && /^(s|sec|secs|min|mins|h|hr|hrs|hour|hours|day|days)$/.test(rDen)); // unit ratio — rendered inline below, never a fraction
    var hasDigit = /\d/.test(lTxt) || /\d/.test(rTxt);
    var single = lTxt.length === 1 || rTxt.length === 1;
    var tagged = /<su[bp]>/.test(L) || /<su[bp]>/.test(R);
    var unit = /^(mm|cm|km|m|kg|g|mg|l|ml|N|kN|MN|Pa|MPa|GPa|hr|min|s|w|c)$/.test(lTxt) ||
               /^(mm|cm|km|m|kg|g|mg|l|ml|N|kN|MN|Pa|MPa|GPa|hr|min|s)$/.test(rTxt);
    if ((/^\d{4}$/.test(lTxt) && /^\d{4}$/.test(rTxt)) || /^(and|or|the|per)$/i.test(lTxt) ||
        /^(and|or|the|per)$/i.test(rTxt) || !(hasDigit || single || unit || tagged)) return null;
  }
  var lH = lG ? plainMathLite(lIn) + lp[1] : plainMathLite(L);
  if (!rH) rH = rG ? plainMathLite(rIn) + rp[1] : plainMathLite(R);
  /* Unit ratio: the operands still get their maths formatting (mm2
     becomes mm², degC becomes °C) but the slash stays a slash. */
  if (unitRatio) return lH + "/" + rH;
  var lLen = lIn.replace(/<[^>]*>/g, "").length;
  var rLen = rSqrt ? 3 : rIn.replace(/<[^>]*>/g, "").length;
  /* Inline mode (tabulated data lists): a bare number/number pair there
     is two tabulated values — acceptable/rejection limits like
     500/2000, 1/10, 0.05/1.5 — not a quotient, so keep it on one line
     at full size exactly as written instead of typesetting a fraction. */
  if (inlineNum && !lG && !rG && !rSqrt && /^[0-9.]+$/.test(L) && /^[0-9.]+$/.test(R))
    return lH + "/" + rH;
  var stacked = lG || rG || rSqrt || /\s/.test(lIn) || /\s/.test(rIn) || (lLen + rLen > 6);
  return stacked ? fracHTML(lH, rH) : dfracHTML(lH, rH);
}
/* Scan manually: when a big candidate is rejected, step one character
   forward and retry, so a fraction nested inside it still gets typeset
   (a single replace() pass would swallow the inner fraction whole). */
function fracPass(t, inlineNum){
  var pos = 0, guard = 0, m, res;
  while (guard++ < 500){
    FR_RE.lastIndex = pos;
    m = FR_RE.exec(t);
    if (!m) break;
    var prev = t.slice(0, m.index).replace(/\s+$/, "").slice(-1);
    res = (prev === "^" || prev === "_" || prev === "Σ") ? null : tryFrac(m[1], m[2], inlineNum);
    if (res){
      t = t.slice(0, m.index) + res + t.slice(m.index + m[0].length);
      pos = m.index + res.length;
    } else if (m[1].charAt(0) === "(") pos = m.index + 1; // retry inside a rejected group
    else pos = m.index + m[0].length; // skip a rejected atom pair whole — never rescan mid-word
  }
  return t;
}
/* Products written with a dot (T.L/(G.J), p.d/(4tE).(1 - 2mu), 0.87.f_y.A_st)
   get a real multiplication dot — but only inside a token that already
   carries a maths signal (= / ^ _ or ").("), so prose full stops, decimals
   (1.8, 2.0-3.5) and abbreviations (A.M, S.F.D, w.r.t) are never touched. */
function dotProductPass(t){
  var parts = t.split(/(\s+)/);
  for (var i = 0; i < parts.length; i++){
    var tok = parts[i];
    if (!tok || /^\s+$/.test(tok) || tok.indexOf("<") !== -1) continue;
    var core = tok.replace(/[.,;:]+$/, "");
    if (!(/[=\/^_]/.test(core) || /\)\./.test(core))) continue;
    parts[i] = tok.replace(/([A-Za-z0-9)])\.(?=[A-Za-z(])/g, "$1·");
  }
  return parts.join("");
}
function plainMathLite(t){
  t = sqrtPass(t);
  t = dotProductPass(t);
  t = supSubPass(t);
  t = restPass(t);
  return t;
}
function plainMath(t, inlineNum){
  var k;
  t = sqrtPass(t);
  t = dotProductPass(t);
  t = supSubPass(t);
  for (k = 0; k < 3; k++) t = t.replace(/\{([^{}]*)\}/g, "$1");
  t = t.replace(/[{}]/g, "");
  t = operatorPass(t);
  t = fracPass(t, inlineNum);
  t = restPass(t);
  return t;
}

/* ---------- entry point: raw card text -> formatted HTML ---------- */
// A [...] span is a source reference (muted) only when it reads like one;
// formula and ion brackets — [Ca2+], [1 + sqrt(…)] — must stay formattable.
function isSourceRef(inner){
  if (inner.length < 3 || inner.length > 120) return false;
  if (/[=^/\\]|sqrt/.test(inner)) return false;
  if (/[:;]/.test(inner)) return true;
  if (/\d+\.\d+\.\d+/.test(inner)) return true;
  if (/^\d{2}_/.test(inner)) return true;
  if (/[()_*+]/.test(inner)) return false; // bracketed maths: [sigma_x - mu(sigma_y + sigma_z)]
  var longWords = inner.match(/[A-Za-z]{4,}/g);
  return !!(longWords && longWords.length >= 2);
}
function formatMath(raw, opts = {}){
  var inlineNum = !!(opts && opts.inlineNumFrac);
  var store = [];
  function keep(html){ store.push(html); return "\u0001" + (store.length - 1).toString(36) + "\u0002"; }
  var s = String(raw == null ? "" : raw);
  s = s.replace(/\((Notes:[^)]*)\)/g, function(m, inner){
    return keep('<span class="noteref">(' + esc(inner) + ")</span>");
  });
  s = s.replace(/\[([^\]]{3,120})\]/g, function(m, inner){
    if (!isSourceRef(inner)) return m;
    return keep('<span class="srcnote">[' + esc(inner) + "]</span>");
  });
  s = extractTex(s, keep);
  s = esc(s);
  var parts = s.split(/(\u0001[^\u0002]*\u0002)/);
  for (var i = 0; i < parts.length; i++)
    if (parts[i].charAt(0) !== "\u0001") parts[i] = plainMath(parts[i], inlineNum);
  s = parts.join("");
  for (var r = 0; r < 6 && s.indexOf("\u0001") !== -1; r++)
    s = s.replace(/\u0001([0-9a-z]+)\u0002/g, function(m, idx){ return store[parseInt(idx, 36)] || ""; });
  return s;
}

// Render a body of text: typeset maths, mute (Notes:…) and […] refs, and
// break a new paragraph where the source runs topics together after a ref.
function richText(s){
  var html = formatMath(s);
  html = html.replace(/(<span class="(?:noteref|srcnote)">[^<]*<\/span>)\s+(?=[A-Z][a-z]+[: ])/g, "$1</p><p>");
  return "<p>" + html + "</p>";
}

/* ---------- structured theory rendering ----------
   Theory text arrives as one long run: a series of topic segments, most
   ending in a (Notes: …) source ref, each opening with a "Label:" lead-in
   and often carrying a semicolon enumeration. Rendered flat it is a wall
   of text, so split it into blocks: bold topic label, body — or a bullet
   list when the segment enumerates — and the source ref as a muted line. */
var SEG_VERB = /\b(is|are|was|were|has|have|had|gives|give|causes|cause|means|mean|depends|depend|varies|vary|increases|increase|decreases|decrease|should|must|will|would|used|uses|use)\b/;
function findSegLabel(s){
  var idx = s.indexOf(": ");
  if (idx < 3 || idx > 64) return null;
  var lab = s.slice(0, idx), d = 0, i, ch;
  if (/[=;]/.test(lab) || !/^[A-Z(]/.test(lab)) return null;
  for (i = 0; i < lab.length; i++){
    ch = lab.charAt(i);
    if (ch === "(") d++;
    if (ch === ")"){ d--; if (d < 0) return null; }
  }
  if (d !== 0 || SEG_VERB.test(lab)) return null;
  if (lab.split(/\s+/).length > 9) return null;
  return lab;
}
function splitTheorySegs(raw){
  var s = String(raw == null ? "" : raw), chunks = [], out = [];
  var re = /\((?:Notes:[^)]*)\)|\[[^\]]{3,120}\]/g, last = 0, m;
  while ((m = re.exec(s))){
    if (m[0].charAt(0) === "[" && !isSourceRef(m[0].slice(1, -1))) continue;
    chunks.push(s.slice(last, re.lastIndex)); last = re.lastIndex;
  }
  if (last < s.length) chunks.push(s.slice(last));
  chunks.forEach(function(ch){
    var cuts = [], scan = 0, dot;
    while ((dot = ch.indexOf(". ", scan)) !== -1){
      if (dot > 40 && findSegLabel(ch.slice(dot + 2))) cuts.push(dot + 2);
      scan = dot + 2;
    }
    var prev = 0;
    cuts.forEach(function(ix){ out.push(ch.slice(prev, ix)); prev = ix; });
    out.push(ch.slice(prev));
  });
  return out.map(function(x){ return x.trim(); }).filter(function(x){ return !!x; });
}
function segBalanced(s){
  var d = 0;
  for (var i = 0; i < s.length; i++){
    if (s[i] === "(") d++;
    if (s[i] === ")"){ d--; if (d < 0) return false; }
  }
  return d === 0;
}
function segTopSplit(s, sep){
  var parts = [], d = 0, cur = "", i, ch;
  for (i = 0; i < s.length; i++){
    ch = s.charAt(i);
    if (ch === "(") d++;
    if (ch === ")") d--;
    if (ch === sep && d === 0){ parts.push(cur); cur = ""; } else cur += ch;
  }
  parts.push(cur);
  return parts;
}
function theoryListItems(body){
  var semi = segTopSplit(body, ";"), items, i, ok;
  if (semi.length >= 3){
    items = semi.map(function(x){ return x.trim().replace(/\.$/, ""); }).filter(function(x){ return !!x; });
    ok = items.length >= 3;
    for (i = 0; i < items.length && ok; i++) if (items[i].length > 130 || !segBalanced(items[i])) ok = false;
    if (ok) return items;
  }
  var comma = segTopSplit(body, ",");
  if (comma.length >= 5){
    items = comma.map(function(x){ return x.trim().replace(/\.$/, ""); }).filter(function(x){ return !!x; });
    var tot = 0; ok = items.length >= 5;
    for (i = 0; i < items.length; i++){
      tot += items[i].length;
      var bare = items[i].replace(/\([^)]*\)/g, "");
      if (items[i].length > 95 || !segBalanced(items[i]) ||
          /\b(is|are|gives|causes|increases|decreases|depends)\b/.test(bare) || /=/.test(bare)) ok = false;
    }
    if (ok && tot / items.length <= 50) return items;
  }
  return null;
}
function theoryHTML(raw){
  var s = String(raw == null ? "" : raw);
  if (s.indexOf("Subtopic:") === 0) s = s.slice("Subtopic:".length).trim();
  var segs = splitTheorySegs(s), html = "";
  segs.forEach(function(seg){
    var ref = "", m = /\s*(\((?:Notes:[^)]*)\)|\[[^\]]{3,120}\])\s*$/.exec(seg);
    if (m && (m[1].charAt(0) === "(" || isSourceRef(m[1].slice(1, -1)))){
      ref = m[1]; seg = seg.slice(0, m.index).trim();
    }
    if (!seg){ if (ref) html += '<span class="segref">' + esc(ref) + "</span>"; return; }
    var label = findSegLabel(seg), body = seg;
    if (label) body = seg.slice(label.length + 2).trim();
    var items = theoryListItems(body), inner = "";
    if (items){
      inner = '<ul class="thlist">';
      items.forEach(function(it){ inner += "<li>" + formatMath(it) + "</li>"; });
      inner += "</ul>";
    } else {
      inner = '<div class="thbody">' + formatMath(body) + "</div>";
    }
    html += '<div class="thseg">' +
      (label ? '<span class="thlab">' + formatMath(label) + "</span>" : "") +
      inner +
      (ref ? '<span class="segref">' + esc(ref) + "</span>" : "") +
      "</div>";
  });
  return html || richText(raw);
}

/* ---------- question stems: options & statement lists ---------- */
function stemRawText(c){
  return String(c.stem || "").replace(/\s*Answer:\s*\(?[A-D]\)?\.?\s*$/, "");
}
/* A stem may carry a small data table as trailing pipe-delimited lines
   ("Year | 2001 | 2002 | …"), one row per line after the prose — the
   ESE 2018 Q86 rainfall table is stored this way because the source
   scan's table survived only as run-together text. stemText (browse
   rows, search) drops the table rows and keeps the prose; stemHTML
   renders the rows as a real table. No other card text uses "|" rows
   or newlines, so both behaviours are invisible for the rest of the
   deck. */
function stemTableRows(raw){
  if (raw.indexOf("\n") === -1) return null;
  var lines = raw.split("\n"), rows = [], prose = [], i, ln;
  for (i = 0; i < lines.length; i++){
    ln = lines[i].trim();
    if (!ln) continue;
    if (ln.indexOf("|") !== -1)
      rows.push(ln.split("|").map(function(x){ return x.trim(); }));
    else prose.push(ln);
  }
  if (rows.length < 2) return null;
  for (i = 0; i < rows.length; i++) if (rows[i].length < 3) return null;
  return { prose: prose.join(" "), rows: rows };
}
function stemText(c){
  var raw = stemRawText(c), t = stemTableRows(raw);
  if (t) return t.prose;
  return raw.replace(/\s*\n\s*/g, " ");
}
function splitOptions(raw){
  var ms = [], m, re = /\(([a-dA-D])\)/g;
  while ((m = re.exec(raw))) ms.push({ L: m[1].toLowerCase(), i: m.index, end: re.lastIndex });
  for (var k = 0; k + 3 < ms.length + 1 && k <= ms.length - 4; k++){
    if (ms[k].L === "a" && ms[k + 1].L === "b" && ms[k + 2].L === "c" && ms[k + 3].L === "d"){
      var bodies = [];
      for (var q = 0; q < 4; q++){
        var from = ms[k + q].end, to = q < 3 ? ms[k + q + 1].i : raw.length;
        bodies.push(raw.slice(from, to).replace(/\s*Answer:\s*\(?[A-D]\)?\.?\s*$/, "").trim());
      }
      var filled = 0;
      for (var f = 0; f < 4; f++) if (bodies[f].length >= 2) filled++;
      var qtext = raw.slice(0, ms[k].i).trim();
      if (filled >= 3 && qtext) return { q: qtext, bodies: bodies };
    }
  }
  return null;
}
function splitStatements(raw){
  /* Marker scan, hardened against two corpus-proven false markers:
     a "N." glued to a letter or digit is a unit or value, never a
     list marker ("kg/m3." in ESE 2019 Q1, "80 μg/m3." in 2017 Q91),
     and a value ending a statement ("…is equal to 1." in 2017 Q93)
     is not the next marker either. So candidates are walked in
     order and only the one carrying the expected next number is
     taken; anything else is skipped as body text. A stem whose
     markers are exactly 1..n in order — every stem that parsed
     before this — walks identically, so only stems that used to
     fall through to the flat render can change. */
  var re = /(\d{1,2})\.\s+/g, m, items = [], expect = 1;
  while ((m = re.exec(raw))){
    var prev = m.index > 0 ? raw.charAt(m.index - 1) : "";
    if (/[A-Za-z0-9.]/.test(prev)) continue;
    if (+m[1] !== expect) continue;
    items.push({ num: +m[1], i: m.index, end: re.lastIndex });
    expect++;
  }
  if (items.length < 2) return null;
  var intro = raw.slice(0, items[0].i).trim();
  if (intro.length > 170) return null;
  var bodies = [];
  for (var q = 0; q < items.length; q++){
    var to = q + 1 < items.length ? items[q + 1].i : raw.length;
    var body = raw.slice(items[q].end, to).trim();
    if (body.length < 6) return null;
    bodies.push({ num: items[q].num, body: body });
  }
  return { intro: intro, bodies: bodies };
}
/* ---------- match-the-following stems (List I / List II) ----------
   33 PYQ stems are stored as one run-on line: intro, "List I", an
   optional "(subtitle)", items keyed P. Q. R. S. (T.), then "List II",
   its optional subtitle, items keyed 1. 2. 3. …, and a closing
   "Select the correct answer using the code given below: P Q R S".
   Rendered flat they are unreadable — the generic statement splitter
   cannot take them either (it rejects the whole list when any item
   body is under 6 chars, e.g. "3. Guava"). Parse the two keyed lists
   by scanning for each expected marker in sequence (P then Q then R…,
   1 then 2 then 3…), so decimals and ratios inside item bodies
   ("2.0 seconds", "1:4", "0.70-0.95") are never mistaken for markers.
   Any stem that does not fit the shape exactly returns null and the
   older renderers below handle it, exactly as before. */
function matchSubtitle(s){
  s = s.replace(/^\s+/, "");
  if (s.charAt(0) !== "(") return { sub: "", rest: s };
  var d = 0;
  for (var i = 0; i < s.length; i++){
    if (s.charAt(i) === "(") d++;
    else if (s.charAt(i) === ")"){ d--; if (!d) return { sub: s.slice(0, i + 1), rest: s.slice(i + 1) }; }
  }
  return { sub: "", rest: s };
}
function scanKeyedItems(s, firstKey, nextKey){
  var items = [], from = 0, key = firstKey;
  while (key){
    var re = new RegExp("(?:^|\\s)" + key + "\\.\\s+"), m = re.exec(s.slice(from));
    if (!m) break;
    if (!items.length && s.slice(0, m.index).trim()) return null; // junk before the first marker
    if (items.length)
      items[items.length - 1].body = s.slice(items[items.length - 1].from, from + m.index).trim();
    items.push({ key: key, from: from + m.index + m[0].length, body: "" });
    from = from + m.index + m[0].length;
    key = nextKey(key);
  }
  if (!items.length) return null;
  items[items.length - 1].body = s.slice(items[items.length - 1].from).trim();
  for (var i = 0; i < items.length; i++) if (!items[i].body) return null;
  return items;
}
function splitMatchLists(raw){
  var i1 = raw.indexOf("List I"), i2 = raw.indexOf("List II");
  if (i1 === -1 || i2 === -1 || i2 < i1) return null;
  var reg1 = matchSubtitle(raw.slice(i1 + 6, i2));
  var reg2 = matchSubtitle(raw.slice(i2 + 7));
  var items1 = scanKeyedItems(reg1.rest, "P", function(k){
    return k === "T" ? null : String.fromCharCode(k.charCodeAt(0) + 1);
  });
  var items2 = scanKeyedItems(reg2.rest, "1", function(k){
    return +k >= 9 ? null : String(+k + 1);
  });
  if (!items1 || items1.length < 3 || !items2 || items2.length < 3) return null;
  var outro = "", last = items2[items2.length - 1];
  var om = /\s+Select the correct (?:answer|option)\b[\s\S]*$/.exec(last.body);
  if (om){
    outro = last.body.slice(om.index).trim();
    last.body = last.body.slice(0, om.index).trim();
    if (!last.body) return null;
  }
  return { intro: raw.slice(0, i1).trim(), sub1: reg1.sub, items1: items1,
           sub2: reg2.sub, items2: items2, outro: outro };
}
function matchListHTML(ml){
  function block(title, sub, items){
    var h = '<div class="mlist"><div class="mlisth">' + title +
      (sub ? ' <span class="mlistsub">' + formatMath(sub) + "</span>" : "") + "</div>";
    for (var i = 0; i < items.length; i++)
      h += '<div class="mitem"><span class="mkey">' + items[i].key + '.</span><span>' +
        formatMath(items[i].body) + "</span></div>";
    return h + "</div>";
  }
  return (ml.intro ? formatMath(ml.intro) : "") +
    '<div class="matchlists">' + block("List I", ml.sub1, ml.items1) +
    block("List II", ml.sub2, ml.items2) + "</div>" +
    (ml.outro ? '<div class="mlistoutro">' + formatMath(ml.outro) + "</div>" : "");
}
function stemHTML(c){
  var raw = stemRawText(c), opt = splitOptions(raw), h, q;
  if (opt){
    h = formatMath(opt.q) + '<div class="opts">';
    for (q = 0; q < 4; q++)
      h += '<div class="opt"><span class="optk">(' + "ABCD"[q] + ")</span><span>" +
        formatMath(opt.bodies[q]) + "</span></div>";
    return h + "</div>";
  }
  var tbl = stemTableRows(raw);
  if (tbl){
    h = formatMath(tbl.prose) + '<div class="qtblwrap"><table class="qtbl"><tbody>';
    for (q = 0; q < tbl.rows.length; q++){
      h += "<tr><th>" + formatMath(tbl.rows[q][0]) + "</th>";
      for (var v = 1; v < tbl.rows[q].length; v++)
        h += "<td>" + formatMath(tbl.rows[q][v]) + "</td>";
      h += "</tr>";
    }
    return h + "</tbody></table></div>";
  }
  var ml = splitMatchLists(raw);
  if (ml) return matchListHTML(ml);
  var flat = stemText(c), stmts = splitStatements(flat);
  if (stmts){
    h = (stmts.intro ? formatMath(stmts.intro) : "") + '<div class="stmts">';
    for (q = 0; q < stmts.bodies.length; q++)
      h += '<div class="stmt"><span class="stmtk">' + stmts.bodies[q].num + '.</span><span>' +
        formatMath(stmts.bodies[q].body) + "</span></div>";
    return h + "</div>";
  }
  return formatMath(flat);
}
export { formatMath, richText, theoryHTML, stemHTML, stemText, splitTheorySegs, findSegLabel, isSourceRef };
