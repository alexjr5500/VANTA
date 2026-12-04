import { createElement, Fragment, type ReactNode } from 'react';

// Deliberately small, HTML-free preview renderer. React escapes all input.
// Full CommonMark and LaTeX support will require a vetted parser in Phase 3.
function equation(source: string, key: number, display = false): ReactNode {
  const atom = (s: string): ReactNode => createElement(/^[0-9.]+$/.test(s) ? 'mn' : 'mi', null, s);
  const fraction = /^\\frac\{([^{}]+)\}\{([^{}]+)\}$/.exec(source);
  const power = /^([a-zA-Z0-9]+)\^\{?([a-zA-Z0-9]+)\}?$/.exec(source);
  const expression = fraction
    ? createElement('mfrac', null, atom(fraction[1]), atom(fraction[2]))
    : power
      ? createElement('msup', null, atom(power[1]), atom(power[2]))
      : createElement('mrow', null, ...source.split(/([+\-=*/()])/).filter(Boolean).map((part, i) =>
          createElement(/^[+\-=*/()]$/.test(part) ? 'mo' : /^[0-9.]+$/.test(part) ? 'mn' : 'mtext', { key: i }, part)));
  return createElement('math', { key, 'aria-label': source, display: display ? 'block' : 'inline' }, expression);
}
function inline(source: string): ReactNode[] {
  return source.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\$[^$\n]+\$)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={i} className="rounded bg-console-bg2 px-1 font-mono">{part.slice(1, -1)}</code>;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) return equation(part.slice(1, -1), i);
    return <Fragment key={i}>{part}</Fragment>;
  });
}
export function VAiFormattedText({ text }: { text: string }) {
  return <div className="space-y-2 break-words text-sm leading-relaxed">{text.split(/(```[^\n]*\n[\s\S]*?```|\$\$[\s\S]+?\$\$)/g).map((block, i) => {
    if (block.startsWith('$$') && block.endsWith('$$') && block.length > 4) return <div key={i} className="overflow-x-auto py-2">{equation(block.slice(2, -2).trim(), i, true)}</div>;
    if (block.startsWith('```') && block.endsWith('```')) {
      const end = block.indexOf('\n');
      const language = block.slice(3, end).trim();
      return <div key={i} className="rounded-lg border border-console-border bg-console-bg2">
        {language && <div className="border-b border-console-border px-3 py-2 text-xs text-console-text-3">{language}</div>}
        <pre className="overflow-x-auto p-3 text-xs"><code>{block.slice(end + 1, -3)}</code></pre>
      </div>;
    }
    return <Fragment key={i}>{block.split('\n').map((line, j) => {
      const heading = /^(#{1,3})\s+(.+)$/.exec(line);
      if (heading) return <h3 key={j} className="font-semibold">{inline(heading[2])}</h3>;
      if (/^[-*] /.test(line)) return <p key={j} className="pl-3">• {inline(line.slice(2))}</p>;
      if (/^\d+\. /.test(line)) return <p key={j} className="pl-3">{inline(line)}</p>;
      if (/^> /.test(line)) return <blockquote key={j} className="border-l-2 border-console-border pl-3 text-console-text-2">{inline(line.slice(2))}</blockquote>;
      return <p key={j} className="whitespace-pre-wrap">{inline(line) || ' '}</p>;
    })}</Fragment>;
  })}</div>;
}
