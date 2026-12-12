"""Fetch the explicitly listed CC0 circuit surfaces; verify pinned checksums."""
import hashlib,json,urllib.request
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
manifest=json.loads((ROOT/'data/circuit/assets.json').read_text())
for item in manifest['assets']:
    out=ROOT/item['file'];out.parent.mkdir(parents=True,exist_ok=True)
    data=out.read_bytes() if out.exists() else urllib.request.urlopen(item['url'],timeout=60).read()
    if hashlib.sha256(data).hexdigest()!=item['sha256']:raise RuntimeError('Source changed: '+item['url'])
    if not out.exists():out.write_bytes(data)
    print('Verified',out.relative_to(ROOT))
