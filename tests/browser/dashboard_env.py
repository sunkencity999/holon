"""A fake harness and the real dashboard server, for dashboard.js to drive a
browser against. Prints the two ports as one JSON line, then waits."""
import json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.dont_write_bytecode = True
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tests"))
sys.path.insert(0, os.path.join(ROOT, "image", "classes", "deck-container", "ambient"))
from fakes import FakePRE
pre = FakePRE(model="fake-mind", confirm_wait=20)
os.environ.update(AMBIENT_PRE_PORT=str(pre.port), AMBIENT_HARNESS=f"http://127.0.0.1:{pre.port}",
                  HOLON_TOKEN_FILE="/nonexistent", HOLON_IDENTITY_FILE="/nonexistent")
import server
httpd = server.serve(0, "127.0.0.1")
threading.Thread(target=httpd.serve_forever, daemon=True).start()
class Spy(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = json.dumps(pre.received).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
spy = ThreadingHTTPServer(("127.0.0.1", 0), Spy)
threading.Thread(target=spy.serve_forever, daemon=True).start()
print(json.dumps({"ambient": httpd.server_address[1], "spy": spy.server_address[1]}), flush=True)
while True: time.sleep(60)
