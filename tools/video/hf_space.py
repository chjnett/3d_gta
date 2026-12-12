#!/usr/bin/env python3
"""Make the screen clips on a free Hugging Face Space instead of your own GPU (no setup, no download).

Calls a public Gradio Space running Wan2.2 TI2V-5B (4-step distilled) with each prompt in prompts.json,
text only, 4 s at 832x480 (480x832 for "tall"), and saves raw/<name>.mp4. Clips already there are skipped,
so rerun it when the Space's free anonymous GPU quota resets. Then: bash tools/video/make_loops.sh

    python3 tools/video/hf_space.py [prompts.json] [rawdir] [space-host]

Only the prompt text is sent. The default Space is third-party (Upsampler/wan-2-2-5b-video); any Space with
the same /generate_video signature works (e.g. AlekseyCalvin/FastWan2.2_5B_TI2V).
"""
import json, os, sys, time, urllib.request

PROMPTS = sys.argv[1] if len(sys.argv) > 1 else 'tools/video/prompts.json'
RAW = sys.argv[2] if len(sys.argv) > 2 else 'tools/video/raw'
HOST = sys.argv[3] if len(sys.argv) > 3 else 'https://upsampler-wan-2-2-5b-video.hf.space'
NEG = 'overexposed, static, blurred details, subtitles, text, watermark, logo, worst quality, low quality, JPEG artifacts, deformed'


def generate(prompt, w, h, secs, out):
    body = json.dumps({'data': [None, prompt, h, w, NEG, secs, 0.0, 4, 42, False]}).encode()
    req = urllib.request.Request(f'{HOST}/gradio_api/call/generate_video', data=body, headers={'Content-Type': 'application/json'})
    eid = json.load(urllib.request.urlopen(req, timeout=60))['event_id']
    event = None
    with urllib.request.urlopen(f'{HOST}/gradio_api/call/generate_video/{eid}', timeout=900) as r:
        for raw in r:
            line = raw.decode().strip()
            if line.startswith('event:'):
                event = line[6:].strip()
            elif line.startswith('data:'):
                data = line[5:].strip()
                if event == 'error':
                    raise RuntimeError(f'Space error {data} (often: free GPU quota used up; try later)')
                if event == 'complete':
                    item = json.loads(data)[0]
                    item = item.get('video', item) if isinstance(item, dict) else item
                    urllib.request.urlretrieve(item['url'] if isinstance(item, dict) else item, out)
                    return
    raise RuntimeError('no result')


os.makedirs(RAW, exist_ok=True)
for e in json.load(open(PROMPTS)):
    out = os.path.join(RAW, e['name'] + '.mp4')
    if os.path.exists(out) and os.path.getsize(out) > 0:
        print('skip', e['name']); continue
    w, h = (480, 832) if e.get('tall') else (832, 480)
    t0 = time.time()
    try:
        generate(e['prompt'], w, h, 4.0, out)
        print(f"saved {out} ({time.time() - t0:.0f}s)")
    except Exception as err:
        print('failed', e['name'], err)
