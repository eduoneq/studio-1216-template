"use client";

import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

/**
 * 내보낸 파일(Markdown) 안전한 표시 — HTML 은 그리지 않고(skipHtml), 링크는 새 탭·noopener.
 * react-markdown 기본 urlTransform 이 javascript: 같은 위험한 주소를 지운다.
 */
const components: Components = {
  h1: ({ node: _node, className, ...props }) => <h1 className={cn("mb-3 mt-1 text-xl font-semibold", className)} {...props} />,
  h2: ({ node: _node, className, ...props }) => <h2 className={cn("mb-2 mt-8 border-b pb-1.5 text-lg font-semibold", className)} {...props} />,
  h3: ({ node: _node, className, ...props }) => <h3 className={cn("mb-1.5 mt-5 text-md font-semibold", className)} {...props} />,
  p: ({ node: _node, className, ...props }) => <p className={cn("my-2 text-base leading-relaxed", className)} {...props} />,
  ul: ({ node: _node, className, ...props }) => <ul className={cn("my-2 list-disc space-y-1 pl-5 text-base", className)} {...props} />,
  ol: ({ node: _node, className, ...props }) => <ol className={cn("my-2 list-decimal space-y-1 pl-5 text-base", className)} {...props} />,
  li: ({ node: _node, className, ...props }) => <li className={cn("leading-relaxed [&>p]:my-1", className)} {...props} />,
  blockquote: ({ node: _node, className, ...props }) => (
    <blockquote className={cn("my-3 rounded-lg border bg-muted/50 px-4 py-1 [&>p]:my-1.5", className)} {...props} />
  ),
  table: ({ node: _node, className, ...props }) => (
    <div className="my-3 overflow-x-auto rounded-lg border">
      <table className={cn("w-full border-collapse text-sm [&_tr:last-child>td]:border-b-0", className)} {...props} />
    </div>
  ),
  th: ({ node: _node, className, ...props }) => <th className={cn("border-b bg-muted px-3 py-1.5 text-left font-medium", className)} {...props} />,
  td: ({ node: _node, className, ...props }) => <td className={cn("border-b px-3 py-1.5 align-top", className)} {...props} />,
  code: ({ node: _node, className, ...props }) => <code className={cn("rounded-sm bg-muted px-1 py-0.5 font-mono text-xs", className)} {...props} />,
  hr: ({ node: _node, className, ...props }) => <hr className={cn("my-6", className)} {...props} />,
  a: ({ node: _node, className, ...props }) => <a className={cn("text-primary underline underline-offset-2", className)} target="_blank" rel="noopener noreferrer nofollow" {...props} />,
};

export function MarkdownView({ content, className }: { content: string; className?: string }) {
  return (
    <div className={cn("min-w-0 break-words", className)}>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {content}
      </Markdown>
    </div>
  );
}
