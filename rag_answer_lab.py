import time
import psycopg
import requests

OLLAMA_URL = "http://localhost:11434"
EMBED_MODEL = "nomic-embed-text"
CHAT_MODEL = "qwen2.5:3b"

DB_CONFIG = dict(
    host="127.0.0.1",
    port=5433,
    dbname="ragdb",
    user="raguser",
    password=os.getenv("DB_PASSWORD"),
)


def get_embedding(text: str):
    response = requests.post(
        f"{OLLAMA_URL}/api/embeddings",
        json={
            "model": EMBED_MODEL,
            "prompt": text,
        },
        timeout=120,
    )
    response.raise_for_status()
    return response.json()["embedding"]


def retrieve_context(question: str, k=3):
    embedding = get_embedding(question)
    embedding_str = "[" + ",".join(map(str, embedding)) + "]"

    print(f"DEBUG: embedding length = {len(embedding)}")
    print(f"DEBUG: embedding_str[:120] = {embedding_str[:120]}")
    print(f"DEBUG: k = {k}")

    try:
        with psycopg.connect(**DB_CONFIG) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        title,
                        chunk_number,
                        content,
                        embedding <=> %s::vector AS distance
                    FROM documents
                    ORDER BY embedding <=> %s::vector
                    LIMIT %s
                    """,
                    (embedding_str, embedding_str, k),
                )
                rows = cur.fetchall()
                print(f"DEBUG: found {len(rows)} rows")
                return rows
    except Exception as e:
        print(f"DEBUG ERROR: {type(e).__name__}: {e}")
        return []


def build_prompt(question: str, context_rows):
    blocks = []

    for title, chunk_number, content, distance in context_rows:
        blocks.append(
            f"[Источник: {title}, chunk={chunk_number}, distance={distance:.4f}]\n"
            f"{content}"
        )

    context = "\n\n".join(blocks)

    system = (
        "Ты RAG-ассистент. "
        "Отвечай только на основании предоставленного контекста. "
        "Если ответа в контексте нет, ответь: "
        "'В предоставленном контексте ответа нет.' "
        "Не придумывай факты."
    )

    user = f"""Вопрос:
{question}

Контекст:
{context}
"""
    return system, user


def ask_ollama(system: str, user: str):
    try:
        response = requests.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": CHAT_MODEL,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "stream": False,
            },
            timeout=300,
        )
        response.raise_for_status()
        return response.json()["message"]["content"]
    except Exception as e:
        return f"Ошибка при обращении к Ollama: {e}"


def rag_answer(question: str, k=3):
    started = time.perf_counter()

    context_rows = retrieve_context(question, k=k)
    system, user = build_prompt(question, context_rows)
    answer = ask_ollama(system, user)

    elapsed = time.perf_counter() - started

    return {
        "question": question,
        "answer": answer,
        "context": context_rows,
        "time": elapsed,
    }


if __name__ == "__main__":
    question = input("Введите вопрос: ").strip()
    k = int(input("Top-K [3]: ").strip() or "3")

    result = rag_answer(question, k)

    print("\n=== НАЙДЕННЫЕ ЧАНКИ ===")
    for title, chunk_number, content, distance in result["context"]:
        print(
            f"\n{title}, chunk={chunk_number}, "
            f"distance={distance:.4f}"
        )
        print(content[:500])

    print("\n=== ОТВЕТ ===")
    print(result["answer"])

    print(f"\nВремя: {result['time']:.2f} сек.")