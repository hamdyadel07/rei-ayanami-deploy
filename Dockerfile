FROM node:24-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN git clone https://github.com/youssf354/Rei-Ayanami-Bot.git . \
 && git checkout 0394a7921b4802c602334474ce476d4c72ad3eb1 \
 && rm -rf .git

COPY profile /app/profile
COPY welcome_natasha.png /app/image/welcome_natasha.png
COPY patch.mjs /app/patch.mjs
RUN node /app/patch.mjs

RUN npm install --omit=dev --no-audit --no-fund

ENV NODE_ENV=production

CMD ["node", "index.js"]
