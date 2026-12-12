'use client';

import React, { useRef, useState } from 'react';
import { CheckCircle2, FileText, History, Sparkles, Table2, Trash2, Upload, X } from 'lucide-react';
import type { DocumentDetailDTO } from '@virallens/shared';

interface DocumentInspectorModalProps {
  document: DocumentDetailDTO;
  uploading: boolean;
  onClose: () => void;
  onUploadNewVersion: (documentId: string, file: File) => Promise<void>;
  onDelete: (documentId: string) => Promise<void>;
  onAskQuestion: (question: string, documentId: string) => void;
}

export function DocumentInspectorModal({
  document,
  uploading,
  onClose,
  onUploadNewVersion,
  onDelete,
  onAskQuestion,
}: DocumentInspectorModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const active = document.activeVersion;

  async function handleVersionPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    await onUploadNewVersion(document.id, file);
  }

  async function handleConfirmDelete() {
    setDeleting(true);
    try {
      await onDelete(document.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                {active.docType}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                v{active.versionNumber} active
              </span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 truncate">{document.title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {active.pageCount} {active.pageCount === 1 ? 'page' : 'pages'} · {active.tableCount}{' '}
              {active.tableCount === 1 ? 'table' : 'tables'} · {active.chunkCount} indexed chunks ·{' '}
              {(active.fileSize / 1024).toFixed(1)} KB
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="Close document brief"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Auto Brief */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              Document Brief (What&apos;s Inside)
            </div>
            <p className="text-sm text-slate-700 leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4">
              {active.summary}
            </p>
            {active.keyTopics.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {active.keyTopics.map((topic) => (
                  <span
                    key={topic}
                    className="px-2.5 py-1 rounded-full text-xs bg-slate-100 text-slate-700 border border-slate-200"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Suggested Questions */}
          {active.suggestedQuestions.length > 0 && (
            <section className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Suggested Questions for This Document
              </div>
              <div className="grid grid-cols-1 gap-2">
                {active.suggestedQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      onAskQuestion(q, document.id);
                      onClose();
                    }}
                    className="text-left px-3.5 py-2.5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 text-sm text-slate-800 transition"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Version History */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <History className="w-3.5 h-3.5 text-slate-500" />
                Version History ({document.versions.length})
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.md,.markdown,.txt,.csv"
                  onChange={handleVersionPick}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-medium transition"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? 'Indexing new version...' : 'Upload New Version'}
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
              {document.versions.map((ver) => (
                <div key={ver.id} className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">v{ver.versionNumber}</span>
                      {ver.isActive ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-100 text-emerald-800">
                          <CheckCircle2 className="w-3 h-3" />
                          Active in RAG
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-500">
                          Superseded (excluded from answers)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {ver.originalFilename} · {new Date(ver.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5" />
                      {ver.pageCount}p
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Table2 className="w-3.5 h-3.5" />
                      {ver.tableCount}t
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Footer with Hard Delete */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-100 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Document Permanently
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-rose-700 font-medium">
                Removes all versions, vectors & files permanently:
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium"
              >
                {deleting ? 'Deleting...' : 'Confirm Permanent Delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-200"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
