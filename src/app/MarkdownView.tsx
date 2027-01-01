import type { ReactNode } from "react";

function inline(text: string, onInternalLink?: (title: string) => void): ReactNode[] {
  const pattern = /(\[\[[^\]]+\]\]|\*\*[^*]+\*\*|~~[^~]+~~|\`[^\`]+\`|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/[^\s)]+|#[A-Za-z0-9_-]+)/g;
  return text.split(pattern).filter(Boolean).map((token, index) => {
    if (token.startsWith("[[") && token.endsWith("]]")) {
      const title = token.slice(2, -2);
      return <button className="internal-link" key={index} onClick={() => onInternalLink?.(title)}>{title}</button>;
    }
    if (token.startsWith("**") && token.endsWith("**")) return <strong key={index}>{token.slice(2, -2)}</strong>;
    if (token.startsWith("~~") && token.endsWith("~~")) return <del key={index}>{token.slice(2, -2)}</del>;
    if (token.startsWith("`") && token.endsWith("`")) return <code key={index}>{token.slice(1, -1)}</code>;
    if (token.startsWith("*") && token.endsWith("*")) return <em key={index}>{token.slice(1, -1)}</em>;
    const markdownLink = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (markdownLink) return <a key={index} href={markdownLink[2]} target="_blank" rel="noreferrer noopener">{markdownLink[1]}</a>;
    if (/^https?:\/\//.test(token)) return <a key={index} href={token} target="_blank" rel="noreferrer noopener">{token}</a>;
    if (token.startsWith("#")) return <span className="markdown-tag" key={index}>{token}</span>;
    return <span key={index}>{token}</span>;
  });
}

function isBlockStart(line: string): boolean {
  return /^(#{1,6}\s|\`\`\`|>\s?|[-*]\s|\d+\.\s|---+$)/.test(line.trim());
}

export function MarkdownView({
  source,
  onInternalLink,
}: {
  source: string;
  onInternalLink?: (title: string) => void;
}) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let headingIndex = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) { index += 1; continue; }

    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      index += 1;
      const code: string[] = [];
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push(
        <pre className="markdown-code" key={blocks.length}>
          {language && <span className="code-language">{language}</span>}
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const content = inline(heading[2], onInternalLink);
      const id = `heading-${headingIndex++}`;
      if (level === 1) blocks.push(<h1 id={id} key={id}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 id={id} key={id}>{content}</h2>);
      else if (level === 3) blocks.push(<h3 id={id} key={id}>{content}</h3>);
      else blocks.push(<h4 id={id} key={id}>{content}</h4>);
      index += 1;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={blocks.length} />);
      index += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith(">")) {
        quote.push(lines[index].trim().replace(/^>\s?/, ""));
        index += 1;
      }
      const callout = quote[0]?.match(/^\[!(\w+)\]\s*(.*)$/);
      if (callout) {
        blocks.push(
          <aside className={`markdown-callout callout-${callout[1].toLowerCase()}`} key={blocks.length}>
            <strong>{callout[2] || callout[1]}</strong>
            <div>{quote.slice(1).map((item, itemIndex) => <p key={itemIndex}>{inline(item, onInternalLink)}</p>)}</div>
          </aside>,
        );
      } else {
        blocks.push(<blockquote key={blocks.length}>{quote.map((item, itemIndex) => <p key={itemIndex}>{inline(item, onInternalLink)}</p>)}</blockquote>);
      }
      continue;
    }

    if (/^[-*]\s/.test(trimmed) || /^\d+\.\s/.test(trimmed)) {
      const ordered = /^\d+\.\s/.test(trimmed);
      const items: ReactNode[] = [];
      while (index < lines.length && (/^[-*]\s/.test(lines[index].trim()) || /^\d+\.\s/.test(lines[index].trim()))) {
        const item = lines[index].trim().replace(/^([-*]|\d+\.)\s+/, "");
        const task = item.match(/^\[([ xX])\]\s*(.*)$/);
        items.push(
          <li key={items.length} className={task ? "task-item" : undefined}>
            {task && <input type="checkbox" checked={task[1].toLowerCase() === "x"} readOnly aria-label="Task status" />}
            <span>{inline(task ? task[2] : item, onInternalLink)}</span>
          </li>,
        );
        index += 1;
      }
      blocks.push(ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
      continue;
    }

    if (trimmed.startsWith("|") && index + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[index + 1])) {
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(lines[index].trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
        index += 1;
      }
      const headers = rows[0] || [];
      const body = rows.slice(2);
      blocks.push(
        <div className="markdown-table-wrap" key={blocks.length}>
          <table>
            <thead><tr>{headers.map((cell, cellIndex) => <th key={cellIndex}>{inline(cell, onInternalLink)}</th>)}</tr></thead>
            <tbody>{body.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_, cellIndex) => <td key={cellIndex}>{inline(row[cellIndex] || "", onInternalLink)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const paragraph: string[] = [trimmed];
    index += 1;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p key={blocks.length}>{inline(paragraph.join(" "), onInternalLink)}</p>);
  }

  return <div className="markdown-view">{blocks}</div>;
}
