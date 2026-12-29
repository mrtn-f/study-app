/*
 * A formula as one line of plain text for places that show no real math (note previews, titles made from the text):
 * \det(A - \lambda I) = 0 → det(A − λI) = 0. Meant to be read, not to be complete: what it doesn't know keeps its name.
 */
const SIGNS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ',
  sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', cong: '≅', propto: '∝', ll: '≪', gg: '≫', times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', ast: '∗', circ: '∘', oplus: '⊕', otimes: '⊗',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', implies: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦', longrightarrow: '→', rightleftharpoons: '⇌', uparrow: '↑', downarrow: '↓',
  sum: '∑', prod: '∏', int: '∫', iint: '∬', oint: '∮', partial: '∂', nabla: '∇', infty: '∞', angle: '∠', perp: '⊥', parallel: '∥', mid: '|', vert: '|', Vert: '‖', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
  ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ell: 'ℓ', hbar: 'ℏ', Re: 'Re', Im: 'Im', aleph: 'ℵ', prime: '′', degree: '°', quad: ' ', qquad: ' ',
};
const BOLD: Record<string, string> = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼', K: '𝕂', F: '𝔽' };
const UP = '0123456789+-=()niT';
const UP_TO = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱᵀ';
const LOW = '0123456789+-=()aeoxhklmnpstijruv';
const LOW_TO = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼᵣᵤᵥ';

const small = (s: string, up: boolean) => {
  const [from, to, mark] = up ? [UP, UP_TO, '^'] : [LOW, LOW_TO, '_'];
  const t = s.replace(/\s|−/g, (c) => (c === '−' ? '-' : ''));
  if (up && /^[∘°]$/.test(t)) return '°';
  if (up && /^[′*∗]+$/.test(t)) return t;
  if (t && [...t].every((c) => from.includes(c))) return [...t].map((c) => to[from.indexOf(c)]).join('');
  return [...t].length > 1 ? `${mark}(${s.trim()})` : mark + t;
};
/** brackets only where the text would read wrong without them */
const group = (s: string) => (/^[^\s+−/=]*$/.test(s) ? s : `(${s})`);

export function texText(tex: string): string {
  let s = tex
    .replace(/\\(?:begin|end)\{[^}]*\}(?:\{[lcr|]*\})?/g, ' ')
    .replace(/\\\\(?:\[[^\]]*\])?/g, '; ')
    .replace(/(?<!\\)&/g, ' ')
    .replace(/\\(?:left|right|[bB]igg?[lrm]?|displaystyle|textstyle|limits|nolimits)(?![a-zA-Z])\.?/g, '')
    .replace(/\\[,;:!> ]|~/g, ' ')
    .replace(/\\([{}])/g, (_, c: string) => (c === '{' ? '\ue010' : '\ue011'))
    .replace(/\\([%$&#_|])/g, '$1')
    .replace(/-/g, '−');
  // signs first, so a \frac or ^ around them sees finished text; a letter after "λ" needs no space
  s = s.replace(/\\([a-zA-Z]+)( ?)/g, (m, n: string, sp: string) => (n in SIGNS ? SIGNS[n] + (/^\p{L}$/u.test(SIGNS[n]) ? '' : sp) : m));
  // from the innermost braces outwards
  for (let i = 0; i < 12; i++) {
    const was = s;
    s = s
      .replace(/\\mathbb\s*\{?([A-Z])\}?/g, (_, c: string) => BOLD[c] ?? c)
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a: string, b: string) => `${group(a.trim())}/${group(b.trim())}`)
      .replace(/\\d?binom\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1 over $2)')
      .replace(/\\sqrt\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g, (_, n: string | undefined, a: string) => (n ? small(n, true) : '') + '√' + group(a.trim()))
      .replace(/\\vec\s*\{([^{}]*)\}/g, '$1⃗')
      .replace(/\\(?:overline|bar)\s*\{([^{}])\}/g, '$1̄')
      .replace(/\\(?:hat|widehat)\s*\{([^{}])\}/g, '$1̂')
      .replace(/\\(?:text|textbf|textit|mathrm|mathbf|mathit|mathcal|mathsf|boldsymbol|operatorname|overline|underline|bar|hat|widehat|tilde|dot|ddot|boxed|overbrace|underbrace)\*?\s*\{([^{}]*)\}/g, '$1')
      .replace(/\s*([\^_])\s*\{([^{}]*)\}/g, (_, m: string, a: string) => small(a, m === '^'))
      .replace(/\s*([\^_])\s*([^\s{}\\^_(])/g, (_, m: string, a: string) => small(a, m === '^') + (m === '_' && !LOW.includes(a) ? '\ue012' : m === '^' && !UP.includes(a) ? '\ue012' : ''));
    // what stayed "^a" / "_A" is finished: hide its mark from the next round
    s = s.replace(/\^(?=\(|[^\s{}\\]\ue012)/g, '\ue013').replace(/_(?=\(|[^\s{}\\]\ue012)/g, '\ue014').replace(/\ue012/g, '');
    if (s === was) break;
  }
  return s
    .replace(/\\([a-zA-Z]+)\*?/g, '$1')
    .replace(/[{}\\]/g, '')
    .replace(/[\ue010\ue011\ue013\ue014]/g, (c) => ({ '\ue010': '{', '\ue011': '}', '\ue013': '^', '\ue014': '_' })[c]!)
    .replace(/\s+/g, ' ')
    .trim();
}

/** every $…$ and $$…$$ of a Markdown text as plain text (code spans and fences stay as they are) */
export function mathToText(md: string): string {
  return md.replace(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)|\$\$([\s\S]+?)\$\$|(?<![\\$])\$(?=\S)([^$\n`]*?[^\s\\$`]|[^\s\\$`])\$(?!\d)/g, (m, code: string | undefined, block?: string, inline?: string) => (code !== undefined ? m : protect(texText(block ?? inline ?? ''))));
}
/** the marks of Markdown inside a formula's text (`_`, `*`, `#` …) are no Markdown */
const protect = (s: string) => s.replace(/[\\`*_#=~>[\]$|]/g, (c) => `\\${c}`);
