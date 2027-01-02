"""Run with python3 packages/python/examples/fastapi_app.py."""

import os

from copylab import HEADERS, MAX_BODY, CopyLab, failure
from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse


def create_app(demo):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.post("/rewrite")
    @app.post("/checkout")
    @app.post("/balance")
    async def handle(request: Request):
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_BODY:
                data, status = failure(413, "body_too_large")
                return JSONResponse(data, status_code=status, headers=HEADERS)
            body.extend(chunk)
        # The SDK uses synchronous HTTP. Keep it off the ASGI event loop.
        data, status = await run_in_threadpool(
            demo.handle, request.url.path, request.headers, bytes(body)
        )
        return JSONResponse(data, status_code=status, headers=HEADERS)

    return app


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        create_app(CopyLab.from_env()),
        host="127.0.0.1",
        port=int(os.environ.get("ONEPAY_DEMO_PORT", "8081")),
    )
