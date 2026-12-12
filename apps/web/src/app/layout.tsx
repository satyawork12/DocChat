import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ViralLens DocChat — Grounded RAG Document Intelligence',
  description:
    'Private, version-aware, citation-backed chat with your contracts, policies, reports, and table-heavy PDFs.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
