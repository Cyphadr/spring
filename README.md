# Spring Couplet AI

## Local Run

1. Copy env template:

```bash
copy .env.example .env
```

2. Edit `.env` and fill your key:
- `DEEPSEEK_API_KEY=...`

3. Start server:

```bash
npm start
```

If PowerShell blocks `npm`, run:

```powershell
npm.cmd run dev
```

4. Open:

```text
http://127.0.0.1:3000
```

## Deploy Online (Render)

This repository includes `render.yaml`, so you can deploy directly from GitHub.

1. Push this project to your GitHub repository.
2. In Render, click `New +` -> `Blueprint`.
3. Select this repository.
4. Set environment variable in Render:
- `DEEPSEEK_API_KEY` (required)
5. Deploy.

After deploy, open:

```text
https://<your-render-service>.onrender.com
```

## API

- Health: `GET /api/ai/health`
- Generate: `POST /api/couplets/generate`

## Notes

- Default model: `deepseek-chat`
- Default base URL: `https://api.deepseek.com`
- If `DEEPSEEK_API_KEY` is missing, API returns `501`.
- Server default host is `0.0.0.0` for cloud compatibility.
