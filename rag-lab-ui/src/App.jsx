import logo from "./assets/logo.png";
import { useState, useRef, useEffect } from "react";
import "./App.css";

const DB_NAME = "RAGLabDatabase";
const STORE_NAME = "chats";
const AVATAR_STORAGE_KEY = "RAGLabAvatar";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadChats() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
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

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Не удалось прочитать изображение"));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, data] = dataUrl.split(",");
  const mime = header.match(/:(.*?);/)?.[1] || "image/jpeg";
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function cleanSpeechText(text) {
  return (text || "")
    .replace(/!\[[^\]]*\]\(data:image\/[^)]+\)/g, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_#]/g, " ")
    .trim();
}

async function ensureService(name) {
  const response = await fetch(`/service-manager/ensure/${name}`, {
    method: "POST",
  });

  if (!response.ok) {
    let detail = `Не удалось запустить сервис ${name}`;

    try {
      const data = await response.json();
      if (data.detail) detail = data.detail;
    } catch {}

    throw new Error(detail);
  }
}

async function releaseService(name) {
  try {
    await fetch(`/service-manager/release/${name}`, {
      method: "POST",
    });
  } catch (error) {
    console.error(`Ошибка освобождения сервиса ${name}:`, error);
  }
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

  const [avatarPhoto, setAvatarPhoto] = useState(() => localStorage.getItem(AVATAR_STORAGE_KEY) || "");
  const [avatarVideoUrl, setAvatarVideoUrl] = useState(null);
  const [avatarStatus, setAvatarStatus] = useState("Загрузите фотографию");
  const [avatarGenerating, setAvatarGenerating] = useState(false);

  const [isListening, setIsListening] = useState(false);
  const [speakingMessageIndex, setSpeakingMessageIndex] = useState(null);

  const fileInputRef = useRef(null);
  const avatarInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);

  const activeChat = chats.find((chat) => chat.id === activeChatId);
  const messages = activeChat?.messages || [];

  useEffect(() => {
    loadChats()
      .then((saved) => {
        setChats(saved.sort((a, b) => b.updatedAt - a.updatedAt));
        setDatabaseReady(true);
      })
      .catch((error) => {
        console.error("Ошибка загрузки истории:", error);
        setDatabaseReady(true);
        alert("Не удалось загрузить историю чатов.");
      });
  }, []);

  useEffect(() => {
    if (databaseReady) {
      saveChats(chats).catch((error) => console.error("Ошибка сохранения:", error));
    }
  }, [chats, databaseReady]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) recognitionRef.current.stop();
      if (audioRef.current) audioRef.current.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  const removeSelectedFile = () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setSelectedFile(null);
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const changeModel = (nextModel) => {
    setModel(nextModel);
    removeSelectedFile();

    if (nextModel !== "video-model") {
      setAvatarVideoUrl(null);
    }
  };

  const changeAvatar = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("Выбери фотографию JPG или PNG.");
      event.target.value = "";
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      alert("Размер фотографии должен быть не больше 8 МБ.");
      event.target.value = "";
      return;
    }

    try {
      const dataUrl = await fileToDataUrl(file);
      localStorage.setItem(AVATAR_STORAGE_KEY, dataUrl);
      setAvatarPhoto(dataUrl);
      setAvatarVideoUrl(null);
      setAvatarStatus("Аватар готов к работе");
    } catch (error) {
      console.error(error);
      alert("Не удалось сохранить фотографию.");
    }

    event.target.value = "";
  };


  const selectImageFile = (file) => {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("Выбери изображение JPG или PNG.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      alert("Размер изображения должен быть не больше 10 МБ.");
      return;
    }

    if (imagePreview) URL.revokeObjectURL(imagePreview);

    setSelectedFile(file);
    setImagePreview(URL.createObjectURL(file));
  };

  const handleFileChange = (event) => {
    selectImageFile(event.target.files?.[0]);
    event.target.value = "";
  };


  const startVoiceInput = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert("Голосовой ввод не поддерживается. Попробуй Chrome или Edge.");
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

    recognition.onstart = () => setIsListening(true);

    recognition.onresult = (event) => {
      setMessage((previous) =>
        [previous.trim(), event.results[0][0].transcript].filter(Boolean).join(" ")
      );
    };

    recognition.onerror = (event) => {
      console.error("Ошибка микрофона:", event.error);
      setIsListening(false);
      if (event.error === "not-allowed") alert("Разреши доступ к микрофону.");
    };

    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;

    try {
      recognition.start();
    } catch (error) {
      console.error(error);
      setIsListening(false);
    }
  };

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

  const speakMessage = async (text, index) => {
    if (speakingMessageIndex === index && audioRef.current) {
      stopSpeaking();
      return;
    }

    stopSpeaking();

    const cleanText = cleanSpeechText(text);
    if (!cleanText) return;

    let ttsAcquired = false;

    try {
      await ensureService("tts");
      ttsAcquired = true;

      const response = await fetch("/edge-tts/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: cleanText,
          voice: "ru-RU-SvetlanaNeural",
          response_format: "mp3",
          speed: 1.0,
        }),
      });

      if (!response.ok) throw new Error(`Ошибка Edge TTS: ${response.status}`);

      const url = URL.createObjectURL(await response.blob());
      const audio = new Audio(url);

      audioRef.current = audio;
      audioUrlRef.current = url;
      setSpeakingMessageIndex(index);

      audio.onended = stopSpeaking;
      audio.onerror = stopSpeaking;

      await audio.play();
    } catch (error) {
      console.error(error);
      stopSpeaking();
      alert("Не удалось озвучить ответ. Проверь Edge TTS.");
    } finally {
      if (ttsAcquired) await releaseService("tts");
    }
  };

  // Генерация видео по тексту конкретного ответа.
  const generateAvatarVideo = async (answer, photoDataUrl) => {
    if (!photoDataUrl) {
      setAvatarStatus("Сначала загрузите фотографию аватара.");
      return;
    }

    if (avatarGenerating) return;

    setAvatarGenerating(true);
    setAvatarStatus("Озвучиваю ответ...");
    setAvatarVideoUrl(null);

    let ttsAcquired = false;
    let wav2lipAcquired = false;

    try {
      await ensureService("tts");
      ttsAcquired = true;

      await ensureService("wav2lip");
      wav2lipAcquired = true;

      const audioResponse = await fetch("/edge-tts/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: cleanSpeechText(answer),
          voice: "ru-RU-SvetlanaNeural",
          response_format: "mp3",
          speed: 1.0,
        }),
      });

      if (!audioResponse.ok) {
        throw new Error(`Ошибка Edge TTS: ${audioResponse.status}`);
      }

      const audioBlob = await audioResponse.blob();
      setAvatarStatus("Создаю говорящее видео...");

      const formData = new FormData();
      formData.append("image", dataUrlToBlob(photoDataUrl), "avatar.jpg");
      formData.append("audio", audioBlob, "answer.mp3");

      const videoResponse = await fetch("/wav2lip-api/generate", {
        method: "POST",
        body: formData,
      });

      if (!videoResponse.ok) {
        let detail = `Ошибка Wav2Lip: ${videoResponse.status}`;

        try {
          const data = await videoResponse.json();
          if (data.detail) detail = data.detail;
        } catch {}

        throw new Error(detail);
      }

      const videoData = await videoResponse.json();

      if (!videoData.video_url) {
        throw new Error("Wav2Lip не вернул ссылку на видео.");
      }

      setAvatarVideoUrl(videoData.video_url);
      setAvatarStatus("Аватар отвечает");
    } catch (error) {
      console.error("Ошибка генерации видео:", error);
      setAvatarStatus("Не удалось создать видео. Фото осталось на месте.");
    } finally {
      if (wav2lipAcquired) await releaseService("wav2lip");
      if (ttsAcquired) await releaseService("tts");
      setAvatarGenerating(false);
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
    setAvatarVideoUrl(null);
  };

  const sendMessage = async () => {
    if (loading || (!message.trim() && !selectedFile)) return;

    if (!databaseReady) {
      alert("История ещё загружается. Попробуй немного позже.");
      return;
    }

    if (model === "video-model" && !avatarPhoto) {
      alert("Сначала загрузи фотографию аватара в правой панели.");
      return;
    }

    if ((model === "yolo-vision" || model === "animal-classifier") && !selectedFile) {
      alert("Сначала загрузи изображение для распознавания.");
      return;
    }

    if (
      selectedFile &&
      model !== "yolo-vision" &&
      model !== "animal-classifier"
    ) {
      alert("Прикреплять изображения можно в режимах YOLO Vision и Animal Classifier.");
      return;
    }

    const userMessage = message.trim() || (
      model === "animal-classifier"
        ? "Найди животных на этой фотографии."
        : "Найди объекты на этой фотографии."
    );

    setLoading(true);

    const searchDelay = model === "video-model"
      ? new Promise((resolve) => setTimeout(resolve, 7000))
      : Promise.resolve();

    let chatId = activeChatId;
let managedService = null;
let ollamaAcquired = false;

    try {
      let imageUrl = null;

      if (
        selectedFile &&
        (model === "yolo-vision" || model === "animal-classifier")
      ) {
        imageUrl = await fileToDataUrl(selectedFile);
      }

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

      const chatTitle = updatedMessages.length === 1
        ? (userMessage.length > 25 ? userMessage.slice(0, 25) + "..." : userMessage)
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
              { type: "text", text: item.text },
              { type: "image_url", image_url: { url: item.imageUrl } },
            ]
          : item.text,
      }));

      const isAnimalClassifier = model === "animal-classifier";
      managedService = isAnimalClassifier
        ? "animals"
        : model === "yolo-vision"
          ? "yolo"
          : null;

      if (managedService) {
        await ensureService(managedService);
      }
      if (model === "Rag_Lecture_Model" || model === "video-model") {
        const ollamaResponse = await fetch("/service-manager/ollama/ensure", {
            method: "POST",
      });

      if (!ollamaResponse.ok) {
        throw new Error("Не удалось подготовить Ollama");
      }

  ollamaAcquired = true;
}
      const response = await fetch(
  isAnimalClassifier
    ? "http://localhost:8004/v1/chat/completions"
    : model === "yolo-vision"
      ? "http://localhost:8002/v1/chat/completions"
      : "/openwebui-api/chat/completions",
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      isAnimalClassifier
        ? {
            model: "animal-classifier",
            messages: apiMessages,
            stream: false,
          }
        : {
            model: model === "yolo-vision"
              ? "yolo-vision"
              : "raglecturemodel",
            messages: apiMessages,
            stream: false,
          }
    ),
  }
);

      if (!response.ok) {
        const serviceName = model === "animal-classifier"
          ? "Animal Classifier"
          : "сервера RAG";
        throw new Error(`Ошибка ${serviceName}: ${response.status}`);
      }

      const data = await response.json();
      const answer = data.choices?.[0]?.message?.content;

      if (!answer) {
        throw new Error("Модель вернула пустой ответ");
      }

      if (model === "video-model") {
        await searchDelay;
      }

      const finalMessages = [
        ...updatedMessages,
        { role: "assistant", text: answer },
      ];

      setChats((previous) => previous.map((chat) =>
        chat.id === chatId
          ? {
              ...chat,
              messages: finalMessages,
              updatedAt: Date.now(),
            }
          : chat
      ));

      removeSelectedFile();

      if (model === "video-model") {
        generateAvatarVideo(answer, avatarPhoto);
      }
    } catch (error) {
      console.error("Ошибка отправки сообщения:", error);

      const errorMessage = {
        role: "assistant",
        text: "Не удалось выполнить запрос: " + error.message,
      };

      setChats((previous) => previous.map((chat) =>
        chat.id === chatId
          ? {
              ...chat,
              messages: [...chat.messages, errorMessage],
              updatedAt: Date.now(),
            }
          : chat
      ));

      if (!chatId) setMessage(userMessage);
    } finally {
  if (managedService) await releaseService(managedService);

  if (ollamaAcquired) {
    try {
      const response = await fetch("/service-manager/ollama/release", {
        method: "POST",
      });

      if (!response.ok) {
        console.error("Не удалось освободить Ollama");
      }
    } catch (error) {
      console.error("Ошибка освобождения Ollama:", error);
    }
  }

  setLoading(false);
}
  };


  const renderMessage = (item, index) => {
    const imageMatch = item.text?.match(/!\[[^\]]*\]\((data:image\/[^)]+)\)/);
    const cleanText = imageMatch
      ? item.text.replace(imageMatch[0], "").trim()
      : item.text;

    const isAnimalResult =
      model === "animal-classifier" && item.role === "assistant";

    const totalMatch = cleanText.match(/Всего найдено животных:\s*(\d+)|Найдено:\s*(\d+)/i);
    const totalAnimals = totalMatch
      ? Number(totalMatch[1] || totalMatch[2])
      : null;

    const animalCounts = [
      ...cleanText.matchAll(/^\s*-\s*(.+?):\s*(\d+)\s*$/gm),
    ].map((match) => ({
      name: match[1],
      count: Number(match[2]),
    }));

    const noAnimals =
      cleanText.includes("не обнаружено животных") ||
      cleanText.includes("животных не найдено");

    return (
      <>
        {isAnimalResult ? (
          <div className="animal-result">
            <div className="animal-result-heading">
              <span className="animal-result-icon">🐾</span>
              <div>
                <h3>
                  {noAnimals ? "Животные не найдены" : "Распознавание завершено"}
                </h3>
                <p>
                  {cleanText.includes("По вашему запросу")
                    ? "Результат поиска по вашему запросу"
                    : "Результат анализа фотографии"}
                </p>
              </div>
            </div>

            {totalAnimals !== null && (
              <div className="animal-total">
                <span>Всего найдено</span>
                <strong>{totalAnimals}</strong>
                <small>объектов</small>
              </div>
            )}

            {animalCounts.length > 0 && (
              <div className="animal-counts">
                <h4>По видам</h4>
                {animalCounts.map((animal) => (
                  <div className="animal-count-row" key={animal.name}>
                    <span>{animal.name}</span>
                    <strong>{animal.count}</strong>
                  </div>
                ))}
              </div>
            )}

            {noAnimals && (
              <p className="animal-empty">{cleanText}</p>
            )}
          </div>
        ) : (
          <p style={{ whiteSpace: "pre-wrap" }}>{cleanText}</p>
        )}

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
          <div className={isAnimalResult ? "animal-image-result" : ""}>
            {isAnimalResult && <h4>Обработанная фотография</h4>}
            <img
              src={imageMatch[1]}
              alt="Результат распознавания"
              style={{
                maxWidth: isAnimalResult ? "600px" : "450px",
                width: "100%",
                borderRadius: "12px",
                marginTop: "12px",
              }}
            />
          </div>
        )}

        {item.role === "assistant" && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              flexWrap: "wrap",
              marginTop: "8px",
            }}
          >
            <button
              type="button"
              onClick={() => speakMessage(item.text, index)}
              style={{
                padding: "7px 11px",
                border: "1px solid #ddd",
                borderRadius: "8px",
                background: "#fff",
                color: "#555",
                cursor: "pointer",
                fontSize: "13px",
              }}
            >
              {speakingMessageIndex === index
                ? "■ Остановить"
                : "🔊 Озвучить"}
            </button>

            {model === "video-model" && (
              <button
                type="button"
                onClick={() => generateAvatarVideo(item.text, avatarPhoto)}
                disabled={avatarGenerating || !avatarPhoto}
                style={{
                  padding: "7px 11px",
                  border: "1px solid #d9c8e9",
                  borderRadius: "8px",
                  background: avatarGenerating ? "#f2edf6" : "#fff",
                  color: "#8c62b2",
                  cursor: avatarGenerating ? "not-allowed" : "pointer",
                  fontSize: "13px",
                  opacity: avatarGenerating ? 0.6 : 1,
                }}
              >
                {avatarGenerating ? "⏳ Создаю видео..." : "🎬 Создать видео"}
              </button>
            )}
          </div>
        )}
      </>
    );
  };


  return (
    <div
      className="app"
      style={{
        display: "flex",
        height: "100vh",
        minHeight: "100vh",
        overflow: "hidden",
      }}
    >
      <aside className="sidebar">
        <div className="logo">
          <div className="logo-icon">
            <img src={logo} alt="RAG Lab" />
          </div>
          <span>RAG <b>Lab</b></span>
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
            className={`model-item ${model === "Rag_Lecture_Model" ? "selected" : ""}`}
            onClick={() => changeModel("Rag_Lecture_Model")}
          >
            <span className="model-dot blue"></span> Rag Lecture
          </button>

          <button
            className={`model-item ${model === "yolo-vision" ? "selected" : ""}`}
            onClick={() => changeModel("yolo-vision")}
          >
            <span className="model-dot green"></span> YOLO Vision
          </button>

          <button
            className={`model-item ${model === "video-model" ? "selected" : ""}`}
            onClick={() => changeModel("video-model")}
          >
            <span className="model-dot" style={{ background: "#a477d4" }}></span>
            Video Model
          </button>

          <button
            className={`model-item ${model === "animal-classifier" ? "selected" : ""}`}
            onClick={() => changeModel("animal-classifier")}
          >
            <span className="model-dot" style={{ background: "#d49a45" }}></span>
            Animal Classifier
          </button>
        </div>

        <div
          className="sidebar-section"
          style={{ flex: 1, minHeight: 0, overflowY: "auto" }}
        >
          <p className="section-title">НЕДАВНИЕ ЧАТЫ</p>

          {chats.length === 0 && (
            <p style={{ padding: "8px 10px", color: "#888", fontSize: "11px" }}>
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
                background: activeChatId === chat.id ? "#eeeeee" : "transparent",
                color: "#555",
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

      <main
        className="main"
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <header className="topbar">
          <div className="breadcrumbs">
            <span>RAG Lab</span>
            <span className="crumb-separator">/</span>
            <b>{activeChat?.title || "Новый чат"}</b>
          </div>

          <div className="topbar-right">
            <span className="status">
              <span className="status-dot"></span> Система активна
            </span>
            <button className="settings-button">⚙</button>
          </div>
        </header>



        <section
          className="chat-area"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            position: "relative",
          }}
        >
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
                Задавайте вопросы, анализируйте документы и распознавайте изображения в одном месте.
              </p>

              <div className="suggestions">
                <button
                  className="suggestion"
                  onClick={() => {
                    changeModel("Rag_Lecture_Model");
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
                  onClick={() => changeModel("yolo-vision")}
                >
                  <span>▧</span>
                  <div>
                    <b>Анализ изображений</b>
                    <small>Распознать объекты на фотографии</small>
                  </div>
                  <span className="arrow">↗</span>
                </button>

                <button
                  className="suggestion"
                  onClick={() => changeModel("video-model")}
                >
                  <span>▶</span>
                  <div>
                    <b>Говорящий аватар</b>
                    <small>Ответ по лекции с движением губ</small>
                  </div>
                  <span className="arrow">↗</span>
                </button>

                <button
                  className="suggestion"
                  onClick={() => changeModel("animal-classifier")}
                >
                  <span>🐾</span>
                  <div>
                    <b>Animal Classifier</b>
                    <small>Распознать животных на фотографии</small>
                  </div>
                  <span className="arrow">↗</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="messages">
              {messages.map((item, index) => (
                <div
                  className={`message ${item.role === "user" ? "user-message" : "assistant-message"}`}
                  key={index}
                >
                  <div className="message-avatar">
                    {item.role === "user" ? "U" : "R"}
                  </div>

                  <div className="message-content">
                    <b>{item.role === "user" ? "Вы" : "RAG Lab"}</b>
                    {renderMessage(item, index)}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="message assistant-message">
                  <div className="message-avatar">R</div>

                  <div className="message-content">
                    <b>RAG Lab</b>

                    {model === "video-model" ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "9px",
                          marginTop: "10px",
                          color: "#888",
                          fontSize: "14px",
                        }}
                      >
                        <span className="search-spinner"></span>
                        Ищу информацию...
                      </div>
                    ) : (
                      <p>Готовлю ответ...</p>
                    )}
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
                  style={{ marginLeft: "10px", cursor: "pointer" }}
                >
                  Удалить ×
                </button>
              </div>
            )}

            <textarea
              placeholder={
                model === "yolo-vision" || model === "animal-classifier"
                  ? "Загрузите изображение или напишите сообщение..."
                  : "Напишите свой вопрос..."
              }
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  sendMessage();
                }
              }}
              rows="1"
            />

            <div className="composer-bottom">
              <div className="composer-tools">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/jpg"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  hidden
                />

                <button
                  className="tool-button"
                  title="Прикрепить изображение для распознавания"
                  onClick={() => {
                    if (model === "yolo-vision" || model === "animal-classifier") {
                      fileInputRef.current?.click();
                    } else {
                      alert("Для прикрепления изображения выбери YOLO Vision или Animal Classifier.");
                    }
                  }}
                >
                  ＋
                </button>

                <button
                  className="tool-button"
                  type="button"
                  title={isListening ? "Остановить запись" : "Голосовой ввод"}
                  onClick={startVoiceInput}
                  style={{ color: isListening ? "#d33" : undefined }}
                >
                  {isListening ? "■" : "🎙"}
                </button>

                <select
                  className="model-select"
                  value={model}
                  onChange={(event) => changeModel(event.target.value)}
                >
                  <option value="Rag_Lecture_Model">Rag Lecture Model</option>
                  <option value="yolo-vision">YOLO Vision</option>
                  <option value="video-model">Video Model</option>
                  <option value="animal-classifier">Animal Classifier</option>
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

      {model === "video-model" && (
        <aside
          style={{
            width: "min(310px, 27vw)",
            minWidth: "230px",
            flexShrink: 0,
            padding: "22px 18px",
            borderLeft: "1px solid #e8e8e8",
            background: "#fafafa",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "14px",
            overflowY: "auto",
          }}
        >
          <div
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <b style={{ fontSize: "15px", color: "#333" }}>AI Аватар</b>

            <span
              style={{
                fontSize: "11px",
                color: avatarGenerating ? "#a477d4" : "#269b68",
              }}
            >
              {avatarGenerating ? "● Работает" : "● Готов"}
            </span>
          </div>

          <div
            style={{
              width: "100%",
              aspectRatio: "3 / 4",
              maxHeight: "440px",
              borderRadius: "18px",
              overflow: "hidden",
              background: "#eee",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 5px 22px rgba(0,0,0,0.08)",
            }}
          >
            {avatarVideoUrl ? (
              <video
                key={avatarVideoUrl}
                src={avatarVideoUrl}
                autoPlay
                playsInline
                controls
                onEnded={() => {
                  setAvatarVideoUrl(null);
                  setAvatarStatus("Аватар готов к следующему вопросу");
                }}
                onError={() => {
                  setAvatarVideoUrl(null);
                  setAvatarStatus("Не удалось открыть видео. Фото осталось на месте.");
                }}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  background: "#111",
                }}
              />
            ) : avatarPhoto ? (
              <img
                src={avatarPhoto}
                alt="AI-аватар"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                }}
              />
            ) : (
              <div style={{ textAlign: "center", color: "#888", padding: "20px" }}>
                <div style={{ fontSize: "54px", marginBottom: "12px" }}>👤</div>
                <p style={{ fontSize: "13px" }}>Здесь будет ваш аватар</p>
              </div>
            )}
          </div>

          <p
            style={{
              fontSize: "12px",
              color: "#777",
              textAlign: "center",
              minHeight: "34px",
              lineHeight: 1.5,
            }}
          >
            {avatarStatus}
          </p>

          {avatarGenerating && (
            <div
              style={{
                width: "100%",
                background: "#eee",
                borderRadius: "20px",
                height: "5px",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: "65%",
                  height: "100%",
                  background: "#a477d4",
                  borderRadius: "20px",
                  animation: "avatarProgress 2s ease-in-out infinite alternate",
                }}
              />
            </div>
          )}

          <input
            type="file"
            accept="image/jpeg,image/png,image/jpg"
            ref={avatarInputRef}
            onChange={changeAvatar}
            hidden
          />

          <button
            onClick={() => avatarInputRef.current?.click()}
            style={{
              width: "100%",
              padding: "11px 14px",
              border: "1px solid #ddd",
              borderRadius: "10px",
              background: "#fff",
              color: "#444",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {avatarPhoto ? "Изменить фотографию" : "＋ Загрузить фотографию"}
          </button>

          <p
            style={{
              fontSize: "11px",
              color: "#999",
              textAlign: "center",
              lineHeight: 1.5,
            }}
          >
            Фотография сохранится в этом браузере и будет использоваться для ответов Video Model.
          </p>
        </aside>
      )}

      <style>{`
        @keyframes avatarProgress {
          from { width: 20%; }
          to { width: 95%; }
        }

        @keyframes searchRotate {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }

        .search-spinner {
          display: inline-block;
          width: 15px;
          height: 15px;
          border: 2px solid #e2d6ed;
          border-top-color: #a477d4;
          border-radius: 50%;
          animation: searchRotate 0.8s linear infinite;
          flex-shrink: 0;
        }

        @media (max-width: 900px) {
          .app > aside:last-of-type {
            width: 220px !important;
            min-width: 190px !important;
          }
        }
      `}</style>
    </div>
  );
}

export default App;

