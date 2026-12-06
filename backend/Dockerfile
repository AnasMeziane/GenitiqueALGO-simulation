# RouteLab API: FastAPI + the Python optimization engine.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY routelab ./routelab
COPY scripts ./scripts
COPY data ./data
COPY pyproject.toml .

# Offline by default: the bundled Marrakech graph is used and nothing is downloaded.
ENV ROUTELAB_ALLOW_OSM_DOWNLOAD=0 \
    ROUTELAB_PRELOAD_GRAPHS=1

EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')" || exit 1
CMD ["uvicorn", "routelab.api.app:app", "--host", "0.0.0.0", "--port", "8000"]
