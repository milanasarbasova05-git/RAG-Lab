
import requests
import json

API_URL = "http://localhost:8001"


def check_yolo():
    try:
        response = requests.get(f"{API_URL}/health", timeout=10)
        response.raise_for_status()

        print("YOLO API доступен!")
        print(json.dumps(response.json(), indent=4, ensure_ascii=False))

    except requests.exceptions.RequestException as error:
        print("Ошибка подключения к YOLO:", error)


if __name__ == "__main__":
    check_yolo()
