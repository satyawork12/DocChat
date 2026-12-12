import type {
  ChatMessageDTO,
  ChatThreadDTO,
  DocumentDetailDTO,
  DocumentDTO,
  UploadResponseDTO,
  UserDTO,
} from '@virallens/shared';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export class ApiClientError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiClientError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  async signup(email: string, name: string, password: string): Promise<{ user: UserDTO }> {
    return request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, name, password }),
    });
  },

  async login(email: string, password: string): Promise<{ user: UserDTO }> {
    return request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  async logout(): Promise<void> {
    await request('/api/auth/logout', { method: 'POST' });
  },

  async me(): Promise<{ user: UserDTO }> {
    return request('/api/auth/me');
  },

  async listDocuments(): Promise<{ documents: DocumentDTO[] }> {
    return request('/api/documents');
  },

  async getDocument(id: string): Promise<{ document: DocumentDetailDTO }> {
    return request(`/api/documents/${encodeURIComponent(id)}`);
  },

  async uploadDocument(file: File, targetDocumentId?: string): Promise<UploadResponseDTO> {
    const form = new FormData();
    form.append('file', file);
    const endpoint = targetDocumentId
      ? `/api/documents/${encodeURIComponent(targetDocumentId)}/versions`
      : '/api/documents';
    return request(endpoint, {
      method: 'POST',
      body: form,
    });
  },

  async deleteDocument(id: string): Promise<{ deleted: boolean; deletedVersions: number; deletedFiles: number }> {
    return request(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async listThreads(): Promise<{ threads: ChatThreadDTO[] }> {
    return request('/api/chats');
  },

  async createThread(title?: string, documentScopeId?: string | null): Promise<{ thread: ChatThreadDTO }> {
    return request('/api/chats', {
      method: 'POST',
      body: JSON.stringify({ title, documentScopeId: documentScopeId ?? null }),
    });
  },

  async updateThreadScope(threadId: string, documentScopeId: string | null): Promise<{ thread: ChatThreadDTO }> {
    return request(`/api/chats/${encodeURIComponent(threadId)}/scope`, {
      method: 'PATCH',
      body: JSON.stringify({ documentScopeId }),
    });
  },

  async getThread(threadId: string): Promise<{ thread: ChatThreadDTO; messages: ChatMessageDTO[] }> {
    return request(`/api/chats/${encodeURIComponent(threadId)}`);
  },

  async askInThread(
    threadId: string,
    question: string,
    documentScopeId?: string | null
  ): Promise<{ userMessage: ChatMessageDTO; assistantMessage: ChatMessageDTO; thread: ChatThreadDTO }> {
    return request(`/api/chats/${encodeURIComponent(threadId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ question, documentScopeId }),
    });
  },

  async deleteThread(threadId: string): Promise<{ deleted: boolean }> {
    return request(`/api/chats/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
    });
  },
};
