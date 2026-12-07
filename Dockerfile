# 노무법인 나인 사이트 (가상 사무실 포함) — Google Cloud Run 배포용
# Cloud Run이 PORT 환경변수(기본 8080)를 넣어 주고, 서버는 그 포트로 뜬다.
FROM node:22-slim

WORKDIR /app

# 의존성 먼저 설치 (코드만 바뀌면 이 단계는 캐시 재사용)
COPY package.json ./
RUN npm install --no-audit --no-fund

# 사이트 빌드 (dist/)
COPY . .
RUN npm run build

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080
EXPOSE 8080

# 비밀값(FIREBASE_SERVICE_ACCOUNT_KEY, RRN_ENCRYPTION_KEY, GEMINI_API_KEY)은
# 이미지에 넣지 않고 Cloud Run의 '변수 및 보안 비밀'에서 넣는다.
USER node
CMD ["npx", "tsx", "server.ts"]
