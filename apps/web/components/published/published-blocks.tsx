/** Draws a published or printed page's blocks (contracts/published.ts), looking as they do in Docs. There's no HTML in them to trust: each is made here. */
"use client";

import type { PublishedBlock, PublishedText } from "@codechatter/contracts";
import { Fragment, type ReactNode } from "react";

import { Maths } from "@/components/maths/maths";
import { useOnPaper } from "@/components/print/on-paper";
import { Diagram } from "@/components/room/tools/docs/diagram";

import "@/components/room/tools/docs/docs.css";

function Words({ content }: { content: PublishedText[] }) {
  return content.map((piece, i) => {
    if ("newLine" in piece) return <br key={i} />;
    if ("tex" in piece) return <Maths key={i} tex={piece.tex} />;
    if ("mention" in piece) return <span key={i} className="font-medium">{piece.mention}</span>;
    let shown: ReactNode = piece.text;
    if (piece.code) shown = <code>{shown}</code>;
    if (piece.bold) shown = <strong>{shown}</strong>;
    if (piece.italic) shown = <em>{shown}</em>;
    if (piece.strike) shown = <s>{shown}</s>;
    if (piece.href && /^(https?:|mailto:)/i.test(piece.href)) shown = <a href={piece.href} target="_blank" rel="noopener noreferrer nofollow">{shown}</a>;
    return <Fragment key={i}>{shown}</Fragment>;
  });
}

/** `pictures` is the address that the page's pictures are under. */
export function PublishedBlocks({ blocks, pictures }: { blocks: PublishedBlock[]; pictures: string }) {
  return <div className="cc-doc-content"><Blocks blocks={blocks} pictures={pictures} /></div>;
}

function Blocks({ blocks, pictures }: { blocks: PublishedBlock[]; pictures: string }) {
  return blocks.map((block, i) => <Block key={i} block={block} pictures={pictures} />);
}

function Block({ block, pictures }: { block: PublishedBlock; pictures: string }) {
  const printing = useOnPaper() !== null;
  const inside = (blocks: PublishedBlock[]) => <Blocks blocks={blocks} pictures={pictures} />;
  switch (block.kind) {
    case "paragraph":
      return <p>{block.content.length ? <Words content={block.content} /> : <br />}</p>;
    case "heading": {
      // The page's title is the only h1.
      const Heading = (["h2", "h3", "h4"] as const)[block.level - 1]!;
      return <Heading className={["!text-[1.6rem]", "!text-[1.3rem]", "text-[1.1rem] font-semibold"][block.level - 1]}><Words content={block.content} /></Heading>;
    }
    case "quote":
      return <blockquote>{inside(block.blocks)}</blockquote>;
    case "callout":
      return <div role="note" className="cc-callout" data-kind={block.warning ? "warning" : "note"}>{inside(block.blocks)}</div>;
    case "toggle":
      return (
        // Nobody can open one on paper.
        <details open={printing || undefined}>
          <summary className="cursor-pointer font-medium"><Words content={block.summary} /></summary>
          <div className="mt-1 pl-4">{inside(block.blocks)}</div>
        </details>
      );
    case "bullets":
      return <ul>{block.items.map((item, i) => <li key={i}>{inside(item)}</li>)}</ul>;
    case "numbers":
      return <ol start={block.start}>{block.items.map((item, i) => <li key={i}>{inside(item)}</li>)}</ol>;
    case "tasks":
      return (
        <ul data-type="taskList">
          {block.items.map((item, i) => (
            <li key={i} data-checked={item.done}>
              <label><input type="checkbox" checked={item.done} disabled aria-label={item.done ? "Done" : "Not done"} className="!cursor-default" /></label>
              <div>{inside(item.blocks)}</div>
            </li>
          ))}
        </ul>
      );
    case "code":
      return block.language === "mermaid" ? <Diagram text={block.code} id={undefined} /> : <pre tabIndex={0} aria-label={block.language ? `Code, ${block.language}` : "Code"}><code>{block.code}</code></pre>;
    case "maths":
      return <Maths tex={block.tex} block />;
    case "picture": {
      const src = block.svg !== null ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(block.svg)}` : `${pictures}/${block.file}`;
      return (
        <figure className="cc-picture">
          {/* eslint-disable-next-line @next/next/no-img-element -- a file of the room, given out by the API */}
          <img src={src} alt={block.alt} loading={printing ? "eager" : "lazy"} style={block.width ? { width: `${block.width}%` } : undefined} />
        </figure>
      );
    }
    case "table":
      return (
        <div className="tableWrapper" tabIndex={0} role="region" aria-label="Table">
          <table>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => {
                    const Cell = cell.heading ? "th" : "td";
                    return <Cell key={j} colSpan={cell.columns} rowSpan={cell.rows}>{inside(cell.blocks)}</Cell>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "line":
      return <hr />;
  }
}
