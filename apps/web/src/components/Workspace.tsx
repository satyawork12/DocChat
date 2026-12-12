'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  FileText,
  FolderOpen,
  Info,
  LogOut,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ChatMessageDTO,
  ChatThreadDTO,
  CitationDTO,
  DocumentDetailDTO,
  DocumentDTO,
  UserDTO,
} from '@virallens/shared';
import { api, ApiClientError } from '@/lib/api';
import { AnswerContent } from './AnswerContent';
import { CitationDrawer } from './CitationDrawer';
import { DocumentInspectorModal } from './DocumentInspectorModal';

interface WorkspaceProps {
  user: UserDTO;
  onLogout: () => Promise<void>;
}

export function Workspace({ user, onLogout }: WorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [threads, setThreads] = useState<ChatThreadDTO[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [documentScopeId, setDocumentScopeId] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const [inspectedDoc, setInspectedDoc] = useState<DocumentDetailDTO | null>(null);
  const [activeCitations, setActiveCitations] = useState<CitationDTO[]>([]);
  const [selectedCitation, setSelectedCitation] = useState<CitationDTO | null>(null);
  const [mobileCitationsOpen, setMobileCitationsOpen] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const versionInputRef = useRef<HTMLInputElement>(null);
  const [versionTargetDocId, setVersionTargetDocId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void refreshInitialData();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  async function refreshInitialData() {
    try {
      const [docsRes, threadsRes] = await Promise.all([api.listDocuments(), api.listThreads()]);
      setDocuments(docsRes.documents);
      setThreads(threadsRes.threads);
      if (threadsRes.threads.length > 0) {
        await selectThread(threadsRes.threads[0].id);
      } else {
        const created = await api.createThread('New Conversation', null);
        setThreads([created.thread]);
        setActiveThreadId(created.thread.id);
        setMessages([]);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Failed to load workspace data',
      });
    }
  }

  async function selectThread(threadId: string) {
    try {
      const data = await api.getThread(threadId);
      setActiveThreadId(data.thread.id);
      setDocumentScopeId(data.thread.documentScopeId);
      setMessages(data.messages);

      // Show latest message's citations in inspector if present
      const lastWithCitations = [...data.messages].reverse().find((m) => m.citations.length > 0);
      if (lastWithCitations) {
        setActiveCitations(lastWithCitations.citations);
        setSelectedCitation(lastWithCitations.citations[0]);
      } else {
        setActiveCitations([]);
        setSelectedCitation(null);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Failed to open conversation',
      });
    }
  }

  async function handleNewChat(scopeId: string | null = null) {
    try {
      const res = await api.createThread('New Conversation', scopeId);
      setThreads((prev) => [res.thread, ...prev]);
      setActiveThreadId(res.thread.id);
      setDocumentScopeId(res.thread.documentScopeId);
      setMessages([]);
      setActiveCitations([]);
      setSelectedCitation(null);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Could not create conversation',
      });
    }
  }

  async function handleScopeChange(newScopeId: string | null) {
    setDocumentScopeId(newScopeId);
    if (!activeThreadId) return;
    try {
      const res = await api.updateThreadScope(activeThreadId, newScopeId);
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
    } catch {
      // Ignore if thread was removed
    }
  }

  async function handleUpload(file: File, targetDocumentId?: string) {
    setUploading(true);
    setBanner(null);
    try {
      const res = await api.uploadDocument(file, targetDocumentId);
      const listRes = await api.listDocuments();
      setDocuments(listRes.documents);

      if (inspectedDoc && inspectedDoc.id === res.document.id) {
        const detailRes = await api.getDocument(res.document.id);
        setInspectedDoc(detailRes.document);
      }

      setBanner({
        type: 'info',
        text: res.replacedPreviousVersion
          ? `Uploaded v${res.document.activeVersion.versionNumber} of "${res.document.title}". Previous v${res.previousVersionNumber} has been superseded and excluded from future answers.`
          : `Indexed "${res.document.title}" (${res.document.activeVersion.pageCount} pages, ${res.document.activeVersion.tableCount} tables).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Upload failed',
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleInspectDocument(docId: string) {
    try {
      const res = await api.getDocument(docId);
      setInspectedDoc(res.document);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Failed to load document details',
      });
    }
  }

  async function handleDeleteDocument(docId: string) {
    try {
      const target = documents.find((d) => d.id === docId);
      await api.deleteDocument(docId);
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      if (documentScopeId === docId) {
        await handleScopeChange(null);
      }
      setBanner({
        type: 'info',
        text: `Permanently deleted "${target?.title || 'document'}" and purged all versions, vectors, and files from disk.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Failed to delete document',
      });
    }
  }

  async function handleDeleteThread(threadId: string) {
    try {
      await api.deleteThread(threadId);
      const remaining = threads.filter((t) => t.id !== threadId);
      setThreads(remaining);
      if (activeThreadId === threadId) {
        if (remaining.length > 0) {
          await selectThread(remaining[0].id);
        } else {
          await handleNewChat(null);
        }
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Failed to delete conversation',
      });
    }
  }

  async function sendQuestion(customQuestion?: string, overrideScopeId?: string | null) {
    const qText = (customQuestion ?? question).trim();
    if (!qText || sending) return;

    let targetThreadId = activeThreadId;
    const scopeToUse = overrideScopeId !== undefined ? overrideScopeId : documentScopeId;

    if (!targetThreadId) {
      const created = await api.createThread('New Conversation', scopeToUse);
      setThreads((prev) => [created.thread, ...prev]);
      targetThreadId = created.thread.id;
      setActiveThreadId(targetThreadId);
    }

    if (overrideScopeId !== undefined && overrideScopeId !== documentScopeId) {
      setDocumentScopeId(overrideScopeId);
    }

    if (!customQuestion) setQuestion('');
    setSending(true);
    setBanner(null);

    // Optimistic user bubble
    const tempId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        threadId: targetThreadId,
        role: 'user',
        content: qText,
        abstained: false,
        abstentionReason: null,
        citations: [],
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      const res = await api.askInThread(targetThreadId, qText, scopeToUse);
      setMessages((prev) => [...prev.filter((m) => m.id !== tempId), res.userMessage, res.assistantMessage]);
      setThreads((prev) =>
        prev.map((t) => (t.id === res.thread.id ? { ...res.thread, messageCount: (t.messageCount || 0) + 2 } : t))
      );

      if (res.assistantMessage.citations.length > 0) {
        setActiveCitations(res.assistantMessage.citations);
        setSelectedCitation(res.assistantMessage.citations[0]);
      } else {
        setActiveCitations([]);
        setSelectedCitation(null);
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setBanner({
        type: 'error',
        text: err instanceof ApiClientError ? err.message : 'Failed to answer question',
      });
    } finally {
      setSending(false);
    }
  }

  const starterSuggestions = useMemo(() => {
    const targetDocs = documentScopeId
      ? documents.filter((d) => d.id === documentScopeId)
      : documents;
    return targetDocs
      .flatMap((d) =>
        d.activeVersion.suggestedQuestions.slice(0, 2).map((q) => ({
          question: q,
          docTitle: d.title,
          docId: d.id,
        }))
      )
      .slice(0, 6);
  }, [documents, documentScopeId]);

  const activeCitationKey = selectedCitation
    ? `${selectedCitation.chunkId}:${selectedCitation.index}`
    : null;

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {/* Top header */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-sm">
            V
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-sm text-slate-900">ViralLens DocChat</span>
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3 h-3" />
                Private Workspace
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {activeCitations.length > 0 && (
            <button
              type="button"
              onClick={() => setMobileCitationsOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-medium"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Sources ({activeCitations.length})
            </button>
          )}
          <span className="hidden sm:inline text-xs text-slate-500">
            Signed in as <strong className="text-slate-800">{user.name}</strong>
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {/* Main 3-column layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Sidebar: Upload, Documents, Conversations */}
        <aside className="w-80 bg-white border-r border-slate-200 flex flex-col shrink-0 hidden md:flex">
          {/* Upload box */}
          <div className="p-3.5 border-b border-slate-200">
            <input
              ref={uploadInputRef}
              type="file"
              accept=".pdf,.docx,.md,.markdown,.txt,.csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleUpload(f);
              }}
              className="hidden"
            />
            <input
              ref={versionInputRef}
              type="file"
              accept=".pdf,.docx,.md,.markdown,.txt,.csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                const targetId = versionTargetDocId;
                e.target.value = '';
                setVersionTargetDocId(null);
                if (f && targetId) void handleUpload(f, targetId);
              }}
              className="hidden"
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => uploadInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f && !uploading) void handleUpload(f);
              }}
              className="w-full py-3 px-3 rounded-xl border-2 border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 transition flex flex-col items-center justify-center gap-1 text-center disabled:opacity-60"
            >
              <Upload className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-semibold text-slate-800">
                {uploading ? 'Parsing tables & indexing...' : 'Upload Document'}
              </span>
              <span className="text-[11px] text-slate-500">PDF, DOCX, CSV, MD, TXT</span>
            </button>
          </div>

          {/* Document list */}
          <div className="flex-1 overflow-y-auto p-3 space-y-5">
            <div>
              <div className="px-1 flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  My Documents ({documents.length})
                </span>
              </div>

              {documents.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                  No documents yet. Upload a contract, policy, report, or table PDF above.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="group rounded-xl border border-slate-200 hover:border-indigo-300 bg-white p-2.5 transition"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handleInspectDocument(doc.id)}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {doc.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 text-[11px] text-slate-500">
                            <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-medium">
                              v{doc.activeVersion.versionNumber}
                            </span>
                            <span>{doc.activeVersion.docType}</span>
                            {doc.activeVersion.tableCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-amber-700">
                                <Table2 className="w-3 h-3" />
                                {doc.activeVersion.tableCount}
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleInspectDocument(doc.id)}
                            title="View brief & version history"
                            className="p-1 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setVersionTargetDocId(doc.id);
                              versionInputRef.current?.click();
                            }}
                            title="Upload newer version"
                            className="p-1 rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDocument(doc.id)}
                            title="Delete permanently"
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Threads list */}
            <div>
              <div className="px-1 flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Conversations
                </span>
                <button
                  type="button"
                  onClick={() => void handleNewChat(documentScopeId)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  New
                </button>
              </div>
              <div className="space-y-1">
                {threads.map((t) => {
                  const isActive = t.id === activeThreadId;
                  return (
                    <div
                      key={t.id}
                      className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition ${
                        isActive
                          ? 'bg-indigo-50 text-indigo-900 font-medium'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void selectThread(t.id)}
                        className="flex-1 text-left truncate"
                      >
                        {t.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteThread(t.id)}
                        title="Delete chat"
                        className="p-1 rounded text-slate-400 hover:text-rose-600 shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>

        {/* Center Chat Area */}
        <main className="flex-1 flex flex-col min-w-0 bg-slate-50">
          {/* Scope & mobile upload bar */}
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FolderOpen className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="text-xs text-slate-500">Search scope:</span>
              <select
                value={documentScopeId || ''}
                onChange={(e) => void handleScopeChange(e.target.value || null)}
                className="text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500 max-w-[240px]"
              >
                <option value="">All my active documents ({documents.length})</option>
                {documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.title} (v{doc.activeVersion.versionNumber})
                  </option>
                ))}
              </select>
            </div>

            {/* Mobile upload trigger */}
            <div className="flex md:hidden items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploading ? 'Indexing...' : 'Upload'}
              </button>
            </div>
          </div>

          {/* Notification banner */}
          {banner && (
            <div
              className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                banner.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="text-current opacity-70 hover:opacity-100 font-semibold"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Chat messages */}
          <div className="flex-1 overflow-y-auto px-4 py-6">
            <div className="max-w-3xl mx-auto space-y-5">
              {messages.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    {documents.length === 0
                      ? 'Upload a document to get started'
                      : 'Ask a question grounded in your documents'}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Every answer cites exact document versions, page numbers, and extracted table rows.
                    If your documents do not contain the answer, DocChat will explicitly tell you instead of guessing.
                  </p>

                  {starterSuggestions.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Suggested from your uploaded briefs
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {starterSuggestions.map((s) => (
                          <button
                            key={`${s.docId}:${s.question}`}
                            type="button"
                            onClick={() => void sendQuestion(s.question)}
                            className="text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition"
                          >
                            <div className="text-xs font-medium text-slate-800 line-clamp-2">
                              {s.question}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-1 truncate">
                              {s.docTitle}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-indigo-600 text-white px-4 py-3 text-sm shadow-sm">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl rounded-bl-sm bg-white border border-slate-200 px-5 py-4 shadow-sm space-y-3">
                        {msg.abstained ? (
                          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-1.5">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                              <AlertTriangle className="w-4 h-4 text-amber-600" />
                              Not Found in Your Active Documents (Abstained)
                            </div>
                            <p className="text-sm text-amber-950 leading-relaxed">{msg.content}</p>
                            {msg.abstentionReason && (
                              <p className="text-xs text-amber-800">{msg.abstentionReason}</p>
                            )}
                          </div>
                        ) : (
                          <>
                            <AnswerContent
                              content={msg.content}
                              citations={msg.citations}
                              activeCitationKey={activeCitationKey}
                              onSelectCitation={(cit) => {
                                setActiveCitations(msg.citations);
                                setSelectedCitation(cit);
                                setMobileCitationsOpen(true);
                              }}
                            />

                            {msg.citations.length > 0 && (
                              <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-medium text-slate-400 mr-1">
                                  Sources:
                                </span>
                                {msg.citations.map((cit) => (
                                  <button
                                    key={`${cit.chunkId}:${cit.index}`}
                                    type="button"
                                    onClick={() => {
                                      setActiveCitations(msg.citations);
                                      setSelectedCitation(cit);
                                      setMobileCitationsOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-indigo-50 text-[11px] text-slate-700 hover:text-indigo-700 border border-slate-200 transition"
                                  >
                                    <span className="font-semibold">[{cit.index}]</span>
                                    <span className="truncate max-w-[140px]">{cit.documentTitle}</span>
                                    <span className="text-slate-400">
                                      v{cit.versionNumber} · p.{cit.pageStart}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}

              {sending && (
                <div className="flex justify-start">
                  <div className="rounded-2xl bg-white border border-slate-200 px-4 py-3 text-xs text-slate-500 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                    Searching active document chunks & verifying citations...
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Input composer */}
          <div className="p-4 bg-white border-t border-slate-200">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion();
              }}
              className="max-w-3xl mx-auto flex items-end gap-2"
            >
              <textarea
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendQuestion();
                  }
                }}
                placeholder={
                  documents.length === 0
                    ? 'Upload a document first, then ask a question...'
                    : 'Ask a question about your active documents...'
                }
                className="flex-1 resize-none rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 max-h-36"
              />
              <button
                type="submit"
                disabled={sending || !question.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium transition shrink-0"
              >
                <Send className="w-4 h-4" />
                Ask
              </button>
            </form>
          </div>
        </main>

        {/* Right Citation Evidence Panel (desktop) */}
        <aside className="w-96 border-l border-slate-200 bg-white hidden lg:block shrink-0">
          <CitationDrawer
            citations={activeCitations}
            selectedCitation={selectedCitation}
            onSelectCitation={setSelectedCitation}
          />
        </aside>
      </div>

      {/* Mobile Citations Overlay */}
      {mobileCitationsOpen && (
        <div className="fixed inset-0 z-40 lg:hidden bg-slate-900/40 flex justify-end">
          <div className="w-full max-w-md bg-white h-full shadow-xl">
            <CitationDrawer
              citations={activeCitations}
              selectedCitation={selectedCitation}
              onSelectCitation={setSelectedCitation}
              onCloseMobile={() => setMobileCitationsOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Document Inspector Modal */}
      {inspectedDoc && (
        <DocumentInspectorModal
          document={inspectedDoc}
          uploading={uploading}
          onClose={() => setInspectedDoc(null)}
          onUploadNewVersion={async (docId, file) => {
            await handleUpload(file, docId);
          }}
          onDelete={handleDeleteDocument}
          onAskQuestion={(q, docId) => {
            void sendQuestion(q, docId);
          }}
        />
      )}
    </div>
  );
}
