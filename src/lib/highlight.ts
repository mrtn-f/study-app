/*
 * Syntax colours for code blocks (```python … ```), using highlight.js with the most common languages only, so the
 * bundle stays small. Token colours are per design in styles/features.css (.hljs-*). Unknown languages stay plain.
 */
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import latex from 'highlight.js/lib/languages/latex';
import markdown from 'highlight.js/lib/languages/markdown';
import matlab from 'highlight.js/lib/languages/matlab';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import r from 'highlight.js/lib/languages/r';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const LANGS = { bash, c, cpp, csharp, css, go, java, javascript, json, kotlin, latex, markdown, matlab, php, python, r, ruby, rust, shell, sql, swift, typescript, xml, yaml };
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);
hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['js', 'jsx', 'mjs'], { languageName: 'javascript' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['sh', 'zsh', 'console'], { languageName: 'bash' });
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });
hljs.registerAliases(['tex'], { languageName: 'latex' });
hljs.registerAliases(['md'], { languageName: 'markdown' });
hljs.registerAliases(['c++', 'h', 'hpp'], { languageName: 'cpp' });
hljs.registerAliases(['cs', 'c#'], { languageName: 'csharp' });
hljs.registerAliases(['kt'], { languageName: 'kotlin' });
hljs.registerAliases(['rs'], { languageName: 'rust' });
hljs.registerAliases(['m'], { languageName: 'matlab' });

/** coloured HTML for a code block, or null when the language isn't known */
export function highlightCode(code: string, lang: string): string | null {
  const l = lang.trim().toLowerCase();
  if (!l || !hljs.getLanguage(l)) return null;
  try {
    return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

export const CODE_LANGUAGES = Object.keys(LANGS);

/** how a language is named in menus (C++, C#, JavaScript …) */
export const CODE_LANGUAGE_NAMES: Record<string, string> = {
  bash: 'Bash', c: 'C', cpp: 'C++', csharp: 'C#', css: 'CSS', go: 'Go', java: 'Java', javascript: 'JavaScript', json: 'JSON',
  kotlin: 'Kotlin', latex: 'LaTeX', markdown: 'Markdown', matlab: 'MATLAB', php: 'PHP', python: 'Python', r: 'R', ruby: 'Ruby',
  rust: 'Rust', shell: 'Shell', sql: 'SQL', swift: 'Swift', typescript: 'TypeScript', xml: 'HTML / XML', yaml: 'YAML',
};
export const codeLanguageName = (l: string) => CODE_LANGUAGE_NAMES[l] ?? (hljs.getLanguage(l)?.name || l);
