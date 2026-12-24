import os
import socket
import sys
import time

queue_drops_callers = sys.platform == "linux"
hole = socket.create_server(("127.0.0.1", 0), backlog=0 if queue_drops_callers else 128)
held = []
while queue_drops_callers:
    if len(held) == 2000:
        sys.exit("the port never went silent")
    caller = socket.socket()
    caller.settimeout(1)
    held.append(caller)
    try:
        caller.connect(hole.getsockname())
    except socket.timeout:
        break
with open(sys.argv[1] + ".new", "w") as f:
    f.write(str(hole.getsockname()[1]))
os.replace(sys.argv[1] + ".new", sys.argv[1])
time.sleep(3600)
