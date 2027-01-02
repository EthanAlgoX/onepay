"""Run with python3 packages/python/examples/flask_app.py."""

import os

from copylab import HEADERS, MAX_BODY, CopyLab, failure
from flask import Flask, request


def create_app(demo):
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = MAX_BODY

    @app.errorhandler(413)
    def too_large(_error):
        return (*failure(413, "body_too_large"), HEADERS)

    @app.post("/rewrite")
    @app.post("/checkout")
    @app.post("/balance")
    def handle():
        data, status = demo.handle(request.path, request.headers, request.get_data())
        return data, status, HEADERS

    return app


if __name__ == "__main__":
    create_app(CopyLab.from_env()).run(
        host="127.0.0.1", port=int(os.environ.get("ONEPAY_DEMO_PORT", "8081")), debug=False
    )
