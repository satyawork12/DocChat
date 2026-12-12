export interface UserDTO {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  pageCount: number;
  tableCount: number;
  chunkCount: number;
  docType: string;
  summary: string;
  keyTopics: string[];
  suggestedQuestions: string[];
  isActive: boolean;
  createdAt: string;
}

export interface DocumentDTO {
  id: string;
  title: string;
  normalizedName: string;
  activeVersionId: string;
  activeVersion: DocumentVersionDTO;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDetailDTO extends DocumentDTO {
  versions: DocumentVersionDTO[];
}

export interface CitationDTO {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: 'text' | 'table';
  excerpt: string;
  score: number;
}

export interface ChatMessageDTO {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: boolean;
  abstentionReason: string | null;
  citations: CitationDTO[];
  createdAt: string;
}

export interface ChatThreadDTO {
  id: string;
  title: string;
  documentScopeId: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface UploadResponseDTO {
  document: DocumentDTO;
  replacedPreviousVersion: boolean;
  previousVersionNumber: number | null;
}
