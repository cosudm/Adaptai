FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && mkdir -p /app/data && chown -R node:node /app
COPY --chown=node:node server.mjs orchestrator.mjs e2b-provider.mjs preview-proxy.mjs ./
USER node
ENV ADAPTAI_BIND_HOST=0.0.0.0
ENV ADAPTAI_STATE_FILE=/app/data/sessions.json
EXPOSE 8787
CMD ["node","server.mjs"]
