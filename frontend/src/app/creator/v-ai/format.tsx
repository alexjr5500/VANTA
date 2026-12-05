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
// Recognize bounded, regular Markdown tables without evaluating raw HTML.
// Malformed tables fall back to ordinary escaped text.
function tableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || trimmed.includes('\\|')) return null;
  const cells = trimmed.replace(/^\|/,'').replace(/\|$/,'').split('|').map(s=>s.trim());
  return cells.length >= 2 && cells.length <= 8 ? cells : null;
}
function renderLines(source:string): ReactNode[] {
  const lines=source.split('\n'), result:ReactNode[]=[];
  for(let j=0;j<lines.length;j++){
    const line=lines[j], head=tableCells(line), delimiter=tableCells(lines[j+1]??'');
    if(head&&delimiter&&delimiter.length===head.length&&delimiter.every(cell=>/^:?-{3,}:?$/.test(cell))){
      const rows:string[][]=[];
      let end=j+2;
      while(end<lines.length&&rows.length<50){
        const row=tableCells(lines[end]);
        if(!row||row.length!==head.length)break;
        rows.push(row);end++;
      }
      if(rows.length){
        result.push(<div key={j} className="my-2 max-w-full overflow-x-auto rounded-lg border border-[var(--border)]"><table className="w-full border-collapse text-left text-sm"><thead className="bg-[var(--surface-secondary)]"><tr>{head.map((cell,i)=><th key={i} scope="col" className="border-b border-[var(--border)] px-3 py-2 font-semibold align-top">{inline(cell)}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,n)=><td key={n} className="border-b border-[var(--border)] px-3 py-2 align-top">{inline(cell)}</td>)}</tr>)}</tbody></table></div>);
        j=end-1;continue;
      }
    }
    const heading=/^(#{1,6})\s+(.+)$/.exec(line);
    if(heading){result.push(<h3 key={j} className="font-semibold">{inline(heading[2])}</h3>);continue;}
    if(/^[-*] /.test(line)){result.push(<p key={j} className="pl-3">• {inline(line.slice(2))}</p>);continue;}
    if(/^\d+\. /.test(line)){result.push(<p key={j} className="pl-3">{inline(line)}</p>);continue;}
    if(/^> /.test(line)){result.push(<blockquote key={j} className="border-l-2 border-console-border pl-3 text-console-text-2">{inline(line.slice(2))}</blockquote>);continue;}
    if(line.trim())result.push(<p key={j} className="whitespace-pre-wrap">{inline(line)}</p>);
  }
  return result;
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
    return <Fragment key={i}>{renderLines(block)}</Fragment>;
  })}</div>;
}
