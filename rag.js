import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { CSVLoader } from "@langchain/community/document_loaders/fs/csv";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { HuggingFaceInferenceEmbeddings } from "@langchain/community/embeddings/hf";
import { QdrantVectorStore } from "@langchain/qdrant";
import { ChatOpenAI } from "@langchain/openai";
import { PromptTemplate } from "@langchain/core/prompts";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { RunnableSequence } from "@langchain/core/runnables";
import fs from 'fs';

const formatDocumentsAsString = (documents) => documents.map((doc) => doc.pageContent).join("\n\n");

// Global variable for our vector store to persist across queries
let vectorStore = null;

// The collection name we will use in Qdrant
const COLLECTION_NAME = "notebooklm-clone-collection";

export async function processDocument(filePath, mimeType) {
    try {
        console.log(`Starting ingestion for ${filePath}`);
        let loader;
        
        // 1. Ingestion: Choose the correct loader based on file type
        if (mimeType === 'application/pdf') {
            loader = new PDFLoader(filePath);
        } else if (mimeType === 'text/csv') {
            loader = new CSVLoader(filePath);
        } else {
            throw new Error("Unsupported file type");
        }

        const rawDocs = await loader.load();
        
        // 2. Chunking: Split the document into smaller pieces
        const textSplitter = new RecursiveCharacterTextSplitter({
            chunkSize: 1000,
            chunkOverlap: 200,
        });
        const docs = await textSplitter.splitDocuments(rawDocs);
        console.log(`Split document into ${docs.length} chunks`);

        // 3. Embeddings: Setup Hugging Face embeddings
        // Make sure HUGGINGFACEHUB_API_KEY is in your .env
        const embeddings = new HuggingFaceInferenceEmbeddings({
            apiKey: process.env.HUGGINGFACEHUB_API_KEY,
        });

        // 4. Vector Database: Store embeddings in Qdrant Cloud
        // Qdrant connection needs QDRANT_URL and QDRANT_API_KEY
        console.log("Indexing into Qdrant...");
        vectorStore = await QdrantVectorStore.fromDocuments(docs, embeddings, {
            url: process.env.QDRANT_URL,
            apiKey: process.env.QDRANT_API_KEY,
            collectionName: COLLECTION_NAME,
        });
        
        console.log("Indexing Complete");
        
        // Cleanup the uploaded file from local storage after indexing
        fs.unlinkSync(filePath);
        return true;
    } catch (error) {
        console.error("Error in processDocument:", error);
        throw error;
    }
}

export async function askQuestion(userQuery) {
    try {
        if (!vectorStore) {
            // If the server restarted, we can try to connect to the existing collection
            const embeddings = new HuggingFaceInferenceEmbeddings({
                apiKey: process.env.HUGGINGFACEHUB_API_KEY,
            });
            
            vectorStore = await QdrantVectorStore.fromExistingCollection(embeddings, {
                url: process.env.QDRANT_URL,
                apiKey: process.env.QDRANT_API_KEY,
                collectionName: COLLECTION_NAME,
            });
        }

        // 5. Retrieval: Fetch relevant chunks
        const retriever = vectorStore.asRetriever({
            k: 4 // Get top 4 chunks
        });

        // 6. Generation: Setup LLM (OpenRouter using ChatOpenAI)
        // Requires OPENROUTER_API_KEY
        const llm = new ChatOpenAI({
            modelName: "gpt-4o-mini", // User requested 'gpt 40 min model' -> gpt-4o-mini
            temperature: 0, // Keep answers factual and grounded
            apiKey: process.env.OPENROUTER_API_KEY,
            configuration: {
                baseURL: "https://openrouter.ai/api/v1",
                defaultHeaders: {
                    "HTTP-Referer": "http://localhost:3000", 
                    "X-Title": "NotebookLM Clone",
                }
            }
        });

        // Prompt designed strictly to ground the AI in the provided context
        const template = `You are a helpful and intelligent AI Assistant designed to answer questions based ONLY on the provided context. 
Your goal is to sound human, natural, and friendly, but strictly grounded in the document.

Rules:
- ONLY answer based on the available context below.
- Do not use outside knowledge.
- If the answer is not contained within the context, politely state that you cannot find the answer in the uploaded document.
- Do not mention the "context" or "provided text" in your response. Just answer directly and naturally.

Context:
{context}

Question: {question}

Answer:`;

        const promptTemplate = PromptTemplate.fromTemplate(template);

        // Chain components together
        const chain = RunnableSequence.from([
            {
                context: retriever.pipe(formatDocumentsAsString),
                question: (input) => input,
            },
            promptTemplate,
            llm,
            new StringOutputParser(),
        ]);

        console.log(`Generating answer for query: "${userQuery}"`);
        const result = await chain.invoke(userQuery);
        return result;

    } catch (error) {
        console.error("Error in askQuestion:", error);
        throw error;
    }
}
