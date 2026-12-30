"use strict";

// =========================================================
// BEYOND — CHAT INTERFACE
// =========================================================

const form = document.getElementById("chat-form");
const input = document.getElementById("message");
const chat = document.getElementById("chat");
const sendButton = document.getElementById("send-button");
const welcome = document.getElementById("welcome");

const sidebar = document.querySelector(".sidebar");
const main = document.querySelector(".main");
const sidebarToggle = document.getElementById("sidebar-toggle");
const sidebarBackdrop = document.getElementById("sidebar-backdrop");
const newChat = document.getElementById("new-chat");
const attachImageButton = document.getElementById("attach-image");
const composerMenu = document.getElementById("composer-menu");
const documentFileInput = document.getElementById("document-file");
let selectedDocument = null;
const imageGenerationModeButton = document.getElementById("menu-create-image");
const imageModeNote = document.getElementById("image-mode-note");
const imageFileInput = document.getElementById("image-file");
const imagePreview = document.getElementById("image-preview");
const imagePreviewThumbnail = document.getElementById("image-preview-thumbnail");
const imageFileName = document.getElementById("image-file-name");
const removeImageButton = document.getElementById("remove-image");
const imageError = document.getElementById("image-error");
const pinnedChatList = document.getElementById("pinned-chats");
const recentChatList = document.getElementById("recent-chats");
const chatContextMenu = document.getElementById("chat-context-menu");
const CHAT_STORAGE_KEY = "beyond-chat-list-v1";
const CHAT_ID_PATTERN = /^[a-f0-9]{32}$/;
const IMAGE_DB_NAME = "beyond-chat-images";
let imageDatabasePromise;

function openImageDatabase() {
    if (!imageDatabasePromise) {
        imageDatabasePromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(IMAGE_DB_NAME, 1);
            request.onupgradeneeded = () => request.result.createObjectStore("images");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error("Image storage is unavailable."));
        });
    }
    return imageDatabasePromise;
}

async function imageStoreOperation(mode, operation) {
    const database = await openImageDatabase();
    return new Promise((resolve, reject) => {
        const transaction = database.transaction("images", mode);
        const request = operation(transaction.objectStore("images"));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || new Error("Image storage was interrupted."));
    });
}

async function saveGeneratedImage(imageData) {
    const id = createChatId();
    const bytes = Uint8Array.from(atob(imageData.image), (character) => character.charCodeAt(0));
    const blob = new Blob([bytes], { type: imageData.mime_type });
    await imageStoreOperation("readwrite", (store) => store.put(blob, id));
    return id;
}

async function saveUploadedImage(file) {
    const id = createChatId();
    await imageStoreOperation("readwrite", (store) => store.put(file, id));
    return id;
}

function removeStoredImage(id) {
    if (!id) return;
    imageStoreOperation("readwrite", (store) => store.delete(id))
        .catch((error) => console.warn("Beyond could not remove a stored image:", error));
}

const initialChatState = loadChatState();
let savedChats = initialChatState.chats;
let activeChatId = initialChatState.activeChatId;
if (!savedChats.some((savedChat) => savedChat.id === activeChatId)) activeChatId = null;

let waiting = false;
let activeController = null;
let selectedImage = null;
let imagePreviewUrl = null;
let imageGenerationMode = false;
const displayedImageUrls = new Set();
const serviceErrorMessage = "Sorry, but we are currently experiencing a few errors in our code. We are working to resolve them promptly. We apologize for the inconvenience.";


// =========================================================
// MESSAGE CREATION
// =========================================================

function appendPlainLinkedText(element, text) {
    const pattern = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"\[\]]+/gi;
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
        fragment.append(document.createTextNode(text.slice(offset, match.index)));
        const raw = match[2] || match[0];
        let url = raw.replace(/[.,!?;:]+$/, "");
        while (url.endsWith(")") && (url.match(/\)/g) || []).length > (url.match(/\(/g) || []).length) {
            url = url.slice(0, -1);
        }
        try {
            const parsed = new URL(url);
            if (!["https:", "http:"].includes(parsed.protocol)) throw new Error("Unsupported link");
            const link = document.createElement("a");
            link.href = parsed.href;
            link.textContent = match[1] || url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            fragment.append(link, document.createTextNode(raw.slice(url.length)));
        } catch (error) {
            fragment.append(document.createTextNode(match[0]));
        }
        offset = match.index + match[0].length;
    }
    fragment.append(document.createTextNode(text.slice(offset)));
    element.append(fragment);
}

function appendLinkedText(element, text) {
    const math = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\w$])\$([^$\n]+?)\$(?!\d)/g;
    let offset = 0;
    for (const match of text.matchAll(math)) {
        appendPlainLinkedText(element, text.slice(offset, match.index));
        const formula = match[1] || match[2] || match[3] || match[4];
        const display = Boolean(match[1] || match[2]);
        const node = document.createElement(display ? "div" : "span");
        if (window.katex) {
            try {
                window.katex.render(formula, node, { displayMode: display, throwOnError: true, trust: false, maxExpand: 1000 });
            } catch (error) {
                node.textContent = match[0];
            }
        } else node.textContent = match[0];
        element.append(node);
        offset = match.index + match[0].length;
    }
    appendPlainLinkedText(element, text.slice(offset));
}

function appendFormattedText(element, text) {
    const tokens = /(`[^`\n]+`|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+\$|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~\n]+~~)/g;
    let offset = 0;
    for (const match of text.matchAll(tokens)) {
        appendLinkedText(element, text.slice(offset, match.index));
        const token = match[0];
        if (token.startsWith("$") || token.startsWith("\\(" ) || token.startsWith("\\[")) {
            appendLinkedText(element, token);
            offset = match.index + token.length;
            continue;
        }
        const delimiter = token.startsWith("**") || token.startsWith("__") || token.startsWith("~~") ? 2 : 1;
        const tag = token.startsWith("`") ? "code" : token.startsWith("~~") ? "del" : delimiter === 2 ? "strong" : "em";
        const node = document.createElement(tag);
        const content = token.slice(delimiter, -delimiter);
        if (tag === "code") node.textContent = content;
        else appendLinkedText(node, content);
        element.append(node);
        offset = match.index + token.length;
    }
    appendLinkedText(element, text.slice(offset));
}

function renderChatText(element, text) {
    const fragment = document.createDocumentFragment();
    const lines = text.replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, (math) => math.replace(/\n/g, " ")).split("\n");
    let list = null;
    let code = null;
    let codeLines = [];
    for (const line of lines) {
        if (/^\s*```/.test(line)) {
            if (code) {
                code.textContent = codeLines.join("\n");
                code = null;
                codeLines = [];
            } else {
                const pre = document.createElement("pre");
                code = document.createElement("code");
                pre.append(code);
                fragment.append(pre);
            }
            list = null;
            continue;
        }
        if (code) { codeLines.push(line); continue; }
        const item = line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.+)$/);
        if (item) {
            const tag = item[2] ? "OL" : "UL";
            if (!list || list.tagName !== tag) {
                list = document.createElement(tag.toLowerCase());
                if (item[2]) list.start = Number(item[2]);
                fragment.append(list);
            }
            const li = document.createElement("li");
            appendFormattedText(li, item[3]);
            list.append(li);
            continue;
        }
        list = null;
        const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
        const block = document.createElement(heading ? `h${Math.min(heading[1].length + 2, 6)}` : "div");
        if (!line.trim()) block.className = "chat-text-gap";
        else appendFormattedText(block, heading ? heading[2] : line);
        fragment.append(block);
    }
    if (code) code.textContent = codeLines.join("\n");
    element.replaceChildren(fragment);
}

function addMessage(sender, text, type) {
    const message = document.createElement("div");
    message.className = `message ${type}`;

    const senderElement = document.createElement("div");
    senderElement.className = "sender";
    senderElement.textContent = sender;

    const bubble = document.createElement("div");
    bubble.className = "bubble";
    renderChatText(bubble, text);

    message.appendChild(senderElement);
    message.appendChild(bubble);

    chat.appendChild(message);
    scrollToBottom();

    return message;
}

function addUploadedImagePreview(messageElement, imageUrl, name) {
    const image = document.createElement("img");
    image.className = "generated-image uploaded-chat-image";
    image.src = imageUrl;
    image.alt = name ? `Uploaded image: ${name}` : "Uploaded image";
    image.loading = "lazy";
    messageElement.querySelector(".bubble")?.append(image);
}


// =========================================================
// STREAMING MESSAGE
// =========================================================

function createStreamingMessage() {
    const message = document.createElement("div");
    message.className = "message beyond";

    const sender = document.createElement("div");
    sender.className = "sender";
    sender.textContent = "Beyond";

    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = "";

    message.appendChild(sender);
    message.appendChild(bubble);

    chat.appendChild(message);
    scrollToBottom();

    return bubble;
}


// =========================================================
// THINKING INDICATOR
// =========================================================

function showTyping() {
    removeTyping();

    const message = document.createElement("div");
    message.id = "typing-message";
    message.className = "message beyond";

    const sender = document.createElement("div");
    sender.className = "sender";
    sender.textContent = "Beyond";

    const typing = document.createElement("div");
    typing.className = "typing";

    typing.setAttribute("role", "status");
    typing.setAttribute("aria-label", "Beyond is thinking");

    for (let i = 0; i < 3; i++) {
        const dot = document.createElement("span");

        dot.setAttribute("aria-hidden", "true");

        typing.appendChild(dot);
    }

    message.appendChild(sender);
    message.appendChild(typing);

    chat.appendChild(message);
    scrollToBottom();
}


function removeTyping() {
    const existing = document.getElementById("typing-message");

    if (existing) {
        existing.remove();
    }
}


// =========================================================
// UI HELPERS
// =========================================================

function scrollToBottom() {
    chat.scrollTop = chat.scrollHeight;
}


function resizeInput() {
    input.style.height = "auto";

    input.style.height =
        Math.min(input.scrollHeight, 160) + "px";
}


function loadChatState() {
    try {
        const state = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) || "{}");
        const chats = Array.isArray(state.chats) ? state.chats : [];
        return {
            activeChatId: typeof state.activeChatId === "string" ? state.activeChatId : null,
            chats: chats.filter((savedChat) => savedChat && CHAT_ID_PATTERN.test(savedChat.id || ""))
                .map((savedChat) => ({
                    id: savedChat.id,
                    title: typeof savedChat.title === "string" ? savedChat.title.slice(0, 64) : "New chat",
                    pinned: Boolean(savedChat.pinned),
                    updatedAt: Number(savedChat.updatedAt) || 0,
                    messages: Array.isArray(savedChat.messages)
                        ? savedChat.messages.filter((message) => message && ["You", "Beyond"].includes(message.sender)
                            && typeof message.text === "string")
                            .map((message) => ({
                                ...message,
                                imageId: typeof message.imageId === "string" && CHAT_ID_PATTERN.test(message.imageId)
                                    ? message.imageId : null,
                                imagePrompt: typeof message.imagePrompt === "string" ? message.imagePrompt.slice(0, 1000) : "",
                                imageName: typeof message.imageName === "string" ? message.imageName.slice(0, 255) : ""
                            }))
                            .slice(-16)
                        : []
                }))
                .sort((a, b) => b.updatedAt - a.updatedAt)
                .filter((savedChat, index, allChats) => savedChat.pinned || allChats.slice(0, 40).includes(savedChat))
        };
    } catch (error) {
        return { activeChatId: null, chats: [] };
    }
}


function saveChatState() {
    savedChats.sort((a, b) => b.updatedAt - a.updatedAt);
    const pinnedChats = savedChats.filter((savedChat) => savedChat.pinned);
    const recentChats = savedChats.filter((savedChat) => !savedChat.pinned);
    savedChats = [...pinnedChats, ...recentChats.slice(0, Math.max(0, 40 - pinnedChats.length))]
        .sort((a, b) => b.updatedAt - a.updatedAt);
    try {
        localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
            activeChatId,
            chats: savedChats.map((savedChat) => ({
                ...savedChat,
                messages: savedChat.messages.slice(-16).map((message) => ({
                    sender: message.sender,
                    type: message.type,
                    text: message.text.slice(-6000),
                    imageId: message.imageId || null,
                    imagePrompt: message.imagePrompt || "",
                    imageName: message.imageName || ""
                }))
            }))
        }));
    } catch (error) {
        console.warn("Beyond could not save this browser's chat list:", error);
    }
    renderChatLists();
}


function createChatTitle(message) {
    const title = message.replace(/\s+/g, " ").trim();
    return title.length > 36 ? `${title.slice(0, 35)}…` : (title || "New chat");
}


function createChatId() {
    if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    const randomValues = new Uint8Array(16);
    crypto.getRandomValues(randomValues);
    return Array.from(randomValues, (value) => value.toString(16).padStart(2, "0")).join("");
}


function getCurrentChat() {
    return savedChats.find((savedChat) => savedChat.id === activeChatId) || null;
}


function ensureCurrentChat(firstMessage) {
    let savedChat = getCurrentChat();
    if (savedChat) return savedChat;

    savedChat = {
        id: createChatId(),
        title: createChatTitle(firstMessage),
        pinned: false,
        updatedAt: Date.now(),
        messages: []
    };
    activeChatId = savedChat.id;
    savedChats.unshift(savedChat);
    saveChatState();
    return savedChat;
}


function recordChatMessage(chatId, sender, text, type, attachment = {}) {
    const savedChat = savedChats.find((item) => item.id === chatId);
    if (!savedChat) return;
    savedChat.messages.push({ sender, text, type, ...attachment });
    savedChat.messages.splice(0, Math.max(0, savedChat.messages.length - 16))
        .forEach((message) => removeStoredImage(message.imageId));
    savedChat.updatedAt = Date.now();
    saveChatState();
}


function renderConversation() {
    const savedChat = getCurrentChat();
    displayedImageUrls.forEach((url) => URL.revokeObjectURL(url));
    displayedImageUrls.clear();
    chat.replaceChildren();
    if (!savedChat || savedChat.messages.length === 0) {
        if (welcome) chat.appendChild(welcome);
        return;
    }
    if (welcome) welcome.remove();
    savedChat.messages.forEach((message) => {
        if (message.imageId) {
            if (message.sender === "You") restoreUploadedImage(message);
            else restoreGeneratedImage(message.imagePrompt, message.imageId);
        } else {
            addMessage(message.sender, message.text, message.type || (message.sender === "You" ? "user" : "beyond"));
        }
    });
}


function focusChatRow(chatId) {
    const row = document.querySelector(`[data-chat-id="${chatId}"] .chat-open`);
    (row || newChat)?.focus();
}


function closeChatContextMenu(restoreFocus = false) {
    if (!chatContextMenu) return;
    chatContextMenu.hidden = true;
    chatContextMenu.replaceChildren();
    const trigger = contextMenuTrigger;
    contextMenuTrigger = null;
    if (restoreFocus && trigger?.isConnected) trigger.focus();
}


let contextMenuTrigger = null;

function deleteSavedChat(savedChat) {
    if (waiting) return;
    if (!window.confirm(`Delete “${savedChat.title}” and all its messages? This cannot be undone.`)) {
        closeChatContextMenu(true);
        return;
    }

    const wasActive = activeChatId === savedChat.id;
    savedChat.messages.forEach((message) => removeStoredImage(message.imageId));
    closeChatContextMenu();
    savedChats = savedChats.filter((item) => item.id !== savedChat.id);
    if (wasActive) activeChatId = null;
    saveChatState();

    if (wasActive) {
        renderConversation();
        input.focus();
    } else {
        focusChatRow(savedChats[0]?.id);
    }

    fetch("/api/chat/reset", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: savedChat.id })
    }).catch((error) => console.warn("Beyond could not clear deleted chat context:", error));
}


function toggleChatPin(savedChat) {
    if (waiting) return;
    const chatId = savedChat.id;
    closeChatContextMenu();
    savedChat.pinned = !savedChat.pinned;
    saveChatState();
    focusChatRow(chatId);
}


function renameSavedChat(savedChat) {
    if (waiting) return;
    const nextTitle = window.prompt("Rename chat", savedChat.title);
    if (nextTitle === null) {
        closeChatContextMenu(true);
        return;
    }

    const title = nextTitle.replace(/\s+/g, " ").trim().slice(0, 64);
    if (!title) {
        closeChatContextMenu(true);
        return;
    }

    closeChatContextMenu();
    savedChat.title = title;
    saveChatState();
    focusChatRow(savedChat.id);
}


function openChatContextMenu(savedChat, x, y, trigger) {
    if (!chatContextMenu || waiting || !savedChats.some((item) => item.id === savedChat.id)) return;
    contextMenuTrigger = trigger;
    chatContextMenu.replaceChildren();

    const pinItem = document.createElement("button");
    pinItem.type = "button";
    pinItem.className = "chat-context-item";
    pinItem.setAttribute("role", "menuitem");
    pinItem.textContent = savedChat.pinned ? "Unpin chat" : "Pin chat";
    pinItem.addEventListener("click", () => toggleChatPin(savedChat));

    const renameItem = document.createElement("button");
    renameItem.type = "button";
    renameItem.className = "chat-context-item";
    renameItem.setAttribute("role", "menuitem");
    renameItem.textContent = "Rename chat";
    renameItem.addEventListener("click", () => renameSavedChat(savedChat));

    const deleteItem = document.createElement("button");
    deleteItem.type = "button";
    deleteItem.className = "chat-context-item delete-item";
    deleteItem.setAttribute("role", "menuitem");
    deleteItem.textContent = "Delete chat";
    deleteItem.addEventListener("click", () => deleteSavedChat(savedChat));

    chatContextMenu.append(renameItem, pinItem, deleteItem);
    chatContextMenu.hidden = false;
    const menuRect = chatContextMenu.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - menuRect.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - menuRect.height - 8));
    chatContextMenu.style.left = `${left}px`;
    chatContextMenu.style.top = `${top}px`;
    renameItem.focus();
}


function renderChatLists() {
    if (!pinnedChatList || !recentChatList) return;
    pinnedChatList.replaceChildren();
    recentChatList.replaceChildren();

    const pinned = savedChats.filter((savedChat) => savedChat.pinned);
    const recent = savedChats.filter((savedChat) => !savedChat.pinned);
    const addEmptyMessage = (list, message) => {
        const empty = document.createElement("div");
        empty.className = "chat-list-empty";
        empty.textContent = message;
        list.appendChild(empty);
    };

    function appendChatRow(list, savedChat) {
        const row = document.createElement("div");
        row.className = "chat-row";
        row.dataset.chatId = savedChat.id;
        if (savedChat.id === activeChatId) row.classList.add("active");

        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "chat-open";
        openButton.textContent = savedChat.title;
        openButton.title = savedChat.title;
        openButton.disabled = waiting;
        openButton.setAttribute("aria-haspopup", "menu");
        if (savedChat.id === activeChatId) openButton.setAttribute("aria-current", "page");

        let longPressTimer = null;
        let suppressNextClick = false;
        let pointerStart = null;
        row.addEventListener("pointerdown", (event) => {
            if (event.pointerType !== "touch" || waiting) return;
            const startPoint = { x: event.clientX, y: event.clientY };
            pointerStart = startPoint;
            longPressTimer = window.setTimeout(() => {
                suppressNextClick = true;
                openChatContextMenu(savedChat, startPoint.x, startPoint.y, openButton);
            }, 550);
        });
        row.addEventListener("pointermove", (event) => {
            if (!longPressTimer || !pointerStart) return;
            if (Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 10) {
                window.clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        });
        const clearLongPress = () => {
            if (longPressTimer) window.clearTimeout(longPressTimer);
            longPressTimer = null;
            pointerStart = null;
        };
        row.addEventListener("pointerup", clearLongPress);
        row.addEventListener("pointercancel", clearLongPress);
        row.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            clearLongPress();
            openChatContextMenu(savedChat, event.clientX, event.clientY, openButton);
        });
        openButton.addEventListener("keydown", (event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            const rect = openButton.getBoundingClientRect();
            openChatContextMenu(savedChat, rect.left, rect.bottom + 4, openButton);
        });
        openButton.addEventListener("click", (event) => {
            if (suppressNextClick) {
                suppressNextClick = false;
                event.preventDefault();
                return;
            }
            if (waiting) return;
            activeChatId = savedChat.id;
            savedChat.updatedAt = Date.now();
            saveChatState();
            renderConversation();
            if (sidebar?.classList.contains("open")) setSidebarOpen(false, false);
        });

        row.append(openButton);
        list.appendChild(row);
    }

    if (pinned.length) pinned.forEach((savedChat) => appendChatRow(pinnedChatList, savedChat));
    else addEmptyMessage(pinnedChatList, "No pinned chats yet");

    if (recent.length) recent.forEach((savedChat) => appendChatRow(recentChatList, savedChat));
    else addEmptyMessage(recentChatList, "Your recent chats will appear here");
}


document.addEventListener("pointerdown", (event) => {
    if (chatContextMenu && !chatContextMenu.hidden && !chatContextMenu.contains(event.target)) {
        closeChatContextMenu();
    }
});


document.addEventListener("keydown", (event) => {
    if (!chatContextMenu || chatContextMenu.hidden) return;
    const items = [...chatContextMenu.querySelectorAll('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
        event.preventDefault();
        closeChatContextMenu(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const offset = event.key === "ArrowDown" ? 1 : -1;
        items[(index + offset + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
    } else if (event.key === "End") {
        event.preventDefault();
        items.at(-1)?.focus();
    } else if (event.key === "Tab") {
        closeChatContextMenu(true);
    }
});


function setWaitingState(state) {
    waiting = state;

    sendButton.disabled = state;
    input.disabled = state;
    if (attachImageButton) attachImageButton.disabled = state;
    if (imageGenerationModeButton) imageGenerationModeButton.disabled = state;
    if (removeImageButton) removeImageButton.disabled = state;
    if (newChat) newChat.disabled = state;
    renderChatLists();

    if (state) {
        sendButton.setAttribute("aria-busy", "true");
    } else {
        sendButton.removeAttribute("aria-busy");
    }
}


function setImageGenerationMode(enabled) {
    if (waiting) return;
    imageGenerationMode = enabled;
    imageGenerationModeButton.setAttribute("aria-pressed", String(imageGenerationMode));
    imageGenerationModeButton.classList.toggle("active", imageGenerationMode);
    imageModeNote.hidden = !imageGenerationMode;
    input.placeholder = imageGenerationMode ? "Describe the image to create or edit..." : "Message Beyond...";
    if (imageGenerationMode) input.focus();
}


function setComposerMenu(open) {
    if (!composerMenu) return;
    composerMenu.hidden = !open;
    attachImageButton.setAttribute("aria-expanded", String(open));
}

attachImageButton?.addEventListener("click", () => setComposerMenu(composerMenu.hidden));
document.getElementById("menu-upload-image")?.addEventListener("click", () => {
    setComposerMenu(false);
    imageFileInput.click();
});
document.getElementById("menu-upload-file")?.addEventListener("click", () => {
    setComposerMenu(false);
    documentFileInput.click();
});
function clearSelectedDocument() {
    selectedDocument = null;
    documentFileInput.value = "";
    document.getElementById("document-preview").hidden = true;
}
documentFileInput?.addEventListener("change", () => {
    const file = documentFileInput.files?.[0];
    if (!file) return;
    if (!/\.(?:txt|md|pdf|docx|pptx)$/i.test(file.name) || file.size > 8 * 1024 * 1024) {
        clearSelectedDocument();
        imageError.textContent = "Choose a TXT, Markdown, PDF, DOCX, or PPTX file under 8 MB.";
        imageError.hidden = false;
        return;
    }
    clearSelectedImage();
    if (imageGenerationMode) setImageGenerationMode(false);
    selectedDocument = file;
    document.getElementById("document-name").textContent = file.name;
    document.getElementById("document-preview").hidden = false;
    imageError.hidden = true;
});
document.getElementById("remove-document")?.addEventListener("click", clearSelectedDocument);
document.getElementById("menu-create-image")?.addEventListener("click", () => {
    setComposerMenu(false);
    setImageGenerationMode(!imageGenerationMode);
});
document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".composer-tools")) setComposerMenu(false);
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && composerMenu && !composerMenu.hidden) {
        setComposerMenu(false);
        attachImageButton.focus();
    }
});

if (attachImageButton && imageFileInput) {

    imageFileInput.addEventListener("change", () => {
        imageError.hidden = true;
        imageError.textContent = "";
        const file = imageFileInput.files?.[0];
        if (!file) return;

        const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
        if (!allowedTypes.includes(file.type)) {
            imageError.textContent = "Choose a PNG, JPEG, or WebP image.";
            imageError.hidden = false;
            clearSelectedImage();
            return;
        }
        if (file.size > 8 * 1024 * 1024) {
            imageError.textContent = "Images must be 8 MB or smaller.";
            imageError.hidden = false;
            clearSelectedImage();
            return;
        }

        clearSelectedImage();
        clearSelectedDocument();
        imageError.hidden = true;
        selectedImage = file;
        imagePreviewUrl = URL.createObjectURL(file);
        imagePreviewThumbnail.src = imagePreviewUrl;
        imageFileName.textContent = file.name;
        imagePreview.hidden = false;
    });
}

removeImageButton?.addEventListener("click", () => {
    clearSelectedImage();
    imageError.hidden = true;
});


// =========================================================
// STREAM RESPONSE
// =========================================================

function hasExplicitPlace(message) {
    const match = message.match(/\b(?:in|at|for|near)\s+([^,?.!]+)/i);
    if (!match) return false;
    const place = match[1].trim().toLowerCase();
    return !/^(?:here|there|me|my\s+(?:location|area)|tomorrow|today|tonight|this\s+week|next\s+few\s+days|celsius|fahrenheit)$/.test(place);
}


function needsLocalTime(message) {
    return /\b(?:time|date|today|tomorrow)\b/i.test(message);
}


function needsCoordinates(message) {
    const text = message.toLowerCase();
    const weather = /\b(?:weather|forecast|temperature|rain|snow|humidity|wind)\b/.test(text)
        && !/\b(?:yesterday|last\s+(?:week|month|year)|historical|past\s+weather)\b/.test(text);
    const nearby = /\b(?:near me|around me|in my area|local news|nearby news)\b/.test(text);
    return (weather || nearby) && !hasExplicitPlace(message);
}


async function getLocationContext(message) {
    const location = {};
    if (needsLocalTime(message)) {
        try {
            location.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch (error) {
            console.warn("Could not read browser timezone:", error);
        }
    }

    if (needsCoordinates(message) && navigator.geolocation) {
        try {
            const position = await new Promise((resolve, reject) => {
                navigator.geolocation.getCurrentPosition(resolve, reject, {
                    enableHighAccuracy: false,
                    timeout: 8000,
                    maximumAge: 120000
                });
            });
            location.latitude = position.coords.latitude;
            location.longitude = position.coords.longitude;
        } catch (error) {
            // The user can deny permission; the server will then ask for a city.
        }
    }

    return Object.keys(location).length ? location : null;
}


function readImageAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = String(reader.result || "");
            const comma = dataUrl.indexOf(",");
            if (comma < 0) {
                reject(new Error("Could not read the selected image."));
                return;
            }
            resolve(dataUrl.slice(comma + 1));
        };
        reader.onerror = () => reject(new Error("Could not read the selected image."));
        reader.readAsDataURL(file);
    });
}


async function readImageForGeneration(file) {
    const sourceUrl = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = sourceUrl;
        await image.decode();
        const scale = Math.min(1, 511 / image.naturalWidth, 511 / image.naturalHeight);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
        if (!blob) throw new Error("Could not prepare the image for editing.");
        return { mime_type: "image/jpeg", data: await readImageAsBase64(blob) };
    } finally {
        URL.revokeObjectURL(sourceUrl);
    }
}

function requestedImageReference(message, savedChat) {
    const images = savedChat.messages.filter((item) => item.imageId);
    if (!images.length) return null;
    const asksForNewImage = /\b(?:new|another|different)\s+(?:image|picture|illustration|photo)\b/i.test(message);
    if (asksForNewImage) return null;
    const asksForEdit = /\b(?:edit|change|modify|adjust|replace|recolou?r|turn|make|remove|add|put|move|rotate|crop|resize|brighten|darken|that|it|same|original|first)\b/i.test(message);
    if (!asksForEdit) return null;
    return /\b(?:original|first)\b/i.test(message) ? images[0] : images[images.length - 1];
}

function requestsImageCreation(message, hasReference = false) {
    const text = message.trim();
    const request = /^(?:(?:please|can\s+you|could\s+you|would\s+you|can\s+you\s+please|could\s+you\s+please)\s+)*(?:generate|create|make|draw|paint|render|design|edit|modify|recolor|recolour)\b/i;
    const image = /\b(?:image|picture|photo|illustration|drawing|artwork|portrait|logo|image\s+of)\b/i;
    const unrelated = /\b(?:how\s+(?:do|does|to|can)|what\s+(?:is|are)|explain|describe|definition|history\s+of)\b/i;
    const visualVerb = /^(?:(?:please|can\s+you|could\s+you|would\s+you)\s+)*(?:draw|paint)\b/i.test(text);
    return request.test(text) && (image.test(text) || visualVerb || hasReference) && !unrelated.test(text);
}

function requestsUploadedImageEdit(message) {
    return /^(?:please\s+)?(?:give\s+(?:this|that|the)\b|(?:make|put|add|remove|apply|change|turn|edit|modify|replace|recolor|recolour|crop|resize|brighten|darken)\b)/i.test(message)
        && !/^(?:please\s+)?(?:describe|explain|identify|analyze|analyse|what\s+is|what\s+are|who\s+is)\b/i.test(message);
}

function isImageEditFollowup(message, savedChat) {
    if (!savedChat?.messages.some((item) => item.imageId)) return false;
    return /^(?:please\s+)?(?:make|change|turn|recolou?r|edit|modify|remove|add|put|move|rotate|crop|resize|brighten|darken)\b/i.test(message)
        && /\b(?:it|its|that|this|the\s+(?:image|picture|frog)|same|original|first)\b/i.test(message);
}

function isGeneratedImageQuestion(message, savedChat) {
    if (!savedChat?.messages.some((item) => item.imageId)) return false;
    return /\b(?:what|who|which|describe|explain|identify|tell\s+me|can\s+you\s+see|do\s+you\s+see)\b/i.test(message)
        && /\b(?:that|this|it|image|picture|photo|shown|there|animal|object|drawing)\b/i.test(message);
}

async function readStoredImageForGeneration(imageId) {
    const blob = await imageStoreOperation("readonly", (store) => store.get(imageId));
    if (!(blob instanceof Blob)) {
        throw new Error("The previous image is no longer available. Please attach it to edit it.");
    }
    return readImageForGeneration(blob);
}

async function readStoredImageForChat(imageId) {
    const blob = await imageStoreOperation("readonly", (store) => store.get(imageId));
    if (!(blob instanceof Blob)) throw new Error("That image is no longer available in this browser.");
    return { mime_type: blob.type || "image/png", data: await readImageAsBase64(blob) };
}

function buildImageEditPrompt(instruction, reference) {
    const originalDescription = (reference.imagePrompt || "the supplied reference image").slice(0, 700);
    const change = instruction.slice(0, 1000);
    return `Edit the image supplied as input_image_0. Its previous description was: ${originalDescription}. `
        + `Requested change: ${change}. Keep the same subject, pose, camera angle, framing, background and lighting. `
        + "Apply only the requested change to the relevant part of the reference. Preserve all other colors and details.";
}


function clearSelectedImage() {
    selectedImage = null;
    imageFileInput.value = "";
    imagePreview.hidden = true;
    imagePreviewThumbnail.removeAttribute("src");
    imageFileName.textContent = "";
    if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
        imagePreviewUrl = null;
    }
}


async function requestGeneratedImage(prompt, image) {
    activeController = new AbortController();
    const response = await fetch("/api/images/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, image }),
        signal: activeController.signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(payload.detail || `Image service returned HTTP ${response.status}.`);
    }
    if (!payload.image || !payload.mime_type) {
        throw new Error("The image service returned an invalid image.");
    }
    return payload;
}


function addGeneratedImage(prompt, imageUrl, mimeType, container = chat) {
    const message = document.createElement("div");
    message.className = "message beyond generated-image-message";
    const sender = document.createElement("div");
    sender.className = "sender";
    sender.textContent = "Beyond";
    const bubble = document.createElement("div");
    bubble.className = "bubble generated-image-bubble";
    const caption = document.createElement("div");
    caption.textContent = "Generated image";
    const image = document.createElement("img");
    image.className = "generated-image";
    image.src = imageUrl;
    image.alt = prompt;
    image.loading = "lazy";
    const download = document.createElement("a");
    download.className = "generated-image-download";
    download.href = image.src;
    const imageExtension = mimeType.split("/")[1] || "png";
    download.download = `beyond-generated-image.${imageExtension}`;
    download.textContent = "Download image";
    bubble.append(caption, image, download);
    message.append(sender, bubble);
    container.appendChild(message);
    scrollToBottom();
}

async function restoreGeneratedImage(prompt, imageId) {
    const placeholder = addMessage("Beyond", "Loading generated image…", "beyond");
    try {
        const blob = await imageStoreOperation("readonly", (store) => store.get(imageId));
        if (!placeholder.isConnected) return;
        if (!(blob instanceof Blob)) throw new Error("Image is no longer stored.");
        const url = URL.createObjectURL(blob);
        displayedImageUrls.add(url);
        const container = document.createElement("div");
        placeholder.replaceWith(container);
        addGeneratedImage(prompt, url, blob.type || "image/png", container);
        container.replaceWith(...container.childNodes);
    } catch (error) {
        if (placeholder.isConnected) placeholder.querySelector(".bubble").textContent = "This image is no longer available in this browser.";
    }
}

async function restoreUploadedImage(savedMessage) {
    const messageElement = addMessage("You", savedMessage.text, "user");
    try {
        const blob = await imageStoreOperation("readonly", (store) => store.get(savedMessage.imageId));
        if (!messageElement.isConnected || !(blob instanceof Blob)) return;
        const url = URL.createObjectURL(blob);
        displayedImageUrls.add(url);
        addUploadedImagePreview(messageElement, url, savedMessage.imageName || "uploaded image");
    } catch (error) {
        if (messageElement.isConnected) messageElement.querySelector(".bubble").append(document.createTextNode("\n[Image unavailable]"));
    }
}


async function streamResponse(message, location, image, chatId, documentAttachment = null) {
    activeController = new AbortController();

    const response = await fetch("/api/chat/stream", {
        method: "POST",

        headers: {
            "Content-Type": "application/json",
            "Accept": "text/event-stream, text/plain"
        },

        body: JSON.stringify({
            message: message,
            location: location,
            image: image,
            document: documentAttachment,
            chat_id: chatId
        }),

        signal: activeController.signal
    });

    if (!response.ok) {
        throw new Error(
            `Server returned HTTP ${response.status}`
        );
    }

    if (!response.body) {
        throw new Error(
            "The server did not provide a readable response stream."
        );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    let bubble = null;
    let bubbleText = null;
    const responseChunks = [];

    try {
        while (true) {
            const result = await reader.read();

            if (result.done) {
                break;
            }

            const chunk = decoder.decode(
                result.value,
                { stream: true }
            );

            if (!chunk) {
                continue;
            }

            // Ignore whitespace-only chunks until real text arrives.
            // The thinking indicator remains visible in the meantime.
            if (!bubble && !chunk.trim()) {
                continue;
            }

            // Replace the thinking indicator only when actual
            // response content starts arriving.
            if (!bubble) {
                removeTyping();
                bubble = createStreamingMessage();
                bubbleText = document.createTextNode("");
                bubble.appendChild(bubbleText);
            }

            responseChunks.push(chunk);
            bubbleText.appendData(chunk);

            scrollToBottom();
        }

        // Flush any remaining decoder content.
        const remaining = decoder.decode();

        if (remaining) {
            if (!bubble && remaining.trim()) {
                removeTyping();
                bubble = createStreamingMessage();
                bubbleText = document.createTextNode("");
                bubble.appendChild(bubbleText);
            }

            if (bubbleText) {
                responseChunks.push(remaining);
                bubbleText.appendData(remaining);

                scrollToBottom();
            }
        }

        // Detect an empty response rather than leaving the UI blank.
        const fullResponse = responseChunks.join("");

        if (!fullResponse.trim()) {
            if (bubble) {
                bubble.closest(".message")?.remove();
            }

            throw new Error(
                "The server finished without returning response text."
            );
        }

        if (bubble) renderChatText(bubble, fullResponse);
        return fullResponse;

    } finally {
        reader.releaseLock();
    }
}


// =========================================================
// SUBMIT MESSAGE
// =========================================================

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (waiting) {
        return;
    }

    const typedMessage = input.value.trim();
    if (imageGenerationMode && !typedMessage) {
        imageError.textContent = "Describe what you want Beyond to create or change in the image.";
        imageError.hidden = false;
        input.focus();
        return;
    }
    const message = typedMessage || (selectedDocument ? "Summarize this document." : selectedImage ? "Describe this image." : "");

    if (!message) {
        return;
    }

    // Remove the welcome screen when the first message is sent.
    if (welcome) {
        welcome.remove();
    }

    const savedChat = ensureCurrentChat(message);
    const chatId = savedChat.id;
    const visibleMessage = selectedDocument ? `${message}\n[Document attached: ${selectedDocument.name}]` : message;
    const userMessageElement = addMessage("You", visibleMessage, "user");
    if (selectedImage) {
        const sentImageUrl = URL.createObjectURL(selectedImage);
        displayedImageUrls.add(sentImageUrl);
        addUploadedImagePreview(userMessageElement, sentImageUrl, selectedImage.name);
    }
    const uploadedImageFile = selectedImage;
    const uploadedImageName = selectedImage?.name || "";
    const uploadedImageId = uploadedImageFile ? await saveUploadedImage(uploadedImageFile).catch((error) => {
        console.warn("Beyond could not save the uploaded image:", error);
        return null;
    }) : null;
    recordChatMessage(chatId, "You", visibleMessage, "user", {
        imageId: uploadedImageId,
        imageName: uploadedImageName
    });

    input.value = "";
    resizeInput();

    setWaitingState(true);

    // Display the indicator immediately, before the network request.
    showTyping();

    const generatedImageQuestion = !selectedImage && !selectedDocument && !imageGenerationMode
        && isGeneratedImageQuestion(message, savedChat);
    const generateImage = !generatedImageQuestion && !selectedDocument && (imageGenerationMode
        || (selectedImage && requestsUploadedImageEdit(message))
        || requestsImageCreation(message, Boolean(selectedImage))
        || (!selectedImage && isImageEditFollowup(message, savedChat)));
    try {
        if (generateImage) {
            const reference = selectedImage ? null : requestedImageReference(message, savedChat);
            const image = selectedImage ? await readImageForGeneration(selectedImage)
                : reference ? await readStoredImageForGeneration(reference.imageId) : null;
            const prompt = reference
                ? buildImageEditPrompt(message, reference)
                : message;
            const generatedImage = await requestGeneratedImage(prompt, image);
            removeTyping();
            const imageUrl = `data:${generatedImage.mime_type};base64,${generatedImage.image}`;
            addGeneratedImage(message, imageUrl, generatedImage.mime_type);
            let imageId = null;
            try {
                imageId = await saveGeneratedImage(generatedImage);
            } catch (error) {
                console.warn("Beyond could not save the generated image:", error);
                addMessage("Beyond", "This image could not be saved in your browser. Download it to keep a copy.", "beyond");
            }
            recordChatMessage(chatId, "Beyond", "Generated an image.", "beyond", { imageId, imagePrompt: message });
        } else {
            const location = selectedImage ? null : await getLocationContext(message);
            const reference = generatedImageQuestion ? requestedImageReference("what is that?", savedChat) : null;
            const image = selectedImage
                ? { mime_type: selectedImage.type, data: await readImageAsBase64(selectedImage) }
                : reference ? await readStoredImageForChat(reference.imageId) : null;
            const documentAttachment = selectedDocument
                ? { name: selectedDocument.name, data: await readImageAsBase64(selectedDocument) } : null;
            const responseText = await streamResponse(message, location, image, chatId, documentAttachment);
            recordChatMessage(chatId, "Beyond", responseText, "beyond");
        }
        clearSelectedImage();
        clearSelectedDocument();

    } catch (error) {
        removeTyping();

        if (error.name === "AbortError") {
            return;
        }

        console.error("Beyond streaming error:", error);

        input.value = typedMessage;
        resizeInput();

        const errorMessage = generateImage && error.message
            ? error.message
            : serviceErrorMessage;
        addMessage("Beyond", errorMessage, "beyond");
        recordChatMessage(chatId, "Beyond", errorMessage, "beyond");

    } finally {
        removeTyping();

        activeController = null;

        setWaitingState(false);

        input.focus();
    }
});


// =========================================================
// INPUT BEHAVIOR
// =========================================================

input.addEventListener("input", resizeInput);


input.addEventListener("keydown", (event) => {
    if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing
    ) {
        event.preventDefault();
        form.requestSubmit();
    }
});


// =========================================================
// SUGGESTIONS
// =========================================================

document.addEventListener("click", (event) => {
    const button = event.target.closest(".suggestion");

    if (!button) {
        return;
    }

    const suggestion = button.textContent.trim();
    input.value = suggestion;

    resizeInput();
    input.focus();
});


// =========================================================
// NEW CHAT
// =========================================================

if (newChat) {
    newChat.addEventListener("click", () => {
        if (waiting) return;
        activeChatId = null;
        input.value = "";
        resizeInput();
        saveChatState();
        renderConversation();
        if (sidebar?.classList.contains("open")) setSidebarOpen(false, false);
        input.focus();
    });
}


// =========================================================
// SIDEBAR
// =========================================================

function setSidebarOpen(isOpen, restoreFocus = true) {
    if (!sidebar || !sidebarToggle || !sidebarBackdrop) {
        return;
    }

    sidebar.classList.toggle("open", isOpen);
    sidebarBackdrop.hidden = !isOpen;
    sidebarToggle.setAttribute("aria-expanded", String(isOpen));
    sidebarToggle.setAttribute(
        "aria-label",
        isOpen ? "Close menu" : "Open menu"
    );
    document.body.classList.toggle("menu-open", isOpen);

    if (main) {
        main.inert = isOpen;
    }

    if (isOpen) {
        newChat?.focus();
    } else if (restoreFocus) {
        sidebarToggle.focus();
    }
}


if (sidebarToggle && sidebar && sidebarBackdrop) {
    sidebarToggle.addEventListener("click", () => {
        setSidebarOpen(!sidebar.classList.contains("open"));
    });

    sidebarBackdrop.addEventListener("click", () => {
        setSidebarOpen(false);
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && sidebar.classList.contains("open")) {
            setSidebarOpen(false);
            return;
        }

        if (event.key === "Tab" && sidebar.classList.contains("open")) {
            const menuItems = sidebar.querySelectorAll(
                "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])"
            );

            if (menuItems.length === 1) {
                event.preventDefault();
                menuItems[0].focus();
            }
        }
    });

    window.matchMedia("(min-width: 701px)").addEventListener("change", (event) => {
        if (event.matches && sidebar.classList.contains("open")) {
            setSidebarOpen(false, false);
        }
    });
}


// Restore the last open conversation and build the local sidebar lists.
renderChatLists();
renderConversation();
window.addEventListener("load", () => {
    if (window.katex) renderConversation();
});
