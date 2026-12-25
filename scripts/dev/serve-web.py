#!/usr/bin/env python3
"""Serve the browser version of the visualizer (web/visualizer).

  npx vite build                    # in web/visualizer first
  scripts/dev/serve-web.py          http://localhost:8090, this computer only
  scripts/dev/serve-web.py --phone  https on the local network, for a phone

Why https for the phone: browsers hide the microphone and the screen wake lock
on plain http pages, except on localhost. The certificate is made here with
openssl and signed by nobody, so the phone shows a warning once. It lives in
.web-cert/ (gitignored). Serves the built web/visualizer/dist folder.
"""
import argparse
import functools
import http.server
import pathlib
import socket
import ssl
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
SITE = ROOT / "web" / "visualizer" / "dist"
CERTIFICATE_FOLDER = ROOT / ".web-cert"
CERTIFICATE_DAYS = 365
DEFAULT_PORT = 8090


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".webmanifest": "application/manifest+json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # a reload always shows the latest edit
        super().end_headers()

    def log_message(self, format, *args):
        pass


def local_network_address():
    """The address other devices reach this computer at. Sends nothing."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("192.0.2.1", 9))  # a reserved documentation address
            return probe.getsockname()[0]
        except OSError:
            raise SystemExit("No network connection found: connect to the same Wi-Fi as the phone first.")


def certificate_for(address):
    CERTIFICATE_FOLDER.mkdir(mode=0o700, exist_ok=True)
    certificate = CERTIFICATE_FOLDER / f"{address}.pem"
    if not certificate.exists():
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", str(CERTIFICATE_DAYS),
             "-subj", "/CN=music-visualizer", "-addext", f"subjectAltName=IP:{address}",
             "-keyout", certificate, "-out", certificate.with_suffix(".crt")],
            check=True, capture_output=True)
        certificate.chmod(0o600)
        with certificate.open("a") as both:
            both.write(certificate.with_suffix(".crt").read_text())
    return certificate


def main():
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("--phone", action="store_true", help="https on the local network")
    options.add_argument("--port", type=int, default=DEFAULT_PORT)
    chosen = options.parse_args()
    if not SITE.is_dir():
        raise SystemExit("No web/visualizer/dist yet: run 'npx vite build' in web/visualizer first.")

    address = local_network_address() if chosen.phone else "localhost"
    handler = functools.partial(Handler, directory=str(SITE))
    server = http.server.ThreadingHTTPServer((address, chosen.port), handler)
    if chosen.phone:
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(certificate_for(address))
        server.socket = tls.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
        print(f"On the phone (same Wi-Fi), open:  https://{address}:{chosen.port}")
        print("It warns about the certificate once: choose Advanced, then continue.")
    else:
        print(f"Open http://localhost:{chosen.port}")
    print("Ctrl+C stops it.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
