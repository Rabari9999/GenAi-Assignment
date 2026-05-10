document.addEventListener('DOMContentLoaded', () => {
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('fileInput');
    const uploadStatus = document.getElementById('uploadStatus');
    const fileList = document.getElementById('fileList');
    
    const messageInput = document.getElementById('messageInput');
    const sendBtn = document.getElementById('sendBtn');
    const chatForm = document.getElementById('chatForm');
    const chatMessages = document.getElementById('chatMessages');
    
    const connectionDot = document.getElementById('connectionDot');
    const connectionText = document.getElementById('connectionText');

    let isReady = false;

    // --- File Upload Logic ---
    
    dropzone.addEventListener('click', () => fileInput.click());

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = 'var(--primary)';
        dropzone.style.background = '#eff6ff';
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.style.borderColor = 'var(--border)';
        dropzone.style.background = '#f8fafc';
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = 'var(--border)';
        dropzone.style.background = '#f8fafc';
        
        if (e.dataTransfer.files.length) {
            handleFileUpload(e.dataTransfer.files[0]);
        }
    });

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length) {
            handleFileUpload(e.target.files[0]);
        }
    });

    async function handleFileUpload(file) {
        if (file.type !== 'application/pdf' && file.type !== 'text/csv') {
            alert('Please upload a PDF or CSV file.');
            return;
        }

        uploadStatus.classList.remove('hidden');
        
        const formData = new FormData();
        formData.append('document', file);

        try {
            const response = await fetch('/api/upload', {
                method: 'POST',
                body: formData
            });

            const data = await response.json();

            if (response.ok) {
                // Update UI
                fileList.innerHTML = `
                    <div class="file-item">
                        <i class='bx bxs-file-${file.type === 'application/pdf' ? 'pdf' : 'blank'}'></i>
                        <span>${file.name}</span>
                    </div>
                `;
                
                isReady = true;
                enableChat();
                addMessage('system', 'Document processed successfully. You can now ask questions about it.');
            } else {
                throw new Error(data.error || 'Upload failed');
            }
        } catch (error) {
            alert(`Error: ${error.message}`);
        } finally {
            uploadStatus.classList.add('hidden');
            fileInput.value = ''; // Reset
        }
    }

    function enableChat() {
        messageInput.disabled = false;
        sendBtn.disabled = false;
        connectionDot.className = 'dot online';
        connectionText.textContent = 'Ready to Chat';
        messageInput.focus();
    }

    // --- Chat Logic ---

    chatForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isReady) return;
        
        const text = messageInput.value.trim();
        if (!text) return;

        addMessage('user', text);
        messageInput.value = '';
        messageInput.disabled = true;
        sendBtn.disabled = true;

        const loadingId = addLoadingMessage();

        try {
            const response = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: text })
            });

            const data = await response.json();
            removeMessage(loadingId);

            if (response.ok) {
                addMessage('bot', data.answer);
            } else {
                addMessage('system', `Error: ${data.error}`);
            }
        } catch (error) {
            removeMessage(loadingId);
            addMessage('system', 'Failed to communicate with the server.');
        } finally {
            messageInput.disabled = false;
            sendBtn.disabled = false;
            messageInput.focus();
        }
    });

    function addMessage(role, text) {
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${role}`;
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        
        // Simple line break formatting
        contentDiv.innerHTML = text.replace(/\n/g, '<br>');
        
        msgDiv.appendChild(contentDiv);
        chatMessages.appendChild(msgDiv);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    function addLoadingMessage() {
        const id = 'loading-' + Date.now();
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message bot';
        msgDiv.id = id;
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content loading-dots';
        contentDiv.innerHTML = '<span>.</span><span>.</span><span>.</span>';
        
        msgDiv.appendChild(contentDiv);
        chatMessages.appendChild(msgDiv);
        chatMessages.scrollTop = chatMessages.scrollHeight;
        
        return id;
    }

    function removeMessage(id) {
        const msg = document.getElementById(id);
        if (msg) {
            msg.remove();
        }
    }
});
