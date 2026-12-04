import React, { useEffect, useRef, useState } from 'react';
import { Send, ImagePlus, X, Smile } from 'lucide-react';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '😮'];

function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function linkify(text) {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = String(text || '').split(urlRegex);
  return parts.map((part, i) =>
    urlRegex.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noreferrer"
        className="text-[#00a8fc] hover:underline break-all"
      >
        {part}
      </a>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

export function ChatPanel({
  messages,
  selfId,
  typingUsers,
  onSendMessage,
  onSendTyping,
  onToggleReaction,
  onClose,
}) {
  const [text, setText] = useState('');
  const [pendingImage, setPendingImage] = useState(null);
  const [previewImg, setPreviewImg] = useState(null);
  const [hoverMsgId, setHoverMsgId] = useState(null);
  const endRef = useRef(null);
  const fileInputRef = useRef(null);
  const typingTimerRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleFile = async (file) => {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await compressImageFile(file);
      setPendingImage(dataUrl);
    } catch {
      // ignore invalid image
    }
  };

  const handlePaste = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) await handleFile(file);
        break;
      }
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!text.trim() && !pendingImage) return;
    onSendMessage(text.trim(), pendingImage);
    setText('');
    setPendingImage(null);
    onSendTyping(false);
  };

  const handleChange = (val) => {
    setText(val);
    onSendTyping(Boolean(val.trim()));
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => onSendTyping(false), 2500);
  };

  const typingNames = Object.values(typingUsers || {});

  return (
    <div className="h-full flex flex-col bg-[#2b2d31] border-l border-white/5 w-full">
      {/* Header */}
      <div className="h-12 px-4 border-b border-white/5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[#949ba4] text-lg font-bold">#</span>
          <span className="font-bold text-sm text-white">Chat da Sala</span>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#949ba4] hover:text-white hover:bg-white/10 transition cursor-pointer"
            title="Fechar chat"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Messages */}
      <div
        className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
      >
        {messages.length === 0 && (
          <div className="text-center py-10 text-xs text-[#949ba4]">
            Nenhuma mensagem ainda. Mande um oi ou cole um print (Ctrl+V)!
          </div>
        )}

        {messages.map((msg) => {
          if (msg.type === 'system') {
            return (
              <div key={msg.id} className="text-center text-[11px] text-[#949ba4] py-0.5">
                <span className="px-2.5 py-0.5 rounded-full bg-white/5">{msg.text}</span>
              </div>
            );
          }

          const reactionEntries = Object.entries(msg.reactions || {});

          return (
            <div
              key={msg.id}
              onMouseEnter={() => setHoverMsgId(msg.id)}
              onMouseLeave={() => setHoverMsgId(null)}
              className="group relative flex items-start gap-2.5 px-1.5 py-1 rounded-lg hover:bg-white/[0.03] transition"
            >
              {/* Avatar */}
              <div
                className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-xs font-bold text-white shadow mt-0.5"
                style={{ backgroundColor: msg.senderColor || '#5865f2' }}
              >
                {msg.senderEmoji || msg.senderName?.[0]?.toUpperCase() || '?'}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="font-semibold text-xs text-white truncate">
                    {msg.senderName}
                  </span>
                  <span className="text-[10px] text-[#949ba4] shrink-0">
                    {formatTime(msg.timestamp)}
                  </span>
                </div>

                {msg.text && (
                  <p className="text-sm text-[#dbdee1] whitespace-pre-wrap break-words leading-snug mt-0.5">
                    {linkify(msg.text)}
                  </p>
                )}

                {msg.image && (
                  <img
                    src={msg.image}
                    alt="Imagem enviada"
                    onClick={() => setPreviewImg(msg.image)}
                    className="mt-2 max-h-56 rounded-lg border border-white/10 cursor-zoom-in hover:opacity-95 transition"
                  />
                )}

                {/* Reactions */}
                {reactionEntries.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {reactionEntries.map(([emoji, users]) => {
                      const reacted = users.includes(selfId);
                      return (
                        <button
                          key={emoji}
                          onClick={() => onToggleReaction(msg.id, emoji)}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs border transition cursor-pointer ${
                            reacted
                              ? 'bg-[#5865f2]/25 border-[#5865f2] text-white'
                              : 'bg-[#1e1f22] border-white/10 text-[#b5bac1] hover:border-white/25'
                          }`}
                        >
                          <span>{emoji}</span>
                          <span className="text-[11px] font-semibold">{users.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Hover Reaction Bar */}
              {hoverMsgId === msg.id && (
                <div className="absolute -top-3 right-2 bg-[#1e1f22] border border-white/10 rounded-lg px-1 py-0.5 flex items-center gap-0.5 shadow-lg z-10">
                  {QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      onClick={() => onToggleReaction(msg.id, emoji)}
                      className="w-6 h-6 rounded hover:bg-white/10 flex items-center justify-center text-xs transition hover:scale-125 cursor-pointer"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Typing indicator */}
      <div className="h-5 px-4 text-[11px] text-[#949ba4] truncate shrink-0">
        {typingNames.length > 0 && (
          <span>
            <strong className="text-[#dbdee1]">{typingNames.join(', ')}</strong>{' '}
            {typingNames.length === 1 ? 'está digitando...' : 'estão digitando...'}
          </span>
        )}
      </div>

      {/* Pending image preview */}
      {pendingImage && (
        <div className="mx-3 mb-2 p-2 bg-[#1e1f22] rounded-xl border border-white/10 flex items-center gap-2">
          <img src={pendingImage} alt="Preview" className="h-14 rounded object-cover" />
          <div className="flex-1 text-xs text-[#949ba4]">Imagem pronta para enviar</div>
          <button
            onClick={() => setPendingImage(null)}
            className="p-1 text-[#949ba4] hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Input */}
      <form onSubmit={handleSubmit} className="p-3 pt-1 shrink-0">
        <div className="bg-[#383a40] rounded-xl px-2.5 py-2 flex items-center gap-2 border border-white/5 focus-within:border-[#5865f2]/60 transition">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="p-1.5 text-[#b5bac1] hover:text-white rounded-lg hover:bg-white/10 transition cursor-pointer"
            title="Enviar imagem (ou cole com Ctrl+V)"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
          <input
            type="text"
            value={text}
            onChange={(e) => handleChange(e.target.value)}
            onPaste={handlePaste}
            placeholder="Mensagem ou Ctrl+V imagem..."
            className="flex-1 bg-transparent text-sm text-white placeholder-[#949ba4] outline-none min-w-0"
          />
          <button
            type="submit"
            disabled={!text.trim() && !pendingImage}
            className="p-1.5 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] disabled:opacity-40 text-white transition cursor-pointer"
            title="Enviar"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>

      {/* Lightbox */}
      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img src={previewImg} alt="Zoom" className="max-w-full max-h-full rounded-xl shadow-2xl" />
        </div>
      )}
    </div>
  );
}
