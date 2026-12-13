from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial
import mimetypes

mimetypes.add_type("text/javascript", ".mjs")


class StageHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        if self.path.split("?", 1)[0].endswith(("/", ".html", ".mjs", ".css")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    handler = partial(StageHandler, directory=Path(__file__).resolve().parent)
    with ThreadingHTTPServer(("127.0.0.1", 8766), handler) as server:
        print("Open http://127.0.0.1:8766", flush=True)
        server.serve_forever()
