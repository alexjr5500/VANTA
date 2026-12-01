FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json gateway.mjs gateway.test.mjs server.mjs ./
RUN node --test gateway.test.mjs
USER node
CMD ["node","server.mjs"]
