FROM node:24-bookworm-slim AS frontend
WORKDIR /build
RUN npm install -g pnpm@11.25.0
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ .
RUN pnpm build

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATABASE_URL=sqlite:////data/bloom.sqlite FRONTEND_DIST=/app/frontend/dist
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app /app/backend/app
COPY docker-start.py /app/docker-start.py
COPY --from=frontend /build/dist /app/frontend/dist
COPY frontend/src/plantAtlas.json /app/frontend/src/plantAtlas.json
RUN mkdir /data && chown 10001:10001 /data
USER 10001:10001
WORKDIR /app/backend
EXPOSE 8000
CMD ["python", "/app/docker-start.py"]
