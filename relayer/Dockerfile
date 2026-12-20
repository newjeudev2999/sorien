# Build from the repo root: docker build -f relayer/Dockerfile .
FROM node:22-slim
WORKDIR /sorien
COPY package.json ./
COPY app/package.json app/package-lock.json app/
RUN cd app && npm ci && cd .. && ln -s app/node_modules node_modules
COPY app/src/zk app/src/zk
COPY relayer relayer
USER node
CMD ["node_modules/.bin/tsx", "relayer/main.ts"]
