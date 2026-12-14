# Deploy to docker-log.cleanlife.tech

`.github/workflows/deploy.yml` runs on every push to `main`. It builds the Docker image
(`npm run lint` and `next build` inside it), copies the image to the monitoring server
(`8.213.87.39`, the Observability stack) over SSH, and starts it with
`deploy/docker-compose.yml` in `/opt/log-doctor`. The app joins the `observability_default`
network as `log-doctor:3000`, and the Observability stack's Caddy serves it with HTTPS at
https://docker-log.cleanlife.tech (the site block lives in the Observability repo's
`caddy/Caddyfile`). Tasks and push subscriptions are kept in the `log-doctor_data` volume.

## One-time setup

1. **DNS:** an A record `docker-log.cleanlife.tech → 8.213.87.39` (GoDaddy, `cleanlife.tech`).
   Caddy gets the certificate on the first request after the record resolves.
2. **Caddy:** the `{$LOG_DOCTOR_DOMAIN}` site in the Observability repo, deployed by its own pipeline.
3. **Deploy key:** a dedicated SSH key whose public half is in `/root/.ssh/authorized_keys` on the
   server, and whose private half is the `DEPLOY_SSH_KEY` secret of this repository.
4. **Secrets on the server:** `/opt/log-doctor/.env` (mode 600), never synced from git. The deploy
   stops if it is missing or has no sign-in. Same names as `.env.example`:

   ```
   AUTH_SECRET=            # openssl rand -hex 32
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   GRAFANA_TOKEN=
   ANTHROPIC_API_KEY=
   VAPID_PUBLIC_KEY=       # keep the current pair, or phones must subscribe again
   VAPID_PRIVATE_KEY=
   CRON_SECRET=
   GITHUB_TOKEN=
   GITHUB_OAUTH_CLIENT_ID=
   GITHUB_OAUTH_CLIENT_SECRET=
   ```

   After editing it, apply with `cd /opt/log-doctor && docker compose up -d`.
5. **OAuth redirect URLs:** add `https://docker-log.cleanlife.tech/api/auth/callback` to the Google
   OAuth client, and `https://docker-log.cleanlife.tech/api/integrations/github/oauth` to the GitHub
   OAuth app.
6. **Scheduled checks:** set the `APP_URL` secret (used by `check.yml`) to
   `https://docker-log.cleanlife.tech`, with the same `CRON_SECRET` as the server.

## Rollback

The server keeps the three newest images. On the server:

```bash
docker images log-doctor
docker tag log-doctor:<sha> log-doctor:current && cd /opt/log-doctor && docker compose up -d
```
