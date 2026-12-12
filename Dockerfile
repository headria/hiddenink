# Hidden Ink web app. The Playwright image ships Chromium and its system libraries;
# its version must match the "playwright" version in package.json.
FROM mcr.microsoft.com/playwright:v1.65.0-noble

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && chmod -R a+rwX /app/.next

ENV NODE_ENV=production \
    PORT=7860 \
    HOSTNAME=0.0.0.0 \
    HIDDENINK_DATA=/tmp/hiddenink-reports

EXPOSE 7860
CMD ["npx", "next", "start", "-p", "7860", "-H", "0.0.0.0"]
