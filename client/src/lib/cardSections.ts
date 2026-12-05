// "From the notes" figures and the "Key data, formulas & IS codes" section
// of a theory card, as HTML strings (the same markup the previous build
// produced). Used by the study card and inside doubt-assistant answers.

import { FIGURES, ISDATA, figureUrl, type Card } from "./deck";
import { esc, formatMath } from "./mathfmt";

/** The question's own figure (from the printed paper), shown with the
 *  stem before the options — question cards only, and only where the
 *  card carries a verified crop in `qfig`. */
export function questionFigureHTML(c: Card): string {
  if (!c.qfig) return "";
  const url = figureUrl(c.qfig.f);
  if (!url) return "";
  return (
    '<div class="qfig"><figure><img src="' + url + '" alt="' + esc(c.qfig.c) + '" loading="lazy" />' +
    "<figcaption>" + esc(c.qfig.c) + "</figcaption></figure></div>"
  );
}

export function figuresHTML(c: Card): string {
  if (c.kind !== "theory") return "";
  const figs = FIGURES[c.id];
  if (!figs || !figs.length) return "";
  let h = '<div class="figs"><h4>From the notes</h4>';
  for (const fig of figs) {
    const url = figureUrl(fig.f);
    if (!url) continue;
    h +=
      '<figure><img src="' + url + '" alt="' + esc(fig.c) + '" loading="lazy" />' +
      "<figcaption>" + esc(fig.c) + "</figcaption></figure>";
  }
  return h + "</div>";
}

export function keyDataHTML(c: Card): string {
  if (c.kind !== "theory") return "";
  const kd = ISDATA[c.id];
  if (!kd || (!kd.f && !kd.d && !kd.c)) return "";
  let h = '<div class="keydata"><h4>Key data, formulas &amp; IS codes</h4>';
  if (kd.f && kd.f.length) {
    h += '<div class="kdgroup"><h5>Formulas</h5>';
    for (const it of kd.f) {
      h +=
        '<div class="kdformula"><div class="kdfeq">' + formatMath(it[0]) + "</div>" +
        (it[1] ? '<div class="kdsym">' + formatMath(it[1]) + "</div>" : "") +
        (it[2] ? '<span class="segref">Notes: ' + esc(it[2]) + "</span>" : "") +
        "</div>";
    }
    h += "</div>";
  }
  if (kd.d && kd.d.length) {
    h += '<div class="kdgroup"><h5>Important data</h5><ul class="kdlist">';
    for (const it of kd.d) {
      // Tabulated data, not formulas: a number/number pair here is two
      // tabulated values (acceptable/rejection limits), so keep it
      // inline at full size instead of typesetting a fraction.
      h +=
        "<li>" +
        (it[1] ? '<span class="kdwhat">' + formatMath(it[1], { inlineNumFrac: true }) + ":</span> " : "") +
        formatMath(it[0], { inlineNumFrac: true }) +
        (it[2] ? '<span class="segref">Notes: ' + esc(it[2]) + "</span>" : "") +
        "</li>";
    }
    h += "</ul></div>";
  }
  if (kd.c && kd.c.length) {
    h += '<div class="kdgroup"><h5>IS codes</h5>';
    for (const it of kd.c) {
      h +=
        '<div class="kdcode"><span class="kdcodeno">' + esc(it[0]) + "</span>" +
        (it[1] ? '<span class="kdcodetitle">' + esc(it[1]) + "</span>" : "") +
        (it[2] ? '<div class="kdapplies">' + formatMath(it[2], { inlineNumFrac: true }) + "</div>" : "") +
        "</div>";
    }
    h += "</div>";
  }
  return h + "</div>";
}
