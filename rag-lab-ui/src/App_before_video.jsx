
import logo from "./assets/logo.png";
import { useState, useRef, useEffect } from "react";
import "./App.css";

const DB_NAME = "RAGLabDatabase";
const STORE_NAME = "chats";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadChats() {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function saveChats(chats) {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);

    store.clear();
    chats.forEach((chat) => store.put(chat));

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

function App() {
  const [model, setModel] = useState("Rag_Lecture_Model");
  const [message, setMessage] = useState("");
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [databaseReady, setDatabaseReady] = useState(false);

  const [selectedFile, setSelectedFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);

  const [isListening, setIsListening] = useState(false);
  const [speakingMessageIndex, setSpeakingMessageIndex] = useState(null);

  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);

  const activeChat = chats.find((chat) => chat.id === activeChatId);
  const messages = activeChat?.messages || [];

  useEffect(() => {
    loadChats()
      .then((savedChats) => {
        setChats(
          savedChats.sort((a, b) => b.updatedAt - a.updatedAt)
        );
        setDatabaseReady(true);
      })
      .catch((error) => {
        console.error("Ошибка загрузки истории:", error);
        alert("Не удалось загрузить историю чатов.");
        setDatabaseReady(true);
      });
  }, []);

  useEffect(() => {
    if (!databaseReady) return;

    saveChats(chats).catch((error) => {
      console.error("Ошибка сохранения истории:", error);
      alert("Не удалось сохранить историю чатов.");
    });
  }, [chats, databaseReady]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }

      if (audioRef.current) {
        audioRef.current.pause();
      }

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
    };
  }, []);

  const fileToDataUrl = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => resolve(reader.result);
      reader.onerror = () =>
        reject(new Error("Не удалось прочитать изображение"));

      reader.readAsDataURL(file);
    });
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("Пожалуйста, выбери изображение");
      e.target.value = "";
      return;
    }

    setSelectedFile(file);
    setImagePreview(URL.createObjectURL(file));
  };

  const removeSelectedFile = () => {
    if (imagePreview) {
      URL.revokeObjectURL(imagePreview);
    }

    setSelectedFile(null);
    setImagePreview(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // Голосовой ввод на русском языке
  const startVoiceInput = () => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert(
        "Голосовой ввод не поддерживается этим браузером. Попробуй Google Chrome или Microsoft Edge."
      );
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const recognition = new SpeechRecognition();

    recognition.lang = "ru-RU";
    recognition.interimResults = false;
    recognition.continuous = false;

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;

      setMessage((previous) =>
        [previous.trim(), transcript].filter(Boolean).join(" ")
      );
    };

    recognition.onerror = (event) => {
      console.error("Ошибка распознавания речи:", event.error);
      setIsListening(false);

      if (event.error === "not-allowed") {
        alert("Разреши браузеру доступ к микрофону.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        alert("Не удалось распознать речь. Попробуй ещё раз.");
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
    } catch (error) {
      console.error("Не удалось запустить микрофон:", error);
      setIsListening(false);
    }
  };

  // Остановка текущей озвучки
  const stopSpeaking = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }

    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    setSpeakingMessageIndex(null);
  };

  // Озвучивание ответа голосом Светланы
  const speakMessage = async (text, index) => {
    if (speakingMessageIndex === index && audioRef.current) {
      stopSpeaking();
      return;
    }

    stopSpeaking();

    const cleanText = text
      .replace(/!\[[^\]]*\]\(data:image\/[^)]+\)/g, "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[`*_#]/g, " ")
      .trim();

    if (!cleanText) {
      alert("В этом сообщении нет текста для озвучивания.");
      return;
    }

    try {
      const response = await fetch("/edge-tts/v1/audio/speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: cleanText,
          voice: "ru-RU-SvetlanaNeural",
          response_format: "mp3",
          speed: 1.0,
        }),
      });

      if (!response.ok) {
        throw new Error(`Ошибка сервиса озвучивания: ${response.status}`);
      }

      const audioBlob = await response.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);

      audioRef.current = audio;
      audioUrlRef.current = audioUrl;
      setSpeakingMessageIndex(index);

      audio.onended = () => {
        stopSpeaking();
      };

      audio.onerror = () => {
        stopSpeaking();
        alert("Не удалось воспроизвести аудио.");
      };

      await audio.play();
    } catch (error) {
      console.error("Ошибка озвучивания:", error);
      stopSpeaking();
      alert(
        "Не удалось озвучить ответ. Проверь, запущен ли сервис Edge TTS."
      );
    }
  };

  const newChat = () => {
    setActiveChatId(null);
    setMessage("");
    removeSelectedFile();
  };

  const openChat = (chat) => {
    if (loading) return;

    setActiveChatId(chat.id);
    setModel(chat.model || "Rag_Lecture_Model");
    setMessage("");
    removeSelectedFile();
  };

  const sendMessage = async () => {
    if ((!message.trim() && !selectedFile) || loading) return;

    if (!databaseReady) {
      alert("История ещё загружается. Попробуй немного позже.");
      return;
    }

    if (selectedFile && model !== "yolo-vision") {
      alert("Для анализа фотографии сначала выбери YOLO Vision");
      return;
    }

    const userMessage =
      message.trim() || "Найди кошек на этой фотографии.";

    setLoading(true);

    let chatId = activeChatId;

    try {
      const imageUrl = selectedFile
        ? await fileToDataUrl(selectedFile)
        : null;

      const userMessageObject = {
        role: "user",
        text: userMessage,
        imageUrl,
      };

      const currentChat = chats.find((chat) => chat.id === chatId);

      const updatedMessages = [
        ...(currentChat?.messages || []),
        userMessageObject,
      ];

      if (!chatId) {
        chatId = Date.now().toString();
        setActiveChatId(chatId);
      }

      const chatTitle =
        updatedMessages.length === 1
          ? userMessage.length > 25
            ? userMessage.slice(0, 25) + "..."
            : userMessage
          : currentChat?.title || "Новый чат";

      const updatedChat = {
        id: chatId,
        title: chatTitle,
        model,
        messages: updatedMessages,
        updatedAt: Date.now(),
      };

      setChats((previous) => [
        updatedChat,
        ...previous.filter((chat) => chat.id !== chatId),
      ]);

      setMessage("");

      const apiMessages = updatedMessages.map((item) => ({
        role: item.role,
        content: item.imageUrl
          ? [
              {
                type: "text",
                text: item.text,
              },
              {
                type: "image_url",
                image_url: {
                  url: item.imageUrl,
                },
              },
            ]
          : item.text,
      }));

      const response = await fetch(
        "/openwebui-api/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model:
              model === "Rag_Lecture_Model"
                ? "raglecturemodel"
                : "yolo-vision",
            messages: apiMessages,
            stream: false,
          }),
        }
      );

      if (!response.ok) {
        throw new Error(`Ошибка сервера: ${response.status}`);
      }

      const data = await response.json();
      const answer = data.choices?.[0]?.message?.content;

      if (!answer) {
        throw new Error("Модель вернула пустой ответ");
      }

      const finalMessages = [
        ...updatedMessages,
        {
          role: "assistant",
          text: answer,
        },
      ];

      setChats((previous) =>
        previous.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                messages: finalMessages,
                updatedAt: Date.now(),
              }
            : chat
        )
      );

      removeSelectedFile();
    } catch (error) {
      const errorMessage = {
        role: "assistant",
        text: "Не удалось получить ответ: " + error.message,
      };

      setChats((previous) =>
        previous.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                messages: [...chat.messages, errorMessage],
                updatedAt: Date.now(),
              }
            : chat
        )
      );

      if (!chatId) {
        setMessage(userMessage);
      }
    } finally {
      setLoading(false);
    }
  };

  const renderMessage = (item) => {
    const imageMatch = item.text?.match(
      /!\[[^\]]*\]\((data:image\/[^)]+)\)/
    );

    const cleanText = imageMatch
      ? item.text.replace(imageMatch[0], "").trim()
      : item.text;

    return (
      <>
        <p style={{ whiteSpace: "pre-wrap" }}>{cleanText}</p>

        {item.imageUrl && (
          <img
            src={item.imageUrl}
            alt="Загруженное изображение"
            style={{
              maxWidth: "320px",
              width: "100%",
              borderRadius: "12px",
              marginTop: "10px",
            }}
          />
        )}

        {imageMatch && (
          <img
            src={imageMatch[1]}
            alt="Результат распознавания"
            style={{
              maxWidth: "450px",
              width: "100%",
              borderRadius: "12px",
              marginTop: "12px",
            }}
          />
        )}
      </>
    );
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="logo">
          <div className="logo-icon">
            <img src={logo} alt="RAG Lab" />
          </div>
          <span>
            RAG <b>Lab</b>
          </span>
        </div>

        <button className="new-chat" onClick={newChat}>
          <span>＋</span> Новый чат
        </button>

        <div className="sidebar-section">
          <p className="section-title">РАБОЧЕЕ ПРОСТРАНСТВО</p>

          <button
            className={`menu-item ${!activeChatId ? "active" : ""}`}
            onClick={newChat}
          >
            <span>⌂</span> Чат
          </button>

          <button className="menu-item">
            <span>▤</span> Мои документы
          </button>

          <button className="menu-item">
            <span>◷</span> История
          </button>
        </div>

        <div className="sidebar-section">
          <p className="section-title">МОДЕЛИ</p>

          <button
            className={`model-item ${
              model === "Rag_Lecture_Model" ? "selected" : ""
            }`}
            onClick={() => setModel("Rag_Lecture_Model")}
          >
            <span className="model-dot blue"></span>
            Rag Lecture
          </button>

          <button
            className={`model-item ${
              model === "yolo-vision" ? "selected" : ""
            }`}
            onClick={() => setModel("yolo-vision")}
          >
            <span className="model-dot green"></span>
            YOLO Vision
          </button>
        </div>

        <div
          className="sidebar-section"
          style={{ flex: 1, minHeight: 0, overflowY: "auto" }}
        >
          <p className="section-title">НЕДАВНИЕ ЧАТЫ</p>

          {chats.length === 0 && (
            <p
              style={{
                padding: "8px 10px",
                color: "#888",
                fontSize: "11px",
              }}
            >
              Пока нет сохранённых чатов
            </p>
          )}

          {chats.map((chat) => (
            <button
              key={chat.id}
              onClick={() => openChat(chat)}
              title={chat.title}
              style={{
                width: "100%",
                display: "block",
                padding: "10px",
                marginBottom: "4px",
                border: "none",
                borderRadius: "9px",
                textAlign: "left",
                background:
                  activeChatId === chat.id ? "#eeeeee" : "transparent",
                color: "#555555",
                fontSize: "12px",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              ◷ {chat.title}
            </button>
          ))}
        </div>

        <div className="sidebar-bottom">
          <div className="profile">
            <div className="avatar">U</div>
            <div>
              <b>Пользователь</b>
              <small>Личный кабинет</small>
            </div>
            <span className="profile-dots">···</span>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>RAG Lab</span>
            <span className="crumb-separator">/</span>
            <b>{activeChat?.title || "Новый чат"}</b>
          </div>

          <div className="topbar-right">
            <span className="status">
              <span className="status-dot"></span>
              Система активна
            </span>
            <button className="settings-button">⚙</button>
          </div>
        </header>

        <section className="chat-area">
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-icon">
                <span>✦</span>
              </div>

              <p className="welcome-label">
                ВАШ ИНТЕЛЛЕКТУАЛЬНЫЙ ПОМОЩНИК
              </p>

              <h1>
                Добро пожаловать
                <br />
                в <span>RAG Lab</span>
              </h1>

              <p className="welcome-description">
                Задавайте вопросы, анализируйте документы
                и распознавайте изображения в одном месте.
              </p>

              <div className="suggestions">
                <button
                  className="suggestion"
                  onClick={() => {
                    setModel("Rag_Lecture_Model");
                    setMessage("Расскажи о содержании лекции");
                  }}
                >
                  <span>▤</span>
                  <div>
                    <b>Работа с лекциями</b>
                    <small>Найти информацию в документах</small>
                  </div>
                  <span className="arrow">↗</span>
                </button>

                <button
                  className="suggestion"
                  onClick={() => setModel("yolo-vision")}
                >
                  <span>▧</span>
                  <div>
                    <b>Анализ изображений</b>
                    <small>Распознать объекты на фотографии</small>
                  </div>
                  <span className="arrow">↗</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="messages">
              {messages.map((item, index) => (
                <div
                  className={`message ${
                    item.role === "user"
                      ? "user-message"
                      : "assistant-message"
                  }`}
                  key={index}
                >
                  <div className="message-avatar">
                    {item.role === "user" ? "U" : "R"}
                  </div>

                  <div className="message-content">
                    <b>
                      {item.role === "user" ? "Вы" : "RAG Lab"}
                    </b>

                    {renderMessage(item)}

                    {item.role === "assistant" && (
                      <button
                        type="button"
                        onClick={() => speakMessage(item.text, index)}
                        title={
                          speakingMessageIndex === index
                            ? "Остановить озвучивание"
                            : "Озвучить ответ"
                        }
                        aria-label={
                          speakingMessageIndex === index
                            ? "Остановить озвучивание"
                            : "Озвучить ответ"
                        }
                        style={{
                          marginTop: "8px",
                          padding: "6px 10px",
                          border: "1px solid #dddddd",
                          borderRadius: "8px",
                          background: "#ffffff",
                          color: "#555555",
                          cursor: "pointer",
                          fontSize: "13px",
                        }}
                      >
                        {speakingMessageIndex === index ? "■ Остановить" : "🔊 Озвучить"}
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="message assistant-message">
                  <div className="message-avatar">R</div>
                  <div className="message-content">
                    <b>RAG Lab</b>
                    <p>Анализирую изображение или готовлю ответ...</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <div className="composer-wrapper">
          <div className="composer">
            {imagePreview && (
              <div style={{ padding: "12px 16px" }}>
                <img
                  src={imagePreview}
                  alt="Предпросмотр"
                  style={{
                    width: "110px",
                    height: "90px",
                    objectFit: "cover",
                    borderRadius: "10px",
                  }}
                />

                <button
                  onClick={removeSelectedFile}
                  style={{
                    marginLeft: "10px",
                    cursor: "pointer",
                  }}
                >
                  Удалить ×
                </button>
              </div>
            )}

            <textarea
              placeholder={
                model === "yolo-vision"
                  ? "Загрузите изображение или напишите сообщение..."
                  : "Напишите свой вопрос..."
              }
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              rows="1"
            />

            <div className="composer-bottom">
              <div className="composer-tools">
                <input
                  type="file"
                  accept="image/*"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  hidden
                />

                <button
                  className="tool-button"
                  title="Прикрепить изображение"
                  onClick={() => fileInputRef.current?.click()}
                >
                  ＋
                </button>

                <button
                  className="tool-button"
                  type="button"
                  title={
                    isListening
                      ? "Остановить запись"
                      : "Голосовой ввод"
                  }
                  onClick={startVoiceInput}
                  style={{
                    color: isListening ? "#d33" : undefined,
                    background: isListening ? "#fff0f0" : undefined,
                  }}
                >
                  {isListening ? "■" : "🎙"}
                </button>

                <select
                  className="model-select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="Rag_Lecture_Model">
                    Rag Lecture Model
                  </option>
                  <option value="yolo-vision">
                    YOLO Vision
                  </option>
                </select>
              </div>

              <button
                className="send-button"
                onClick={sendMessage}
                title="Отправить"
                disabled={loading || (!message.trim() && !selectedFile)}
              >
                ↑
              </button>
            </div>
          </div>

          <p className="disclaimer">
            RAG Lab может допускать ошибки. Проверяйте важную информацию.
          </p>
        </div>
      </main>
    </div>
  );
}

export default App;
