FROM node:22-alpine AS build
WORKDIR /app
COPY backend/package*.json ./
RUN npm install
COPY backend ./
RUN npm run prisma:generate
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache espeak-ng ffmpeg chromium chromium-chromedriver util-linux nss freetype harfbuzz ttf-freefont font-noto-devanagari rsvg-convert python3 py3-pillow poppler-utils tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-hin
ENV CHROME_BIN=/usr/bin/chromium
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/docker-entrypoint.sh ./docker-entrypoint.sh
COPY --from=build /app/remotion ./remotion
COPY --from=build /app/animation ./animation
COPY --from=build /app/importer ./importer
RUN chmod +x ./docker-entrypoint.sh
EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["start"]
