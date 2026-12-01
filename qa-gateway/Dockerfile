FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json gateway.mjs gateway.test.mjs server.mjs private-probe.mjs synthetic-accounts.mjs synthetic-accounts.test.mjs ./
RUN node --check private-probe.mjs && node --check synthetic-accounts.mjs && node --test gateway.test.mjs synthetic-accounts.test.mjs
USER node
CMD ["node","server.mjs"]
