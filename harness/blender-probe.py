import socket, json
def send(cmd):
    s = socket.create_connection(("127.0.0.1", 9876), timeout=20)
    s.sendall(json.dumps(cmd).encode() + b"\n")
    buf = b""
    while not buf.endswith(b"\n"):
        chunk = s.recv(65536)
        if not chunk: break
        buf += chunk
    s.close()
    return json.loads(buf.decode("utf-8", "replace"))

r = send({"type": "get_scene_info", "params": {}})
print(json.dumps(r)[:1200])
