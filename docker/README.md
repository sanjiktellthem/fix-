## Service

- `wren-engine`: the engine service. check out example here: [wren-engine
  /example](https://github.com/Canner/wren-engine/tree/main/example)
- `wren-ai-service`: the AI service.
- `qdrant`: the vector store ai service is using.
- `wren-ui`: the UI service.
- `bootstrap`: put required files to volume for engine service.

## Volume

Shared data using `data` volume.

Path structure as following:

- `/mdl`
  - `*.json` (will put `sample.json` during bootstrap)
- `accounts`
- `config.properties`

## Network

- Check out [Network drivers overview](https://docs.docker.com/engine/network/drivers/) to learn more about `bridge` network driver.

## How to start with OpenAI

1. copy `.env.example` to `.env` and modify the OpenAI API key.
2. copy `config.example.yaml` to `config.yaml` for AI service configuration.
3. start all services: `docker-compose --env-file .env up -d`.
4. stop all services: `docker-compose --env-file .env down`.

## Local UI build (recommended for UI changes)

If you modified the UI code (e.g. to render the chart under the Answer), use the local UI override so Docker builds **your** `wren-ui` sources instead of pulling the prebuilt image.

### Quick start (Windows PowerShell)

Run the helper script from this `docker` folder:

- It creates `docker/.env` from `.env.example` (and auto-fills `USER_UUID` if empty)
- It creates `docker/config.yaml` from `config.example.yaml`
- It starts services using `docker-compose.local-ui.yaml`

```powershell
./run-local.ps1
```

### Manual command

```bash
docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml up -d --build
```

### Optional

- If your port 3000 is occupied, you can modify the `HOST_PORT` in `.env`.

## How to start with custom LLM

To start with a custom LLM, the process is similar to starting with OpenAI. The main difference is that you need to modify the `config.yaml` file
that we created on the previous step. After modifying the file, you can restart the services by running `docker-compose --env-file .env up -d --force-recreate wren-ai-service`.

For detailed information on how to modify the configuration for different LLM providers and models, please refer to the [AI Service Configuration](../wren-ai-service/docs/configuration.md).
This guide provides comprehensive instructions on setting up various LLM providers, embedders, and other components of the AI service.
