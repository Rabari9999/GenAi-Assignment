import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { processDocument, askQuestion } from './rag.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT || 3000;

// ─── Multer Setup ──────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'uploads/'),
    filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname),
});

const upload = multer({
    storage,
    limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf' || file.mimetype === 'text/csv') {
            cb(null, true);
        } else {
            cb(new Error('UNSUPPORTED_FORMAT: Only PDF and CSV files are allowed.'));
        }
    },
});

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── In-memory SSE clients map (for upload progress streaming) ────────────────
// Map<uploadId, res>
const sseClients = new Map();

// ─── Upload Status SSE Endpoint ───────────────────────────────────────────────
// The frontend connects here to receive live indexing progress events.
app.get('/api/upload-status/:uploadId', (req, res) => {
    const { uploadId } = req.params;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.set(uploadId, res);

    req.on('close', () => {
        sseClients.delete(uploadId);
    });
});

function sendSSE(uploadId, data) {
    const client = sseClients.get(uploadId);
    if (client) {
        client.write(`data: ${JSON.stringify(data)}\n\n`);
    }
}

// ─── Upload Endpoint ──────────────────────────────────────────────────────────
app.post('/api/upload', upload.single('document'), async (req, res) => {
    // 6.9 Error: no file
    if (!req.file) {
        return res.status(400).json({
            error: 'No file uploaded.',
            code: 'NO_FILE',
        });
    }

    const uploadId = req.body.uploadId || ('upload-' + Date.now());
    const filePath = req.file.path;
    const mimeType = req.file.mimetype;

    // Respond immediately with the uploadId so frontend can open SSE
    res.json({ uploadId, message: 'Upload received. Processing started.' });

    // Define progress stages (PRD 6.8)
    const stages = ['Uploading', 'Parsing', 'Chunking', 'Creating embeddings', 'Saving to vector DB', 'Completed'];

    // Send initial stage
    sendSSE(uploadId, { stage: 'Uploading', stageIndex: 0, total: stages.length });

    const onProgress = (stage) => {
        const stageIndex = stages.indexOf(stage);
        sendSSE(uploadId, { stage, stageIndex: stageIndex >= 0 ? stageIndex : 1, total: stages.length });
    };

    try {
        const result = await processDocument(filePath, mimeType, onProgress);
        sendSSE(uploadId, {
            stage: 'Completed',
            stageIndex: stages.length - 1,
            total: stages.length,
            done: true,
            chunksIndexed: result.chunksIndexed,
        });
    } catch (error) {
        console.error('[Upload Error]', error.message);
        sendSSE(uploadId, {
            stage: 'Error',
            done: true,
            error: formatError(error.message),
        });
    } finally {
        // Close SSE connection after a short delay
        setTimeout(() => {
            const client = sseClients.get(uploadId);
            if (client) {
                client.end();
                sseClients.delete(uploadId);
            }
        }, 1000);
    }
});

// ─── Chat Endpoint ────────────────────────────────────────────────────────────
app.post('/api/chat', async (req, res) => {
    const { query } = req.body;

    if (!query || query.trim().length === 0) {
        return res.status(400).json({ error: 'Query is required.', code: 'NO_QUERY' });
    }

    try {
        const { answer, steps } = await askQuestion(query.trim());
        res.json({ answer, steps });
    } catch (error) {
        console.error('[Chat Error]', error.message);
        res.status(500).json({
            error: formatError(error.message),
            code: extractErrorCode(error.message),
        });
    }
});

// ─── Error formatting helpers ─────────────────────────────────────────────────
function formatError(message) {
    if (message.startsWith('UNSUPPORTED_FORMAT:')) return message.replace('UNSUPPORTED_FORMAT: ', '');
    if (message.startsWith('EMPTY_DOCUMENT:')) return message.replace('EMPTY_DOCUMENT: ', '');
    if (message.startsWith('PARSE_ERROR:')) return message.replace('PARSE_ERROR: ', '');
    if (message.startsWith('EMBEDDING_ERROR:')) return 'Embedding service unavailable. Please check your HuggingFace API key.';
    if (message.startsWith('VECTOR_DB_ERROR:')) return 'Vector database unavailable. Please check your Qdrant credentials.';
    return 'An unexpected error occurred. Please ensure all API keys in .env are correct.';
}

function extractErrorCode(message) {
    const match = message.match(/^([A-Z_]+):/);
    return match ? match[1] : 'UNKNOWN_ERROR';
}

// ─── Start Server ─────────────────────────────────────────────────────────────
app.listen(port, () => {
    console.log(`\n🚀 Enhanced RAG Server running on http://localhost:${port}`);
    console.log(`   Open your browser to http://localhost:${port} to start chatting\n`);
});
