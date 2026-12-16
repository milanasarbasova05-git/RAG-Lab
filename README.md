# RAG Lab
RAG Lab - проект с локальными ИИ-моделями, веб-интерфейсом, системой поиска по документам и модулем компьютерного зрения.
# Возможности

- **RAG-ассистент** — ответы на вопросы по загруженным документам.
- **Векторный поиск** — поиск релевантных фрагментов с использованием PostgreSQL и pgvector.
- **Локальные языковые модели** — генерация ответов через Ollama.
- **Веб-интерфейс** — взаимодействие с моделями через React-приложение.
- **Голосовые ответы** — озвучивание текста с помощью Edge TTS.
- **Видеоаватар** — синхронизация движений губ с аудио через Wav2Lip.
- **Распознавание изображений** — обнаружение и классификация животных с помощью YOLO.

## Технологии

| Направление | Технологии |
|---|---|
| Backend | Python, FastAPI |
| Frontend | React, JavaScript, Vite |
| База данных | PostgreSQL, pgvector |
| Языковые модели | Ollama, Qwen 2.5, Llama 3.2 |
| Эмбеддинги | nomic-embed-text |
| Компьютерное зрение | YOLOv5 |
| Голос | Edge TTS |
| Видеоаватар | Wav2Lip |
| Инфраструктура | Docker |

## Структура проекта

```text
RAG-Lab/
├── images/                  # Изображения
├── kursovaya_animals/       # Модель распознавания животных
├── rag-lab-ui/              # Веб-интерфейс React
├── create_rag_lab.py        # Индексация документов
├── rag_answer_lab.py        # Генерация ответов RAG
├── evaluate_rag.py          # Оценка RAG
├── init_rag.sql             # Инициализация БД
├── lecture.txt              # Материал для поиска
├── animal_classifier_api.py # API классификации животных
├── yolo_vision_api.py       # API компьютерного зрения
├── find_cats.py             # Поиск изображений кошек
├── test_cat_api.py          # Тестирование API
├── service_manager.py       # Управление сервисами
├── custom.css               # Стили Open WebUI
└── requirements.txt         # Python-зависимости
```

## Установка и запуск

### Требования

- Python 3.10+
- Node.js и npm
- Docker
- Ollama
- PostgreSQL с расширением pgvector

### Клонирование репозитория

```bash
git clone https://github.com/milanasarbasova05-git/RAG-Lab.git
cd RAG-Lab
```

### Установка Python-зависимостей

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

### Установка моделей Ollama

```bash
ollama pull qwen2.5:3b
ollama pull nomic-embed-text
```

### Запуск веб-интерфейса

```bash
cd rag-lab-ui
npm install
npm run dev
```

Локальный адрес приложения будет указан в терминале после запуска.
