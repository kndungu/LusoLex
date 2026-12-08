"""Serve the built LusoLex application on this computer."""

from argparse import ArgumentParser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import re
from urllib.parse import urlsplit

from author.media_day import MediaDay, ROUTE as MEDIA_ROUTE, handle as handle_media_day


PROJECT_ROOT = Path(__file__).resolve().parent
PACKS = PROJECT_ROOT / "private" / "packs"
CATALOG = PACKS / "catalog.json"
PACK_ROUTE = re.compile(r"/collection-packs/([A-Za-z0-9][A-Za-z0-9_.-]{0,119}\.json)")


class LusoLexHandler(SimpleHTTPRequestHandler):
    def media_request(self, method):
        path = urlsplit(self.path).path
        if path != MEDIA_ROUTE and not path.startswith(MEDIA_ROUTE + "/"):
            return False
        return handle_media_day(self, MediaDay(PROJECT_ROOT / "private" / "media-production", PROJECT_ROOT), method)

    def do_GET(self):
        if not self.media_request("GET"):
            super().do_GET()

    def do_POST(self):
        if not self.media_request("POST"):
            self.send_error(404)

    def translate_path(self, path):
        if path == "/pack-catalog.json" and CATALOG.is_file():
            return str(CATALOG)
        match = PACK_ROUTE.fullmatch(path)
        if match and CATALOG.is_file():
            try:
                configured = json.loads(CATALOG.read_bytes())["packs"]
                file = (PACKS / match[1]).resolve()
                if file.parent == PACKS.resolve() and any(
                    item.get("filename") == match[1] for item in configured
                ):
                    return str(file)
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                pass
        return super().translate_path(path)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4173)
    args = parser.parse_args()
    root = PROJECT_ROOT / "app" / "dist"
    if not (root / "index.html").is_file():
        parser.exit(1, "The app needs a build. Run pnpm build in the app directory.\n")
    handler = partial(LusoLexHandler, directory=root)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"LusoLex is open at http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
