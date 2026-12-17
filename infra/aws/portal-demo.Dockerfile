# The resident portal's demo on AWS: the app with a PostgreSQL of its own, made-up data only
# (scripts/aws/start-portal-demo.sh). Built and deployed by scripts/aws/portal-demo.sh, not by main.
FROM node:22-bookworm-slim AS node

FROM postgres:17-bookworm
COPY --from=node /usr/local/ /usr/local/

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOME=/tmp \
    PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts && npm cache clean --force

COPY . .
RUN npx next build && chown -R postgres:postgres /app/.next

USER postgres
EXPOSE 3000
ENTRYPOINT []
CMD ["sh", "scripts/aws/start-portal-demo.sh"]
