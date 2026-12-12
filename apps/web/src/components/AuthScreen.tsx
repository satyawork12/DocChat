'use client';

import React, { useState } from 'react';
import { FileCheck2, Lock, ShieldCheck, Table2 } from 'lucide-react';
import type { UserDTO } from '@virallens/shared';
import { api, ApiClientError } from '@/lib/api';

interface AuthScreenProps {
  onAuthenticated: (user: UserDTO) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const resp =
        mode === 'signup'
          ? await api.signup(email, name, password)
          : await api.login(email, password);
      onAuthenticated(resp.user);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        {/* Left value proposition */}
        <div className="bg-slate-900 text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 text-indigo-200 text-xs font-medium mb-6">
              <ShieldCheck className="w-3.5 h-3.5" />
              ViralLens DocChat
            </div>
            <h1 className="text-2xl font-semibold tracking-tight mb-3">
              Answers you can verify before making real decisions.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed mb-8">
              Upload contracts, policies, manuals, or table-heavy PDFs. Ask questions in plain
              language and inspect the exact page, version, and source excerpt behind every claim.
            </p>

            <div className="space-y-4 text-sm">
              <div className="flex items-start gap-3">
                <Lock className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-white">Strict tenant isolation</div>
                  <div className="text-slate-400 text-xs">
                    Your files, embeddings, and chats are strictly isolated to your account.
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <FileCheck2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-white">Version-aware & hard-deleted</div>
                  <div className="text-slate-400 text-xs">
                    Newer versions supersede older ones automatically; deleting removes all traces.
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Table2 className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-white">Table-preserving PDF parsing</div>
                  <div className="text-slate-400 text-xs">
                    Reconstructs PDF tables into structured rows and abstains when evidence is missing.
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-8 border-t border-slate-800 text-xs text-slate-400">
            Supports PDF, DOCX, CSV, Markdown, and TXT
          </div>
        </div>

        {/* Right auth form */}
        <div className="p-8 flex flex-col justify-center">
          <div className="flex gap-2 p-1 bg-slate-100 rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-md transition ${
                mode === 'signup'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create account
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-md transition ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign in
            </button>
          </div>

          <h2 className="text-xl font-semibold text-slate-900 mb-1">
            {mode === 'signup' ? 'Get started' : 'Welcome back'}
          </h2>
          <p className="text-sm text-slate-500 mb-6">
            {mode === 'signup'
              ? 'Create a private workspace for your documents.'
              : 'Sign in to access your uploaded documents and conversations.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-name">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-email">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@company.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-password">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'signup' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition"
            >
              {loading
                ? 'Please wait...'
                : mode === 'signup'
                  ? 'Create private workspace'
                  : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
