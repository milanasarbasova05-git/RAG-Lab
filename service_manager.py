import asyncio
import subprocess
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

import psutil
import requests
from fastapi import FastAPI, HTTPException

ROOT = Path(r"D:\RAG_Lab")
PYTHON = ROOT / ".venv" / "Scripts" / "python.exe"

WAV2LIP_ROOT = Path(r"D:\Wav2Lip")
WAV2LIP_PYTHON = WAV2LIP_ROOT / ".venv" / "Scripts" / "python.exe"

IDLE_TIMEOUT = 300
CHECK_INTERVAL = 15

OLLAMA_URL = "http://127.0.0.1:11434"
ollama_lock = threading.Lock()
ollama_active_requests = 0
ollama_last_used = time.time()

SERVICES = {
    "yolo": {
        "containers": ["yolo-api"],
        "command": [str(PYTHON), "yolo_vision_api.py"],
        "cwd": ROOT,
        "port": 8002,
        "health": "http://127.0.0.1:8002/v1/models",
    },
    "animals": {
        "containers": ["animal-yolo-api"],
        "command": [str(PYTHON), "animal_classifier_api.py"],
        "cwd": ROOT,
        "port": 8004,
        "health": "http://127.0.0.1:8004/health",
    },
    "tts": {
        "containers": ["edge-tts-fixed"],
        "health": "http://127.0.0.1:5050/v1/models",
    },
    "wav2lip": {
        "command": [
            str(WAV2LIP_PYTHON),
            "-m", "uvicorn",
            "wav2lip_api:app",
            "--host", "0.0.0.0",
            "--port", "8003",
        ],
        "cwd": WAV2LIP_ROOT,
        "port": 8003,
        "health": "http://127.0.0.1:8003/health",
    },
}

processes = {}
started_by_manager = set()
managed_containers = {}
last_used = {}
active_requests = {}


def container_running(name):
    result = subprocess.run(
        ["docker", "inspect", "-f", "{{.State.Running}}", name],
        capture_output=True,
        text=True,
        timeout=10,
    )
    return result.returncode == 0 and result.stdout.strip() == "true"


def docker_action(action, container):
    result = subprocess.run(
        ["docker", action, container],
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode != 0:
        message = result.stderr.strip() or result.stdout.strip()
        raise RuntimeError(message or f"Docker {action} failed")


def port_is_open(port):
    try:
        for connection in psutil.net_connections(kind="inet"):
            if (
                connection.laddr
                and connection.laddr.port == port
                and connection.status == psutil.CONN_LISTEN
            ):
                return True
    except psutil.AccessDenied:
        pass
    return False


def start_process(name, config):
    if not config.get("command"):
        return
    if port_is_open(config["port"]):
        return

    process = subprocess.Popen(
        config["command"],
        cwd=str(config["cwd"]),
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
    )
    processes[name] = process
    started_by_manager.add(name)


def wait_until_ready(name, timeout=90):
    config = SERVICES[name]
    health = config.get("health")
    if not health:
        return

    deadline = time.time() + timeout
    while time.time() < deadline:
        process = processes.get(name)
        if process and process.poll() is not None:
            raise RuntimeError(
                f"Service {name} process exited with code {process.returncode}"
            )

        try:
            response = requests.get(health, timeout=3)
            if response.ok:
                return
        except requests.RequestException:
            pass

        time.sleep(2)

    raise RuntimeError(f"Service {name} did not respond within {timeout} seconds")


def ensure_service(name):
    if name not in SERVICES:
        raise ValueError(f"Unknown service: {name}")

    config = SERVICES[name]
    active_requests[name] = active_requests.get(name, 0) + 1
    last_used[name] = time.time()

    try:
        for container in config.get("containers", []):
            if not container_running(container):
                docker_action("start", container)
                managed_containers.setdefault(name, set()).add(container)

        start_process(name, config)
        wait_until_ready(name)
        last_used[name] = time.time()
    except Exception:
        active_requests[name] = max(0, active_requests.get(name, 1) - 1)
        last_used[name] = time.time()
        raise


def release_service(name):
    if name not in SERVICES:
        return

    active_requests[name] = max(0, active_requests.get(name, 0) - 1)
    last_used[name] = time.time()


def stop_service(name):
    if name not in SERVICES:
        return

    process = processes.get(name)

    if name in started_by_manager and process:
        if process.poll() is None:
            try:
                parent = psutil.Process(process.pid)
                for child in parent.children(recursive=True):
                    child.terminate()
                parent.terminate()

                try:
                    parent.wait(timeout=10)
                except psutil.TimeoutExpired:
                    parent.kill()
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass

        processes.pop(name, None)
        started_by_manager.discard(name)

    for container in list(managed_containers.get(name, set())):
        try:
            docker_action("stop", container)
        except Exception as error:
            print(f"Could not stop container {container}: {error}")

    managed_containers.pop(name, None)
    last_used.pop(name, None)
    active_requests.pop(name, None)


def acquire_ollama():
    global ollama_active_requests, ollama_last_used

    with ollama_lock:
        try:
            response = requests.get(f"{OLLAMA_URL}/api/version", timeout=5)
            response.raise_for_status()
        except requests.RequestException as error:
            raise RuntimeError(
                "Ollama недоступна. Проверь, что контейнер ollama запущен."
            ) from error

        ollama_active_requests += 1
        ollama_last_used = time.time()


def release_ollama_request():
    global ollama_active_requests, ollama_last_used

    with ollama_lock:
        ollama_active_requests = max(0, ollama_active_requests - 1)
        ollama_last_used = time.time()


def unload_ollama_models():
    global ollama_last_used

    try:
        response = requests.get(f"{OLLAMA_URL}/api/ps", timeout=10)
        response.raise_for_status()
        models = response.json().get("models", [])
    except (requests.RequestException, ValueError) as error:
        print(f"Could not get Ollama loaded models: {error}")
        return

    if not models:
        print("Ollama idle: no models are loaded.")
        ollama_last_used = time.time()
        return

    for model in models:
        model_name = model.get("name") or model.get("model")
        if not model_name:
            continue

        try:
            unload_response = requests.post(
                f"{OLLAMA_URL}/api/generate",
                json={
                    "model": model_name,
                    "keep_alive": 0,
                },
                timeout=60,
            )

            if not unload_response.ok:
                unload_response = requests.post(
                    f"{OLLAMA_URL}/api/embed",
                    json={
                        "model": model_name,
                        "input": " ",
                        "keep_alive": 0,
                    },
                    timeout=60,
                )

            if unload_response.ok:
                print(f"Ollama model unloaded: {model_name}")
            else:
                print(
                    f"Could not unload Ollama model {model_name}: "
                    f"{unload_response.status_code} {unload_response.text[:300]}"
                )
        except requests.RequestException as error:
            print(f"Could not unload Ollama model {model_name}: {error}")

    ollama_last_used = time.time()


async def idle_monitor():
    global ollama_last_used

    while True:
        await asyncio.sleep(CHECK_INTERVAL)
        now = time.time()
        managed_names = started_by_manager | set(managed_containers.keys())

        for name in list(managed_names):
            idle_for = now - last_used.get(name, now)
            if (
                idle_for >= IDLE_TIMEOUT
                and active_requests.get(name, 0) == 0
            ):
                stop_service(name)

        # The Ollama container is deliberately never stopped by this manager.
        # Only models currently loaded in Ollama are unloaded after idle time.
        with ollama_lock:
            ollama_idle_for = now - ollama_last_used
            if (
                ollama_idle_for >= IDLE_TIMEOUT
                and ollama_active_requests == 0
            ):
                unload_ollama_models()


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(idle_monitor())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(
    title="RAG Lab Service Manager",
    lifespan=lifespan,
)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/ensure/{name}")
def ensure(name: str):
    try:
        ensure_service(name)
        return {"status": "ok", "service": name}
    except Exception as error:
        raise HTTPException(status_code=500, detail=str(error))


@app.post("/release/{name}")
def release(name: str):
    release_service(name)
    return {"status": "ok", "service": name}


@app.post("/ollama/ensure")
def ensure_ollama():
    try:
        acquire_ollama()
        return {
            "status": "ok",
            "service": "ollama",
            "active_requests": ollama_active_requests,
        }
    except Exception as error:
        raise HTTPException(status_code=503, detail=str(error))


@app.post("/ollama/release")
def release_ollama_endpoint():
    release_ollama_request()
    return {
        "status": "ok",
        "service": "ollama",
        "active_requests": ollama_active_requests,
    }


@app.get("/status")
def status():
    result = {}

    for name, config in SERVICES.items():
        local_running = (
            port_is_open(config["port"])
            if config.get("port")
            else False
        )
        containers_running = any(
            container_running(container)
            for container in config.get("containers", [])
        )

        result[name] = {
            "running": local_running or containers_running,
            "started_by_manager": name in started_by_manager,
            "containers_started_by_manager": list(
                managed_containers.get(name, set())
            ),
            "active_requests": active_requests.get(name, 0),
        }

    try:
        ollama_running = requests.get(
            f"{OLLAMA_URL}/api/version", timeout=3
        ).ok
    except requests.RequestException:
        ollama_running = False

    with ollama_lock:
        result["ollama"] = {
            "running": ollama_running,
            "container_managed": False,
            "active_requests": ollama_active_requests,
            "idle_seconds": int(max(0, time.time() - ollama_last_used)),
            "idle_timeout": IDLE_TIMEOUT,
        }

    return result