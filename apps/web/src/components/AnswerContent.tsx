'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { CitationDTO } from '@virallens/shared';

interface AnswerContentProps {
  content: string;
  citations: CitationDTO[];
  activeCitationKey: string | null;
  onSelectCitation: (citation: CitationDTO) => void;
}

function injectCitationLinks(markdown: string): string {
  // Convert standalone [1] markers (not already followed by '(') into #cite-1 markdown links
  return markdown.replace(/\[(\d+)\](?!\()/g, '[[$1]](#cite-$1)');
}

export function AnswerContent({
  content,
  citations,
  activeCitationKey,
  onSelectCitation,
}: AnswerContentProps) {
  const processed = injectCitationLinks(content);

  return (
    <div className="prose-doc">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children, ...props }) => {
            if (href && href.startsWith('#cite-')) {
              const idx = Number(href.replace('#cite-', ''));
              const citation = citations.find((c) => c.index === idx);
              if (!citation) {
                return <span className="text-slate-500 text-xs">{children}</span>;
              }
              const key = `${citation.chunkId}:${citation.index}`;
              const isSelected = activeCitationKey === key;
              return (
                <button
                  type="button"
                  onClick={() => onSelectCitation(citation)}
                  title={`${citation.documentTitle} (v${citation.versionNumber}, p.${citation.pageStart})`}
                  className={`inline-flex items-center justify-center px-1.5 py-0.5 mx-0.5 text-[11px] font-semibold rounded transition align-baseline ${
                    isSelected
                      ? 'bg-indigo-600 text-white ring-2 ring-indigo-300'
                      : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200'
                  }`}
                >
                  {idx}
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-600 underline hover:text-indigo-800"
                {...props}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
