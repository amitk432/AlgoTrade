import hashlib
import hmac


def signature(secret, method, timestamp, path, query="", body=""):
    message = method.upper() + str(timestamp) + path + query + body
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()
