# Enhanced Production-Grade RAG System

A **production-ready Retrieval-Augmented Generation (RAG)** chatbot that lets you upload PDF and CSV documents and ask questions with accurate, grounded answers. Built on top of a basic RAG demo — now enhanced with intelligent retrieval mechanisms.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                         INDEXING PIPELINE                           │
├─────────────────────────────────────────────────────────────────────┤
│  Document Upload (PDF / CSV)                                        │
│       ↓                                                             │
│  Advanced Chunking (semantic boundaries, paragraph-aware splitter)  │
│       ↓                                                             │
│  Metadata Extraction (chunk_id, page, section, source)              │
│       ↓                                                             │
│  HuggingFace Embeddings (sentence-transformers)                     │
│       ↓                                                             │
│  Qdrant Vector Store  +  In-Memory BM25 Index                      │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                         QUERY PIPELINE                              │
├─────────────────────────────────────────────────────────────────────┤
│  Raw User Query                                                     │
│       ↓                                                             │
│  [6.1] Query Rewriting      (fix typos, expand vague queries)       │
│       ↓                                                             │
│  [6.2] Multi-Query Generation  (3 semantic variants)                │
│       ↓                                                             │
│  Embedding Generation (for all query variants)                      │
│       ↓                                                             │
│  [6.4] Hybrid Retrieval     (Vector Search + BM25 keyword)          │
│       ↓        Merged via Reciprocal Rank Fusion                    │
│  [6.5] LLM-as-a-Judge       (RELEVANT / IRRELEVANT per chunk)       │
│       ↓                                                             │
│  [6.6] Corrective RAG Loop  (retry up to 2× if < 2 relevant)       │
│       ↓                                                             │
│  Filtered Relevant Context                                          │
│       ↓                                                             │
│  [6.7] Final LLM Generation (hallucination-prevented prompt)        │
│       ↓                                                             │
│  Answer + Pipeline Transparency Metadata                            │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Features (from PRD)

| PRD Section | Feature | Status |
|---|---|---|
| 6.1 | Query Rewriting — fixes typos, expands vague queries | ✅ |
| 6.2 | Multi-Query Generation — 3 semantic search variants | ✅ |
| 6.3 | Advanced Chunking — semantic boundaries + metadata (chunk_id, page, section, source) | ✅ |
| 6.4 | Hybrid Retrieval — Vector (Qdrant) + Keyword (BM25) merged via RRF | ✅ |
| 6.5 | LLM-as-a-Judge — filters irrelevant chunks before generation | ✅ |
| 6.6 | Corrective RAG Loop — retries retrieval on poor results (max 2×) | ✅ |
| 6.7 | Hallucination Prevention — strict grounding prompt | ✅ |
| 6.8 | Indexing Status System — 6-step live progress UI | ✅ |
| 6.9 | Error Handling — typed errors for all failure modes | ✅ |

---

## Setup

### 1. Clone and Install

```bash
git clone <your-repo-url>
cd gen-ai
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

```env
# OpenRouter API Key (for GPT-4o-mini via OpenRouter)
OPENROUTER_API_KEY=your_openrouter_api_key_here

# HuggingFace API Key (for sentence-transformer embeddings)
HUGGINGFACEHUB_API_KEY=your_huggingface_api_key_here

# Qdrant Cloud
QDRANT_URL=https://your-cluster.qdrant.io
QDRANT_API_KEY=your_qdrant_api_key_here

# Server Port
PORT=3000
```

### 3. Run

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Usage

1. **Upload a document** — drag and drop a PDF or CSV into the sidebar
2. **Watch the 6-step progress** — Uploading → Parsing → Chunking → Embeddings → Vector DB → Done
3. **Ask questions** — the enhanced pipeline will:
   - Rewrite your query (fixing typos, expanding abbreviations)
   - Generate 3 search variants
   - Perform hybrid vector + keyword search
   - Filter chunks with LLM-as-a-judge
   - Retry if retrieval quality is poor
   - Return a grounded answer
4. **See "How did I find this?"** — click the accordion on any bot reply to inspect the pipeline steps

---

## Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js (ESM) |
| Framework | Express.js |
| Document Loading | LangChain PDFLoader / CSVLoader |
| Chunking | LangChain RecursiveCharacterTextSplitter |
| Embeddings | HuggingFace Inference API (sentence-transformers) |
| Vector DB | Qdrant Cloud |
| Keyword Search | In-memory BM25 |
| LLM | GPT-4o-mini via OpenRouter |
| Frontend | Vanilla HTML/CSS/JS with SSE for live progress |

---

## Error Handling

The system gracefully handles:
- `UNSUPPORTED_FORMAT` — non-PDF/CSV files rejected at upload
- `EMPTY_DOCUMENT` — blank or image-only PDFs
- `PARSE_ERROR` — corrupted, password-protected, or scanned PDFs
- `EMBEDDING_ERROR` — HuggingFace API unavailable
- `VECTOR_DB_ERROR` — Qdrant connection failure
- API timeouts — fallback error messages shown to user

---

## Deployment (Render)

1. Push to GitHub
2. Create a new **Web Service** on [Render](https://render.com)
3. Set Build Command: `npm install`
4. Set Start Command: `npm start`
5. Add all environment variables from `.env` in Render's dashboard
