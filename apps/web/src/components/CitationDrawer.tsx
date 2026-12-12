'use client';

import React from 'react';
import { BookOpenCheck, FileText, Table2, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { CitationDTO } from '@virallens/shared';

interface CitationDrawerProps {
  citations: CitationDTO[];
  selectedCitation: CitationDTO | null;
  onSelectCitation: (citation: CitationDTO) => void;
  onCloseMobile?: () => void;
}

export function CitationDrawer({
  citations,
  selectedCitation,
  onSelectCitation,
  onCloseMobile,
}: CitationDrawerProps) {
  if (citations.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400">
        <BookOpenCheck className="w-8 h-8 mb-3 text-slate-300" />
        <p className="text-sm font-medium text-slate-600 mb-1">Source Evidence Inspector</p>
        <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
          Click any inline citation badge like <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded font-semibold">1</span> in an answer to verify the exact document, version, page number, and extracted table or passage.
        </p>
      </div>
    );
  }

  const active = selectedCitation || citations[0];

  return (
    <div className="h-full flex flex-col bg-white">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Verified Sources ({citations.length})</h3>
          <p className="text-[11px] text-slate-500">Active document versions only</p>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
            aria-label="Close source panel"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Citation selector pills */}
      <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap gap-1.5 bg-slate-50/70">
        {citations.map((c) => {
          const isSelected = active.chunkId === c.chunkId && active.index === c.index;
          return (
            <button
              key={`${c.chunkId}:${c.index}`}
              type="button"
              onClick={() => onSelectCitation(c)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition flex items-center gap-1.5 ${
                isSelected
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:border-indigo-300'
              }`}
            >
              <span>[{c.index}]</span>
              <span className="truncate max-w-[130px]">{c.documentTitle}</span>
              <span className="opacity-75">v{c.versionNumber}</span>
            </button>
          );
        })}
      </div>

      {/* Selected citation detail */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-indigo-600 text-white text-xs font-bold shrink-0">
                {active.index}
              </span>
              <span className="text-sm font-semibold text-slate-900 truncate" title={active.documentTitle}>
                {active.documentTitle}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-100 text-emerald-800 shrink-0">
              v{active.versionNumber} active
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200">
              {active.chunkType === 'table' ? (
                <Table2 className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-indigo-600" />
              )}
              {active.chunkType === 'table' ? 'Table' : 'Passage'}
            </span>
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200">
              Page {active.pageStart === active.pageEnd ? active.pageStart : `${active.pageStart}-${active.pageEnd}`}
            </span>
            {active.sectionTitle && (
              <span className="px-2 py-0.5 rounded bg-white border border-slate-200 truncate max-w-full">
                {active.sectionTitle}
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Extracted Source Excerpt
          </div>
          <div className="prose-doc text-xs">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{active.excerpt}</ReactMarkdown>
          </div>
        </div>
      </div>
    </div>
  );
}
