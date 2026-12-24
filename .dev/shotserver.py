import base64, http.server, os, urllib.parse

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, '.dev')

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == '/save':
            q = urllib.parse.parse_qs(u.query)
            name = os.path.basename(q.get('name', ['shot.png'])[0])
            n = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(n).decode('ascii')  # dataURL
            if ',' in body:
                body = body.split(',', 1)[1]
            with open(os.path.join(OUT, name), 'wb') as f:
                f.write(base64.b64decode(body))
            self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a): pass

http.server.ThreadingHTTPServer(('127.0.0.1', 8927), H).serve_forever()