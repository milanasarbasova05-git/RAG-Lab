
import requests
import cv2
from pathlib import Path

API_URL = "http://localhost:8001"

# Путь к фотографии
image_path = Path(__file__).parent / "images" / "cat.jpg"

# Отправляем фотографию в YOLO API
with open(image_path, "rb") as image:
    response = requests.post(
        f"{API_URL}/detect",
        files={"file": ("cat.jpg", image, "image/jpeg")}
    )

response.raise_for_status()
data = response.json()

# Открываем исходную фотографию
img = cv2.imread(str(image_path))

if img is None:
    raise ValueError("Не удалось открыть фотографию!")

cat_count = 0

# Обрабатываем найденные объекты
for obj in data["objects"]:
    if obj["class"] == "cat":
        confidence = obj["confidence"]

        if confidence < 0.5:
            continue

        bbox = obj["bbox"]

        x1 = bbox["x1"]
        y1 = bbox["y1"]
        x2 = bbox["x2"]
        y2 = bbox["y2"]

        # Рисуем зелёную рамку
        cv2.rectangle(
            img,
            (x1, y1),
            (x2, y2),
            (0, 255, 0),
            3
        )

        # Подписываем найденную кошку
        cv2.putText(
            img,
            f"Cat {confidence:.2f}",
            (x1, max(y1 - 10, 20)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.7,
            (0, 255, 0),
            2
        )

        cat_count += 1

# Сохраняем результат
result_path = Path(__file__).parent / "result_image.jpg"
cv2.imwrite(str(result_path), img)

print("Распознавание завершено!")
print(f"Найдено кошек: {cat_count}")
print(f"Результат сохранён: {result_path}")
