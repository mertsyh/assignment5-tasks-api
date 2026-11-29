# Mehmet Mert Seyhan, 2300007247
FROM denoland/deno:2.9.7 AS dependencies
WORKDIR /app
COPY deno.json deno.lock ./
RUN deno ci --prod --skip-types

FROM dependencies AS application
COPY src/ ./src/
COPY drizzle/ ./drizzle/
RUN deno cache --frozen src/main.ts

FROM denoland/deno:2.9.7
WORKDIR /app
ENV APP_ENV=production \
    PORT=8000 \
    DATABASE_URL=file:/data/tasks.db \
    UPLOAD_DIR=/data/uploads \
    KV_PATH=/data/cache/tasks-cache.sqlite3
COPY --from=application /deno-dir/ /deno-dir/
COPY --from=application /app/deno.json /app/deno.lock ./
COPY --from=application /app/src/ ./src/
COPY --from=application /app/drizzle/ ./drizzle/
RUN mkdir -p /data/uploads /data/cache && chown -R deno:deno /data
USER deno
EXPOSE 8000
VOLUME ["/data"]
CMD ["run", "--cached-only", "--frozen", "--no-prompt", "--unstable-cron", "--unstable-kv", "--allow-net=0.0.0.0:8000", "--allow-read", "--allow-write=/data", "--allow-env", "--allow-ffi=/deno-dir", "--allow-sys", "src/main.ts"]
