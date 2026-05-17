import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { CSVLoader } from "@langchain/community/document_loaders/fs/csv";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { HuggingFaceInferenceEmbeddings } from "@langchain/community/embeddings/hf";
import { QdrantVectorStore } from "@langchain/qdrant";
import { ChatOpenAI } from "@langchain/openai";
import { PromptTemplate } from "@langchain/core/prompts";
import { StringOutputParser } from "@langchain/core/output_parsers";
import fs from 'fs';
import path from 'path';

// ─── Constants ────────────────────────────────────────────────────────────────
const COLLECTION_NAME = "notebooklm-clone-collection";
const MAX_RETRIES = 2;
const JUDGE_MIN_RELEVANT = 2; // minimum relevant chunks to accept retrieval
const TOP_K = 6;              // chunks per retrieval pass

// ─── Global state ─────────────────────────────────────────────────────────────
let vectorStore = null;

// In-memory BM25 index: stores all chunk texts for keyword search
let bm25Index = [];   // Array<{ text: string, pageContent: string, metadata: object }>

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getLLM() {
    return new ChatOpenAI({
        modelName: "gpt-4o-mini",
        temperature: 0,
        apiKey: process.env.OPENROUTER_API_KEY,
        configuration: {
            baseURL: "https://openrouter.ai/api/v1",
            defaultHeaders: {
                "HTTP-Referer": "http://localhost:3000",
                "X-Title": "NotebookLM Enhanced RAG",
            }
        }
    });
}

function getEmbeddings() {
    return new HuggingFaceInferenceEmbeddings({
        apiKey: process.env.HUGGINGFACEHUB_API_KEY,
    });
}

// Format doc list into a single context string including metadata
function formatDocsAsContext(docs) {
    return docs.map((doc, i) => {
        const m = doc.metadata || {};
        const header = [
            m.source ? `Source: ${m.source}` : '',
            m.page !== undefined ? `Page: ${m.page}` : '',
            m.section ? `Section: ${m.section}` : '',
        ].filter(Boolean).join(' | ');
        return `[Chunk ${i + 1}${header ? ' — ' + header : ''}]\n${doc.pageContent}`;
    }).join('\n\n---\n\n');
}

// ─── BM25-style keyword search (in-memory) ────────────────────────────────────

function tokenize(text) {
    return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function bm25Score(query, docTokens, allDocTokens, k1 = 1.5, b = 0.75) {
    const queryTokens = tokenize(query);
    const avgLen = allDocTokens.reduce((s, d) => s + d.length, 0) / (allDocTokens.length || 1);
    const docLen = docTokens.length;
    let score = 0;
    for (const qt of queryTokens) {
        const tf = docTokens.filter(t => t === qt).length;
        const df = allDocTokens.filter(dt => dt.includes(qt)).length;
        const idf = Math.log((allDocTokens.length - df + 0.5) / (df + 0.5) + 1);
        const tfw = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLen / avgLen)));
        score += idf * tfw;
    }
    return score;
}

function keywordSearch(query, topK = TOP_K) {
    if (bm25Index.length === 0) return [];
    const allTokens = bm25Index.map(d => d.tokens);
    const scored = bm25Index.map((doc, i) => ({
        doc: { pageContent: doc.pageContent, metadata: doc.metadata },
        score: bm25Score(query, doc.tokens, allTokens)
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK).filter(s => s.score > 0).map(s => s.doc);
}

// ─── Reciprocal Rank Fusion ───────────────────────────────────────────────────

function reciprocalRankFusion(lists, k = 60) {
    const scores = new Map();
    const docMap = new Map();
    for (const list of lists) {
        list.forEach((doc, rank) => {
            const key = doc.pageContent.slice(0, 120); // use content prefix as key
            scores.set(key, (scores.get(key) || 0) + 1 / (k + rank + 1));
            if (!docMap.has(key)) docMap.set(key, doc);
        });
    }
    return [...scores.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([key]) => docMap.get(key));
}

// ─── 6.1 Query Rewriting ──────────────────────────────────────────────────────

export async function rewriteQuery(rawQuery) {
    const llm = getLLM();
    const prompt = PromptTemplate.fromTemplate(
        `You are a search query optimizer. Fix spelling mistakes, expand abbreviations, and make the query clear and specific.
Preserve the original user intent exactly. Return ONLY the improved query — no explanation.

Original query: {query}
Improved query:`
    );
    const chain = prompt.pipe(llm).pipe(new StringOutputParser());
    const result = await chain.invoke({ query: rawQuery });
    return result.trim();
}

// ─── 6.2 Multi-Query Generation ───────────────────────────────────────────────

export async function generateMultiQueries(rewrittenQuery) {
    const llm = getLLM();
    const prompt = PromptTemplate.fromTemplate(
        `You are an AI assistant generating alternative search queries to improve document retrieval.
Generate exactly 3 different semantic variants of the following query.
Each variant should cover a slightly different angle or phrasing.
Return ONLY the 3 queries, one per line, numbered 1. 2. 3. — no other text.

Query: {query}
Variants:`
    );
    const chain = prompt.pipe(llm).pipe(new StringOutputParser());
    const result = await chain.invoke({ query: rewrittenQuery });
    const variants = result
        .split('\n')
        .map(l => l.replace(/^\d+\.\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 3);
    // Always include the rewritten query itself
    return [rewrittenQuery, ...variants];
}

// ─── 6.5 LLM-as-a-Judge ──────────────────────────────────────────────────────

export async function judgeChunkRelevance(query, chunkText) {
    const llm = getLLM();
    const prompt = PromptTemplate.fromTemplate(
        `You are a relevance judge. Assess whether the following document chunk is relevant to answering the query.
Reply with exactly one word: RELEVANT or IRRELEVANT.

Query: {query}
Chunk: {chunk}
Verdict:`
    );
    const chain = prompt.pipe(llm).pipe(new StringOutputParser());
    const verdict = await chain.invoke({ query, chunk: chunkText.slice(0, 800) });
    return verdict.trim().toUpperCase().startsWith('RELEVANT') ? 'RELEVANT' : 'IRRELEVANT';
}

// ─── 6.4 Hybrid Retrieval ─────────────────────────────────────────────────────

async function hybridRetrieve(queries) {
    const embeddings = getEmbeddings();

    // Reconnect vectorStore if server restarted
    if (!vectorStore) {
        vectorStore = await QdrantVectorStore.fromExistingCollection(embeddings, {
            url: process.env.QDRANT_URL,
            apiKey: process.env.QDRANT_API_KEY,
            collectionName: COLLECTION_NAME,
        });
    }

    const retriever = vectorStore.asRetriever({ k: TOP_K });

    // Retrieve from vector store for all query variants
    const vectorResults = await Promise.all(
        queries.map(q => retriever.invoke(q))
    );

    // Retrieve from in-memory BM25 for primary query
    const keywordResults = keywordSearch(queries[0]);

    // Merge all lists using Reciprocal Rank Fusion
    const allLists = [...vectorResults, keywordResults].filter(l => l.length > 0);
    const merged = reciprocalRankFusion(allLists);

    return merged.slice(0, TOP_K + 2); // slightly more for judge filtering
}

// ─── 6.5 + 6.6 Judge + Corrective Loop ───────────────────────────────────────

async function retrieveAndJudge(query, rewrittenQuery, multiQueries, retryCount = 0) {
    const chunks = await hybridRetrieve(multiQueries);

    if (chunks.length === 0) {
        return { relevantChunks: [], judgeResults: [], retrialQuery: null };
    }

    // Run LLM judge on all chunks in parallel
    const judgeResults = await Promise.all(
        chunks.map(async (chunk) => {
            const verdict = await judgeChunkRelevance(rewrittenQuery, chunk.pageContent);
            return { chunk, verdict };
        })
    );

    const relevantChunks = judgeResults
        .filter(r => r.verdict === 'RELEVANT')
        .map(r => r.chunk);

    // 6.6 Corrective RAG Loop
    if (relevantChunks.length < JUDGE_MIN_RELEVANT && retryCount < MAX_RETRIES) {
        console.log(`[Corrective RAG] Only ${relevantChunks.length} relevant chunks found. Retrying (attempt ${retryCount + 1})...`);
        const retrialQuery = await rewriteQuery(
            `Provide detailed information about: ${rewrittenQuery}`
        );
        const retrialVariants = await generateMultiQueries(retrialQuery);
        return retrieveAndJudge(query, retrialQuery, retrialVariants, retryCount + 1);
    }

    return { relevantChunks, judgeResults, retrialQuery: retryCount > 0 ? rewrittenQuery : null };
}

// ─── 6.3 Advanced Chunking ────────────────────────────────────────────────────

function extractSection(text, chunkIndex) {
    // Attempt to extract section header from chunk content
    const lines = text.split('\n');
    for (const line of lines) {
        const trimmed = line.trim();
        // Heuristic: a heading is a short capitalized line or line ending with ':'
        if (trimmed.length > 3 && trimmed.length < 80 && /^[A-Z0-9]/.test(trimmed)) {
            return trimmed.slice(0, 60);
        }
    }
    return `Section ${chunkIndex + 1}`;
}

// ─── Main: processDocument ────────────────────────────────────────────────────

/**
 * @param {string} filePath - local path to uploaded file
 * @param {string} mimeType - 'application/pdf' or 'text/csv'
 * @param {function} onProgress - callback(step: string) for indexing status updates
 */
export async function processDocument(filePath, mimeType, onProgress = () => {}) {
    try {
        const sourceName = path.basename(filePath);

        // ── Stage 1: Parsing ───────────────────────────────────────────────
        onProgress('Parsing');
        console.log(`[Indexing] Parsing ${sourceName}`);

        let loader;
        if (mimeType === 'application/pdf') {
            loader = new PDFLoader(filePath);
        } else if (mimeType === 'text/csv') {
            loader = new CSVLoader(filePath);
        } else {
            throw new Error('UNSUPPORTED_FORMAT: Only PDF and CSV files are supported.');
        }

        let rawDocs;
        try {
            rawDocs = await loader.load();
        } catch (e) {
            throw new Error(`PARSE_ERROR: Failed to parse document. It may be corrupted, password-protected, or a scanned image PDF. Details: ${e.message}`);
        }

        if (!rawDocs || rawDocs.length === 0) {
            throw new Error('EMPTY_DOCUMENT: The uploaded document contains no extractable text.');
        }

        // ── Stage 2: Chunking ──────────────────────────────────────────────
        onProgress('Chunking');
        console.log(`[Indexing] Chunking ${rawDocs.length} pages`);

        // Semantic-aware splitter: prefer paragraph/sentence boundaries
        const textSplitter = new RecursiveCharacterTextSplitter({
            chunkSize: 800,
            chunkOverlap: 150,
            separators: ['\n\n', '\n', '. ', '! ', '? ', ' ', ''],
        });

        const rawChunks = await textSplitter.splitDocuments(rawDocs);

        if (rawChunks.length === 0) {
            throw new Error('EMPTY_DOCUMENT: Chunking produced no content. The document may be empty or contain only images.');
        }

        // 6.3: Enrich each chunk with structured metadata
        const docs = rawChunks.map((chunk, index) => {
            const pageNum = chunk.metadata?.loc?.pageNumber ?? chunk.metadata?.page ?? (index + 1);
            const section = extractSection(chunk.pageContent, index);
            return {
                pageContent: chunk.pageContent,
                metadata: {
                    chunk_id: `chunk_${index}`,
                    page: pageNum,
                    section: section,
                    source: sourceName,
                    ...chunk.metadata,
                }
            };
        });

        console.log(`[Indexing] Produced ${docs.length} enriched chunks`);

        // ── Stage 3: Build BM25 index ─────────────────────────────────────
        bm25Index = docs.map(doc => ({
            pageContent: doc.pageContent,
            metadata: doc.metadata,
            tokens: tokenize(doc.pageContent),
        }));

        // ── Stage 4: Creating Embeddings ──────────────────────────────────
        onProgress('Creating embeddings');
        console.log(`[Indexing] Generating embeddings`);

        const embeddings = getEmbeddings();

        // Test embedding works before bulk indexing
        try {
            await embeddings.embedQuery('test');
        } catch (e) {
            throw new Error(`EMBEDDING_ERROR: Failed to connect to HuggingFace embeddings API. Check HUGGINGFACEHUB_API_KEY. Details: ${e.message}`);
        }

        // ── Stage 5: Saving to Vector DB ──────────────────────────────────
        onProgress('Saving to vector DB');
        console.log(`[Indexing] Uploading to Qdrant`);

        try {
            vectorStore = await QdrantVectorStore.fromDocuments(docs, embeddings, {
                url: process.env.QDRANT_URL,
                apiKey: process.env.QDRANT_API_KEY,
                collectionName: COLLECTION_NAME,
            });
        } catch (e) {
            throw new Error(`VECTOR_DB_ERROR: Failed to save to Qdrant. Check QDRANT_URL and QDRANT_API_KEY. Details: ${e.message}`);
        }

        // ── Stage 6: Complete ──────────────────────────────────────────────
        onProgress('Completed');
        console.log(`[Indexing] Complete — ${docs.length} chunks indexed`);

        // Cleanup uploaded file
        try { fs.unlinkSync(filePath); } catch (_) {}

        return { chunksIndexed: docs.length };

    } catch (error) {
        console.error('[processDocument Error]', error.message);
        try { fs.unlinkSync(filePath); } catch (_) {}
        throw error;
    }
}

// ─── Main: askQuestion ────────────────────────────────────────────────────────

/**
 * Full enhanced RAG pipeline.
 * @returns {{ answer: string, steps: object }} — answer plus pipeline transparency data
 */
export async function askQuestion(userQuery) {
    const steps = {
        originalQuery: userQuery,
        rewrittenQuery: null,
        multiQueries: [],
        judgeResults: [],
        relevantChunksCount: 0,
        correctiveRetries: 0,
        retrialQuery: null,
    };

    try {
        // ── 6.1 Query Rewriting ────────────────────────────────────────────
        console.log(`[RAG] Original query: "${userQuery}"`);
        const rewrittenQuery = await rewriteQuery(userQuery);
        steps.rewrittenQuery = rewrittenQuery;
        console.log(`[RAG] Rewritten query: "${rewrittenQuery}"`);

        // ── 6.2 Multi-Query Generation ────────────────────────────────────
        const multiQueries = await generateMultiQueries(rewrittenQuery);
        steps.multiQueries = multiQueries;
        console.log(`[RAG] Multi-queries: ${multiQueries.join(' | ')}`);

        // ── 6.4 + 6.5 + 6.6 Hybrid Retrieval + Judge + Corrective Loop ───
        const { relevantChunks, judgeResults, retrialQuery } = await retrieveAndJudge(
            userQuery,
            rewrittenQuery,
            multiQueries
        );

        steps.judgeResults = judgeResults.map(r => ({
            verdict: r.verdict,
            preview: r.chunk.pageContent.slice(0, 100) + '…',
            source: r.chunk.metadata?.source,
            page: r.chunk.metadata?.page,
        }));
        steps.relevantChunksCount = relevantChunks.length;
        steps.retrialQuery = retrialQuery;

        console.log(`[RAG] ${relevantChunks.length} relevant chunks after judging`);

        // ── 6.7 Hallucination-Prevented Final Generation ──────────────────
        const llm = getLLM();

        // 6.7: Strict grounding prompt — must answer only from context
        const template = `You are an intelligent AI assistant. Answer the user's question based ONLY on the provided context from their uploaded documents.

Rules (strictly follow):
1. Only use information explicitly present in the context below.
2. Do NOT use any outside knowledge or training data.
3. If the answer cannot be found in the context, respond with exactly: "I could not find this information in the uploaded documents."
4. Be clear, concise, and helpful. Cite which part of the document supports your answer when possible.
5. Do NOT mention "context", "chunks", or system internals in your reply.

Context:
{context}

User Question: {question}

Answer:`;

        const promptTemplate = PromptTemplate.fromTemplate(template);

        let context;
        if (relevantChunks.length === 0) {
            // No relevant chunks at all — return graceful fallback
            return {
                answer: "I could not find this information in the uploaded documents.",
                steps
            };
        } else {
            context = formatDocsAsContext(relevantChunks);
        }

        const chain = promptTemplate.pipe(llm).pipe(new StringOutputParser());
        const answer = await chain.invoke({ context, question: rewrittenQuery });

        return { answer: answer.trim(), steps };

    } catch (error) {
        console.error('[askQuestion Error]', error.message);
        throw error;
    }
}
