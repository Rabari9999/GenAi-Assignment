document.addEventListener('DOMContentLoaded', () => {

    // ─── Element refs ──────────────────────────────────────────────────────────
    const dropzone         = document.getElementById('dropzone');
    const fileInput        = document.getElementById('fileInput');
    const indexingPanel    = document.getElementById('indexingPanel');
    const indexingStageLabel = document.getElementById('indexingStageLabel');
    const fileList         = document.getElementById('fileList');
    const messageInput     = document.getElementById('messageInput');
    const sendBtn          = document.getElementById('sendBtn');
    const chatForm         = document.getElementById('chatForm');
    const chatMessages     = document.getElementById('chatMessages');
    const connectionDot    = document.getElementById('connectionDot');
    const connectionText   = document.getElementById('connectionText');
    const rewriteIndicator = document.getElementById('rewriteIndicator');
    const rewriteText      = document.getElementById('rewriteText');

    let isReady = false;

    // ─── Indexing steps config (matches server-side stages) ──────────────────
    const STAGES = [
        'Uploading',
        'Parsing',
        'Chunking',
        'Creating embeddings',
        'Saving to vector DB',
        'Completed',
    ];

    // ─── Dropzone interactions ────────────────────────────────────────────────
    dropzone.addEventListener('click', () => fileInput.click());

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('drag-over');
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('drag-over');
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('drag-over');
        if (e.dataTransfer.files.length) {
            handleFileUpload(e.dataTransfer.files[0]);
        }
    });

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length) handleFileUpload(e.target.files[0]);
    });

    // ─── Step progress helpers ────────────────────────────────────────────────

    function resetSteps() {
        STAGES.forEach((_, i) => {
            const el = document.getElementById(`step-${i}`);
            if (el) {
                el.className = 'step';
            }
        });
    }

    function setStepActive(index) {
        for (let i = 0; i < index; i++) {
            const el = document.getElementById(`step-${i}`);
            if (el) el.className = 'step done';
        }
        const el = document.getElementById(`step-${index}`);
        if (el) el.className = 'step active';
    }

    function setAllDone() {
        STAGES.forEach((_, i) => {
            const el = document.getElementById(`step-${i}`);
            if (el) el.className = 'step done';
        });
    }

    function setAllError() {
        STAGES.forEach((_, i) => {
            const el = document.getElementById(`step-${i}`);
            if (el) {
                if (el.classList.contains('active') || el.classList.contains('done')) {
                    el.className = 'step error';
                }
            }
        });
    }

    // ─── File Upload Handler ──────────────────────────────────────────────────

    async function handleFileUpload(file) {
        if (file.type !== 'application/pdf' && file.type !== 'text/csv') {
            showError('Only PDF and CSV files are supported.');
            return;
        }

        // Show indexing panel
        indexingPanel.classList.remove('hidden');
        indexingStageLabel.textContent = 'Uploading…';
        resetSteps();
        setStepActive(0);
        dropzone.style.pointerEvents = 'none';
        dropzone.style.opacity = '0.5';

        // Generate a unique uploadId for SSE correlation
        const uploadId = 'upload-' + Date.now();

        // Open SSE connection for progress events BEFORE sending upload
        const sse = new EventSource(`/api/upload-status/${uploadId}`);

        sse.onmessage = (event) => {
            const data = JSON.parse(event.data);
            const { stage, stageIndex, done, error, chunksIndexed } = data;

            if (error) {
                // Error during indexing
                setAllError();
                indexingStageLabel.textContent = 'Error';
                addSystemMessage(`❌ Upload failed: ${error}`, true);
                sse.close();
                resetUploadUI();
                return;
            }

            // Update label and stepper
            indexingStageLabel.textContent = stage + (done ? '' : '…');
            if (typeof stageIndex === 'number') {
                setStepActive(stageIndex);
            }

            if (done && stage === 'Completed') {
                setAllDone();
                indexingStageLabel.textContent = 'Indexing complete!';
                sse.close();

                // Update file list
                const isPDF = file.type === 'application/pdf';
                fileList.innerHTML = `
                    <div class="file-item">
                        <i class='bx bxs-file-${isPDF ? 'pdf' : 'blank'}'></i>
                        <span class="file-name" title="${file.name}">${file.name}</span>
                        ${chunksIndexed ? `<span class="file-chunks">${chunksIndexed} chunks</span>` : ''}
                    </div>
                `;

                setTimeout(() => {
                    indexingPanel.classList.add('hidden');
                    isReady = true;
                    enableChat();
                    addSystemMessage('✅ Document indexed successfully. You can now ask questions about it.');
                }, 1200);

                resetUploadUI();
            }
        };

        sse.onerror = () => {
            sse.close();
            // If SSE fails, fall back to no-progress-bar approach
        };

        // Now send the actual upload request (with uploadId in body)
        const formData = new FormData();
        formData.append('document', file);
        formData.append('uploadId', uploadId);

        try {
            const response = await fetch('/api/upload', {
                method: 'POST',
                body: formData,
            });

            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || 'Upload request failed');
            }
        } catch (err) {
            sse.close();
            setAllError();
            indexingStageLabel.textContent = 'Error';
            addSystemMessage(`❌ ${err.message}`, true);
            resetUploadUI();
        }
    }

    function resetUploadUI() {
        dropzone.style.pointerEvents = '';
        dropzone.style.opacity = '';
        fileInput.value = '';
    }

    // ─── Chat helpers ─────────────────────────────────────────────────────────

    function enableChat() {
        messageInput.disabled = false;
        sendBtn.disabled = false;
        connectionDot.className = 'dot online';
        connectionText.textContent = 'Ready to Chat';
        messageInput.focus();
    }

    function addSystemMessage(text, isError = false) {
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${isError ? 'error' : 'system'}`;
        const avatar = document.createElement('div');
        avatar.className = 'message-avatar';
        avatar.innerHTML = isError ? `<i class='bx bx-error-alt'></i>` : `<i class='bx bx-info-circle'></i>`;
        const body = document.createElement('div');
        body.className = 'message-body';
        const content = document.createElement('div');
        content.className = 'message-content';
        content.innerHTML = text.replace(/\n/g, '<br>');
        body.appendChild(content);
        msgDiv.appendChild(avatar);
        msgDiv.appendChild(body);
        chatMessages.appendChild(msgDiv);
        scrollToBottom();
    }

    function showError(msg) {
        addSystemMessage(`❌ ${msg}`, true);
    }

    function addUserMessage(text) {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message user';
        const avatar = document.createElement('div');
        avatar.className = 'message-avatar';
        avatar.innerHTML = `<i class='bx bx-user'></i>`;
        const body = document.createElement('div');
        body.className = 'message-body';
        const content = document.createElement('div');
        content.className = 'message-content';
        content.innerHTML = escapeHtml(text).replace(/\n/g, '<br>');
        body.appendChild(content);
        msgDiv.appendChild(body);
        msgDiv.appendChild(avatar);
        chatMessages.appendChild(msgDiv);
        scrollToBottom();
    }

    function addBotMessage(text, steps) {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message bot';

        const avatar = document.createElement('div');
        avatar.className = 'message-avatar';
        avatar.innerHTML = `<i class='bx bx-atom'></i>`;

        const body = document.createElement('div');
        body.className = 'message-body';

        const content = document.createElement('div');
        content.className = 'message-content';
        content.innerHTML = escapeHtml(text).replace(/\n/g, '<br>');
        body.appendChild(content);

        // Pipeline Transparency Accordion (PRD 6.5, 6.1, 6.2)
        if (steps) {
            const accordion = buildPipelineAccordion(steps);
            body.appendChild(accordion);
        }

        msgDiv.appendChild(avatar);
        msgDiv.appendChild(body);
        chatMessages.appendChild(msgDiv);
        scrollToBottom();
    }

    function buildPipelineAccordion(steps) {
        const wrapper = document.createElement('div');
        wrapper.className = 'pipeline-accordion';

        // Header (toggle button)
        const header = document.createElement('div');
        header.className = 'pipeline-accordion-header';
        header.innerHTML = `
            <i class='bx bx-git-branch'></i>
            <span>How did I find this?</span>
            <i class='bx bx-chevron-down toggle-icon' style="margin-left:auto"></i>
        `;

        // Body
        const body = document.createElement('div');
        body.className = 'pipeline-accordion-body';

        // 6.1 Rewritten query
        if (steps.rewrittenQuery && steps.rewrittenQuery !== steps.originalQuery) {
            body.appendChild(paRow('Rewritten Query', `<span class="pa-tag query"><i class='bx bx-edit-alt'></i>${escapeHtml(steps.rewrittenQuery)}</span>`));
        }

        // 6.2 Multi-queries
        if (steps.multiQueries && steps.multiQueries.length > 1) {
            const tags = steps.multiQueries
                .map(q => `<span class="pa-tag query">${escapeHtml(q)}</span>`)
                .join('');
            body.appendChild(paRow('Search Variants Used', tags));
        }

        // 6.5 Judge results
        if (steps.judgeResults && steps.judgeResults.length > 0) {
            const relCount = steps.judgeResults.filter(r => r.verdict === 'RELEVANT').length;
            const irrCount = steps.judgeResults.filter(r => r.verdict === 'IRRELEVANT').length;
            body.appendChild(paRow(
                'LLM Judge Verdicts',
                `<span class="pa-tag relevant">✔ ${relCount} Relevant</span>` +
                (irrCount > 0 ? `<span class="pa-tag irrelevant">✘ ${irrCount} Filtered</span>` : '')
            ));
        }

        // 6.6 Corrective retries
        if (steps.retrialQuery) {
            body.appendChild(paRow('Corrective Retrieval', `<span class="pa-tag irrelevant">⟳ Query rewritten and re-retrieved</span>`));
        }

        wrapper.appendChild(header);
        wrapper.appendChild(body);

        // Toggle logic
        header.addEventListener('click', () => {
            const isOpen = body.classList.contains('open');
            body.classList.toggle('open', !isOpen);
            header.classList.toggle('open', !isOpen);
        });

        return wrapper;
    }

    function paRow(label, valueHtml) {
        const row = document.createElement('div');
        row.className = 'pa-row';
        row.innerHTML = `<span class="pa-label">${label}</span><span class="pa-value">${valueHtml}</span>`;
        return row;
    }

    function addLoadingMessage() {
        const id = 'loading-' + Date.now();
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message bot';
        msgDiv.id = id;
        const avatar = document.createElement('div');
        avatar.className = 'message-avatar';
        avatar.innerHTML = `<i class='bx bx-atom'></i>`;
        const body = document.createElement('div');
        body.className = 'message-body';
        const content = document.createElement('div');
        content.className = 'message-content loading-dots';
        content.innerHTML = '<span></span><span></span><span></span>';
        body.appendChild(content);
        msgDiv.appendChild(avatar);
        msgDiv.appendChild(body);
        chatMessages.appendChild(msgDiv);
        scrollToBottom();
        return id;
    }

    function removeMessage(id) {
        const el = document.getElementById(id);
        if (el) el.remove();
    }

    function scrollToBottom() {
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ─── Chat form submit ─────────────────────────────────────────────────────

    chatForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isReady) return;

        const text = messageInput.value.trim();
        if (!text) return;

        // Show user message
        addUserMessage(text);
        messageInput.value = '';
        messageInput.disabled = true;
        sendBtn.disabled = true;
        connectionDot.className = 'dot thinking';
        connectionText.textContent = 'Thinking…';

        // Show rewrite indicator
        rewriteIndicator.classList.remove('hidden');
        rewriteText.textContent = 'Rewriting query…';

        const loadingId = addLoadingMessage();

        try {
            const response = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: text }),
            });

            const data = await response.json();
            removeMessage(loadingId);

            if (response.ok) {
                // Update rewrite indicator with result
                if (data.steps?.rewrittenQuery && data.steps.rewrittenQuery !== text) {
                    rewriteText.textContent = `Searched as: "${data.steps.rewrittenQuery}"`;
                } else {
                    rewriteText.textContent = 'Query processed';
                }

                addBotMessage(data.answer, data.steps);
            } else {
                rewriteIndicator.classList.add('hidden');
                addSystemMessage(`❌ ${data.error || 'Failed to get answer.'}`, true);
            }
        } catch (err) {
            removeMessage(loadingId);
            rewriteIndicator.classList.add('hidden');
            addSystemMessage('❌ Could not reach the server. Please try again.', true);
        } finally {
            messageInput.disabled = !isReady;
            sendBtn.disabled = !isReady;
            connectionDot.className = isReady ? 'dot online' : 'dot offline';
            connectionText.textContent = isReady ? 'Ready to Chat' : 'Awaiting Sources';
            if (isReady) messageInput.focus();

            // Hide rewrite indicator after delay
            setTimeout(() => {
                rewriteIndicator.classList.add('hidden');
            }, 4000);
        }
    });

});
