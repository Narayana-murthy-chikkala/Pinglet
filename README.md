# NotifyHub

NotifyHub accepts multi-channel notification requests through application API keys. The API persists requests and dispatch events in PostgreSQL. A separate outbox worker publishes eligible events to RabbitMQ.

## Run RabbitMQ locally

1. Keep the existing PostgreSQL and backend settings in `backend/.env`. Set `RABBITMQ_DEFAULT_USER` and `RABBITMQ_DEFAULT_PASS` in the root `.env` using `.env.example` as a reference. Use a unique local password. Docker and the local backend read these same values. Set `RABBITMQ_URL` in `backend/.env` to connect to a separate broker or virtual host.
2. Run `docker compose up -d --wait postgres rabbitmq` and check both services with `docker compose ps`.
3. From `backend`, run `npx prisma migrate deploy` and `npx prisma generate`, then `npm run dev`.
4. In another terminal, run `npm run worker:outbox` from `backend`. Start the worker only when it should process the outbox for the configured database and broker. The worker logs when RabbitMQ is ready.

AMQP listens on `127.0.0.1:5672`. Open the [RabbitMQ management dashboard](http://127.0.0.1:15672) and sign in using the credentials from the root `.env`. The named volume keeps RabbitMQ data across restarts. The default credentials seed a fresh volume. For an existing volume, use its configured credentials or rotate them in RabbitMQ. [RabbitMQ Docker image documentation](https://hub.docker.com/_/rabbitmq/)

The [high-level design](docs/HLD.md#rabbitmq-topology) lists the exchanges, routing keys and queues. The [low-level design](docs/LLD.md#rabbitmq-connection-and-publishing) describes the publisher contract and failure handling.

Tune batch size, idle polling, lease duration and retry limits with the `OUTBOX_*` settings in `backend/.env.example`. Multiple workers can use the same PostgreSQL and RabbitMQ instances. A publish failure is retried independently of delivery attempts. Events that exhaust the publish budget stay in PostgreSQL as `FAILED` for inspection. The local backend Dockerfile is empty, so the worker runs as a separate host process with Compose providing PostgreSQL and RabbitMQ.

## Verify the broker

From `backend`, run `npm test` for the regular integration suite. The opt-in broker suite creates and removes a disposable virtual host and stops and starts the local RabbitMQ container to verify recovery. Run it when the local broker can be interrupted.

```powershell
$env:RUN_RABBITMQ_TESTS = '1'
node --test tests/integration/rabbitmq.test.js
Remove-Item Env:RUN_RABBITMQ_TESTS
```

The outbox suite also requires permission to create and drop a disposable PostgreSQL database. It restarts the local broker and removes its temporary virtual host and database on completion. Run the two opt-in suites separately so they do not restart the broker at the same time.

```powershell
$env:RUN_OUTBOX_TESTS = '1'
node --test tests/integration/outbox.test.js
Remove-Item Env:RUN_OUTBOX_TESTS
```
