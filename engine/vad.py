
import sys, json, os, subprocess, tempfile, wave
import numpy as np
import onnxruntime as ort

FFMPEG = os.environ.get('SCREENER_FFMPEG', 'ffmpeg')
MODEL = sys.argv[1]
files = sys.argv[2:]

sess = ort.InferenceSession(MODEL, providers=['CPUExecutionProvider'])

def analyze(wav_path):
    with wave.open(wav_path, 'rb') as w:
        sr = w.getframerate()
        raw = w.readframes(w.getnframes())
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if sr != 16000 or len(data) < 576:
        return None
    # Silero VAD v5：输入端 = 上一块尾部 64 样本(context) + 当前 512 样本
    context = np.zeros((1, 64), dtype=np.float32)
    state = np.zeros((2, 1, 128), dtype=np.float32)
    sr_arr = np.array(16000, dtype=np.int64)
    probs = []
    for i in range(0, len(data) - 512, 512):
        block = data[i:i+512].reshape(1, -1)
        x = np.concatenate([context, block], axis=1).astype(np.float32)
        out, state = sess.run(None, {'input': x, 'state': state, 'sr': sr_arr})
        context = x[:, -64:]
        probs.append(float(out[0][0]))
    if not probs:
        return None
    voiced = [p for p in probs if p > 0.5]
    return {
        'voiceRatio': round(len(voiced) / len(probs), 3),
        'speechSec': round(len(voiced) * 512 / 16000, 2),
        'totalSec': round(len(data) / 16000, 2),
        'maxProb': round(max(probs), 3),
        'voice': len(voiced) / len(probs) > 0.15,
    }

for f in files:
    wav = os.path.join(tempfile.gettempdir(), 'vad_' + str(abs(hash(f)) % 100000) + '.wav')
    subprocess.run([FFMPEG, '-y', '-i', f, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', wav], capture_output=True)
    res = {'file': os.path.basename(f)}
    if not os.path.exists(wav):
        res['error'] = 'no audio'
    else:
        try:
            a = analyze(wav)
            res.update(a if a else {'error': 'too short'})
        except Exception as e:
            res['error'] = str(e)[:120]
        finally:
            try: os.unlink(wav)
            except: pass
    print(json.dumps(res, ensure_ascii=False))
