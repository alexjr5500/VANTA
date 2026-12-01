FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json gateway.mjs gateway.test.mjs server.mjs private-probe.mjs ./
RUN node --check private-probe.mjs && node --test gateway.test.mjs
USER node
CMD ["node","server.mjs"]
