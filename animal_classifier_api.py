import base64
import re

import cv2
import numpy as np
import requests

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel


app = FastAPI(title="Animal Classifier API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

YOLO_API = "http://localhost:8005"

ANIMAL_CLASSES = {
    "bird": "Птица",
    "cat": "Кошка",
    "dog": "Собака",
    "horse": "Лошадь",
    "sheep": "Овца",
    "cow": "Корова",
    "elephant": "Слон",
    "bear": "Медведь",
    "zebra": "Зебра",
    "giraffe": "Жираф",
}

CONFIDENCE_THRESHOLD = 0.25
IOU_THRESHOLD = 0.5


ANIMAL_SYNONYMS = {
    "bird": [
        "птиц", "птица", "птицы", "птицу",
        "птичек", "птичка", "птички",
    ],
    "cat": [
        "кошек", "кошка", "кошки", "кошку",
        "кот", "кота", "коты", "котов",
        "котик", "котики", "котиков",
    ],
    "dog": [
        "собак", "собака", "собаки", "собаку",
        "пёс", "пса", "псы", "псов",
        "пес", "песик", "собачка",
    ],
    "horse": [
        "лошадь", "лошади",
        "лошадей", "конь", "коня", "кони",
    ],
    "sheep": [
        "овец", "овца", "овцы", "овцу",
        "баран", "барана", "бараны",
        "баранов", "ягненок", "ягненка",
    ],
    "cow": [
        "коров", "корова", "коровы", "корову",
        "бык", "быка", "быки", "быков",
        "теленок", "теленка",
    ],
    "elephant": [
        "слон", "слона", "слоны", "слонов",
        "слониха", "слониху",
    ],
    "bear": [
        "медведь", "медведя",
        "медведи", "медведей", "мишек", "мишка",
    ],
    "zebra": [
        "зебр", "зебра", "зебры", "зебру",
    ],
    "giraffe": [
        "жираф", "жирафа", "жирафы", "жирафов",
    ],
}

class ChatRequest(BaseModel):
    messages: list


def extract_image(message):
    content = message.get("content", [])

    if isinstance(content, str):
        return None

    for item in content:
        if item.get("type") != "image_url":
            continue

        image_url = item.get("image_url", {}).get("url", "")

        match = re.match(
            r"data:image/[^;]+;base64,(.+)",
            image_url,
            re.DOTALL,
        )

        if match:
            return base64.b64decode(match.group(1))

    return None


def extract_text(message):
    content = message.get("content", "")

    if isinstance(content, str):
        return content

    if isinstance(content, list):
        return " ".join(
            item.get("text", "")
            for item in content
            if item.get("type") == "text"
        )

    return ""


def find_requested_animals(text):
    text = text.lower().replace("ё", "е")
    found_classes = set()

    for class_name, synonyms in ANIMAL_SYNONYMS.items():
        for synonym in synonyms:
            synonym = synonym.replace("ё", "е")

            if re.search(
                r"(?<![а-яa-z])" + re.escape(synonym) + r"[а-яa-z]*",
                text,
            ):
                found_classes.add(class_name)
                break

    return found_classes


def calculate_iou(box1, box2):
    x1 = max(box1["x1"], box2["x1"])
    y1 = max(box1["y1"], box2["y1"])
    x2 = min(box1["x2"], box2["x2"])
    y2 = min(box1["y2"], box2["y2"])

    intersection = max(0, x2 - x1) * max(0, y2 - y1)

    area1 = (
        max(0, box1["x2"] - box1["x1"])
        * max(0, box1["y2"] - box1["y1"])
    )

    area2 = (
        max(0, box2["x2"] - box2["x1"])
        * max(0, box2["y2"] - box2["y1"])
    )

    union = area1 + area2 - intersection

    if union <= 0:
        return 0

    return intersection / union


def remove_duplicate_detections(animals):
    animals = sorted(
        animals,
        key=lambda animal: animal["confidence"],
        reverse=True,
    )

    filtered = []

    for animal in animals:
        duplicate = False

        for selected in filtered:
            if animal["class"] != selected["class"]:
                continue

            if calculate_iou(
                animal["bbox"],
                selected["bbox"],
            ) > IOU_THRESHOLD:
                duplicate = True
                break

        if not duplicate:
            filtered.append(animal)

    return filtered


def analyze_image(image_bytes, requested_classes=None):
    response = requests.post(
        f"{YOLO_API}/detect",
        files={
            "file": ("image.jpg", image_bytes, "image/jpeg")
        },
        timeout=120,
    )

    response.raise_for_status()
    result = response.json()

    image_array = np.frombuffer(image_bytes, np.uint8)
    image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)

    if image is None:
        raise ValueError("Не удалось открыть изображение")

    animals = []

    for obj in result.get("objects", []):
        class_name = obj.get("class")
        confidence = float(obj.get("confidence", 0))

        if class_name not in ANIMAL_CLASSES:
            continue

        if confidence < CONFIDENCE_THRESHOLD:
            continue

        if requested_classes and class_name not in requested_classes:
            continue

        bbox = obj["bbox"]

        x1 = max(0, min(int(bbox["x1"]), image.shape[1] - 1))
        y1 = max(0, min(int(bbox["y1"]), image.shape[0] - 1))
        x2 = max(0, min(int(bbox["x2"]), image.shape[1] - 1))
        y2 = max(0, min(int(bbox["y2"]), image.shape[0] - 1))

        if x2 <= x1 or y2 <= y1:
            continue

        animals.append({
            "class": class_name,
            "name": ANIMAL_CLASSES[class_name],
            "confidence": confidence,
            "bbox": {
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
            },
        })

    animals = remove_duplicate_detections(animals)

    for animal in animals:
        bbox = animal["bbox"]

        x1 = bbox["x1"]
        y1 = bbox["y1"]
        x2 = bbox["x2"]
        y2 = bbox["y2"]

        cv2.rectangle(
            image,
            (x1, y1),
            (x2, y2),
            (0, 200, 0),
            3,
        )

        cv2.putText(
            image,
            f'{animal["name"]} {animal["confidence"]:.0%}',
            (x1, max(y1 - 10, 25)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.7,
            (0, 200, 0),
            2,
        )

    success, encoded_image = cv2.imencode(".jpg", image)

    if not success:
        raise ValueError("Не удалось обработать изображение")

    image_base64 = base64.b64encode(
        encoded_image.tobytes()
    ).decode("utf-8")

    return animals, image_base64


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "model": "yolov5s.pt",
        "model_ready": True,
        "animal_classes": list(ANIMAL_CLASSES.keys()),
    }


@app.get("/v1/models")
def models():
    return {
        "object": "list",
        "data": [
            {
                "id": "animal-classifier",
                "object": "model",
                "owned_by": "rag-lab",
            }
        ],
    }


@app.post("/v1/chat/completions")
def chat_completions(request: ChatRequest):
    try:
        image_bytes = None
        user_text = ""

        for message in reversed(request.messages):
            if message.get("role") != "user":
                continue

            if not user_text:
                user_text = extract_text(message)

            image_bytes = extract_image(message)

            if image_bytes:
                break

        if not image_bytes:
            return make_response(
                "Прикрепите фотографию для распознавания животных."
            )

        requested_classes = find_requested_animals(user_text)

        animals, processed_image = analyze_image(
            image_bytes,
            requested_classes if requested_classes else None,
        )

        counts = {}

        for animal in animals:
            name = animal["name"]
            counts[name] = counts.get(name, 0) + 1

        if requested_classes:
            requested_names = [
                ANIMAL_CLASSES[class_name]
                for class_name in requested_classes
            ]

            if animals:
                lines = [
                    "По вашему запросу выполнен поиск!",
                    "",
                    f"Искомые животные: {', '.join(requested_names)}",
                    f"Найдено: {len(animals)}",
                    "",
                    "Результаты:",
                ]

                for name, count in counts.items():
                    lines.append(f"- {name}: {count}")
            else:
                lines = [
                    "По вашему запросу животных не найдено.",
                    "",
                    f"Искали: {', '.join(requested_names)}",
                ]

        elif animals:
            lines = [
                "Распознавание животных завершено!",
                "",
                f"Всего найдено животных: {len(animals)}",
                "",
                "Результаты:",
            ]

            for name, count in counts.items():
                lines.append(f"- {name}: {count}")
        else:
            lines = [
                "На фотографии не обнаружено животных "
                "из поддерживаемых моделью классов."
            ]

        answer = "\n".join(lines)

        answer += (
            "\n\n![Результат распознавания]"
            f"(data:image/jpeg;base64,{processed_image})"
        )

        return make_response(answer)

    except Exception as error:
        return make_response(
            f"Ошибка распознавания: {str(error)}"
        )


def make_response(answer):
    return {
        "id": "animal-classifier-response",
        "object": "chat.completion",
        "created": 0,
        "model": "animal-classifier",
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": answer,
                },
                "finish_reason": "stop",
            }
        ],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8004,
    )
