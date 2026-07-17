FROM python:3.11-slim

WORKDIR /app

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./backend/
COPY frontend/ ./frontend/

WORKDIR /app/backend

# Render/Railway/Fly all inject $PORT - fall back to 8000 for local docker run
ENV PORT=8000
CMD uvicorn main:app --host 0.0.0.0 --port ${PORT}
