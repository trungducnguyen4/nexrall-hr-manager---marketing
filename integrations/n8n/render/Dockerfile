FROM docker.n8n.io/n8nio/n8n:latest

USER root
RUN mkdir -p /home/node/.n8n && chmod -R 777 /home/node/.n8n

ENV N8N_PORT=10000 \
    N8N_LISTEN_ADDRESS=0.0.0.0 \
    N8N_PROTOCOL=https \
    N8N_DIAGNOSTICS_ENABLED=false \
    N8N_PERSONALIZATION_ENABLED=false \
    N8N_COMMUNITY_PACKAGES_ENABLED=true \
    GENERIC_TIMEZONE=Asia/Ho_Chi_Minh \
    TZ=Asia/Ho_Chi_Minh

EXPOSE 10000

USER node
