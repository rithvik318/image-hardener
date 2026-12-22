import json
import os
import secrets

import jwt
from werkzeug.serving import run_simple
from werkzeug.wrappers import Request, Response

# Without JWT_SECRET a random key is used, so no default secret ships in the image.
SECRET = os.environ.get("JWT_SECRET") or secrets.token_hex(32)


def reply(body, status=200):
    return Response(json.dumps(body), status=status, content_type="application/json")


@Request.application
def app(request):
    if request.path == "/health":
        return reply({"status": "ok", "service": "svc-auth-py"})
    if request.path == "/verify":
        token = request.headers.get("Authorization", "").removeprefix("Bearer ")
        try:
            claims = jwt.decode(token, SECRET, algorithms=["HS256"])
        except jwt.InvalidTokenError:
            return reply({"valid": False}, 401)
        return reply({"valid": True, "sub": claims.get("sub")})
    return reply({"error": "not found"}, 404)


if __name__ == "__main__":
    run_simple("0.0.0.0", int(os.environ.get("PORT", "3004")), app)
