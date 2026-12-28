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
# Keep successful package groups cached when a large package download fails.
# APK's timeout is an inactivity timeout (seconds), not the total download time.
ARG APK_DOWNLOAD_TIMEOUT=300
RUN apk --timeout "${APK_DOWNLOAD_TIMEOUT}" add --no-cache \
    espeak-ng ffmpeg util-linux nss freetype harfbuzz font-freefont \
    rsvg-convert python3 py3-pillow poppler-utils \
    tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-hin
RUN apk --timeout "${APK_DOWNLOAD_TIMEOUT}" add --no-cache chromium chromium-chromedriver
RUN apk --timeout "${APK_DOWNLOAD_TIMEOUT}" add --no-cache font-noto-devanagari

# Fail the image build if either required media capability is missing.
RUN chromium --version && chromedriver --version \
    && ffmpeg -version && ffprobe -version \
    && python3 -c "from PIL import Image" \
    && fc-list :lang=hi family | grep -qi devanagari \
    && tesseract --list-langs | grep -qx hin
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
