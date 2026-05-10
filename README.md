# Google NotebookLM RAG Clone

A full RAG (Retrieval-Augmented Generation) pipeline application that allows users to upload PDF or CSV documents and have a conversational Q&A with the file.

## Tech Stack
- **Backend**: Node.js, Express
- **RAG Pipeline**: LangChain JS
- **Embeddings**: Hugging Face (`@langchain/community/embeddings/hf`)
- **Vector Database**: Qdrant Cloud (`@langchain/qdrant`)
- **LLM**: OpenRouter (`gpt-4o-mini`)
- **Frontend**: Vanilla HTML/CSS/JS (designed for immediate Render deployment)

## How It Works
1. **Upload**: The user uploads a document (PDF/CSV) via the frontend.
2. **Ingestion & Chunking**: The backend uses LangChain loaders and a `RecursiveCharacterTextSplitter` to process the document into manageable chunks.
3. **Embedding**: Chunks are embedded using Hugging Face's inference API.
4. **Storage**: Vectors are pushed to a collection in Qdrant Cloud.
5. **Retrieval & Chat**: User queries are routed through OpenRouter's `gpt-4o-mini` with a strict system prompt to ensure answers are entirely grounded in the provided document context.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create a `.env` file based on `.env.example`:
   ```bash
   cp .env.example .env
   ```

3. Fill in your API keys in the `.env` file:
   - `OPENROUTER_API_KEY`
   - `HUGGINGFACEHUB_API_KEY`
   - `QDRANT_URL`
   - `QDRANT_API_KEY`

4. Start the server:
   ```bash
   npm start
   ```

5. Open your browser to `http://localhost:3000`.

## Deployment to Render
This application is fully pre-configured to be deployed on Render as a Web Service. 
Simply connect this repository to Render, ensure the build command is `npm install`, the start command is `npm start`, and configure your environment variables in the Render dashboard. No persistent disk is required as the application dynamically manages and cleans up the temporary `uploads/` folder!
