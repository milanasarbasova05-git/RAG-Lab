from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import requests
import base64
import time
import uuid
import cv2
import numpy as np

app = FastAPI(title="YOLO Vision API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

YOLO_API = "http://localhost:8005"


class ChatRequest(BaseModel):
    model: str
    messages: list
    stream: bool = False


@app.get("/v1/models")
def list_models():
    return {
        "object": "list",
        "data": [
            {
                "id": "yolo-vision",
                "object": "model",
                "created": int(time.time()),
                "owned_by": "local"
            }
        ]
    }


@app.post("/v1/chat/completions")
async def chat_completions(req: ChatRequest):

    content = req.messages[-1].get("content", "")

    image_data = None

    # Получаем фотографию из сообщения
    if isinstance(content, list):
        for item in content:
            if item.get("type") == "image_url":
                image_url = item["image_url"]["url"]

                if "base64," in image_url:
                    encoded = image_url.split("base64,", 1)[1]
                    image_data = base64.b64decode(encoded)

    answer = ""
    encoded_image = None

    if image_data is None:
        answer = "Пожалуйста, прикрепите фотографию для распознавания кошек."

    else:
        try:
            response = requests.post(
                f"{YOLO_API}/detect",
                files={
                    "file": ("image.jpg", image_data, "image/jpeg")
                },
                timeout=120
            )

            response.raise_for_status()
            result = response.json()

            cats = [
                obj for obj in result.get("objects", [])
                if obj.get("class") == "cat"
                and obj.get("confidence", 0) >= 0.25
            ]

            cat_count = len(cats)

            answer = f"На фотографии найдено кошек: {cat_count}."

            if cats:
                details = []

                for i, cat in enumerate(cats, 1):
                    confidence = cat.get("confidence", 0)

                    details.append(
                        f"Кошка {i}: уверенность {confidence:.1%}"
                    )

                answer += "\n" + "\n".join(details)

            image_array = np.frombuffer(
                image_data,
                dtype=np.uint8
            )

            image = cv2.imdecode(
                image_array,
                cv2.IMREAD_COLOR
            )

            if image is None:
                raise ValueError("Не удалось открыть изображение.")

            for i, cat in enumerate(cats, 1):

                bbox = cat.get("bbox", {})

                x1 = int(bbox.get("x1", 0))
                y1 = int(bbox.get("y1", 0))
                x2 = int(bbox.get("x2", 0))
                y2 = int(bbox.get("y2", 0))

                cv2.rectangle(
                    image,
                    (x1, y1),
                    (x2, y2),
                    (0, 255, 0),
                    3
                )

                confidence = cat.get("confidence", 0)

                label = f"Cat {i}: {confidence:.1%}"

                cv2.putText(
                    image,
                    label,
                    (x1, max(y1 - 10, 20)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.7,
                    (0, 255, 0),
                    2
                )

            success, buffer = cv2.imencode(
                ".jpg",
                image
            )

            if not success:
                raise ValueError("Не удалось сохранить обработанное изображение.")

            encoded_image = base64.b64encode(
                buffer.tobytes()
            ).decode("utf-8")

        except Exception as error:
            answer = f"Ошибка распознавания: {error}"
            encoded_image = None

    if encoded_image:
        message_content = (
            answer
            + "\n\n![Фото с обнаруженными кошками]"
            + f"(data:image/jpeg;base64,{encoded_image})"
        )
    else:
        message_content = answer

    return {
        "id": f"chatcmpl-{uuid.uuid4()}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": req.model,
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": message_content
                },
                "finish_reason": "stop"
            }
        ],
        "usage": {
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "total_tokens": 0
        }
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8002
    )
