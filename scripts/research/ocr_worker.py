"""Persistent OCR worker speaking JSON lines on stdin/stdout.

Requests:  {"op": "ocr", "file": "frame.jpg"}       -> {"file", "engine", "boxes": [{"box", "text", "norm", "score"}]}
           {"op": "norm", "texts": ["臺北市", ...]}  -> {"norm": [...]}
           {"op": "info"}                           -> {"engine", "models": {...}}
"norm" is a matching key only: OpenCC t2s plus 臺->台. Raw OCR text is always kept.
Run with the isolated flag: python -I scripts/research/ocr_worker.py [--engine rapidocr|tesseract]
"""
import hashlib
import json
import os
import subprocess
import sys

engine_name = "rapidocr"
if "--engine" in sys.argv:
    engine_name = sys.argv[sys.argv.index("--engine") + 1]

from opencc import OpenCC  # opencc-python-reimplemented

cc = OpenCC("t2s")


def norm(text):
    return cc.convert(text.replace("臺", "台")).replace(" ", "")


models = {}
if engine_name == "rapidocr":
    import rapidocr_onnxruntime
    from importlib.metadata import version
    from rapidocr_onnxruntime import RapidOCR

    threads = int(os.environ.get("TALLY_OCR_THREADS", "0"))
    if threads > 0:  # rapidocr_onnxruntime 1.2.3 has no thread option; cap onnxruntime so shards can run in parallel
        import rapidocr_onnxruntime.utils as rapid_utils

        base_options = rapid_utils.SessionOptions

        def limited_options():
            options = base_options()
            options.intra_op_num_threads = threads
            options.inter_op_num_threads = 1
            return options

        rapid_utils.SessionOptions = limited_options
    model_dir = os.path.join(os.path.dirname(rapidocr_onnxruntime.__file__), "models")
    for name in sorted(os.listdir(model_dir)):
        with open(os.path.join(model_dir, name), "rb") as fh:
            models[name] = hashlib.sha256(fh.read()).hexdigest()
    ocr = RapidOCR()
    engine_id = f"rapidocr_onnxruntime {version('rapidocr_onnxruntime')}"

    def run(path):
        result, _ = ocr(path)
        out = []
        for box, text, score in result or []:
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            out.append({"box": [round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys))], "text": text, "score": round(float(score), 3)})
        return out
else:
    tessdata = os.environ.get("TESSDATA_PREFIX") or os.path.expanduser("~/.cache/tally-observe/tessdata")
    engine_id = subprocess.run(["tesseract", "--version"], capture_output=True, text=True).stdout.split("\n")[0]

    def run(path):
        tsv = subprocess.run(["tesseract", "--tessdata-dir", tessdata, path, "-", "-l", "chi_tra+eng", "--psm", "11", "tsv"],
                             capture_output=True, text=True, check=True).stdout
        out = []
        for line in tsv.split("\n")[1:]:
            cols = line.split("\t")
            if len(cols) == 12 and cols[11].strip() and float(cols[10]) > 0:
                x, y, w, h = map(int, cols[6:10])
                out.append({"box": [x, y, x + w, y + h], "text": cols[11], "score": round(float(cols[10]) / 100, 3)})
        return out

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        request = json.loads(line)
        if request["op"] == "ocr":
            boxes = run(request["file"])
            for b in boxes:
                b["norm"] = norm(b["text"])
            response = {"file": request["file"], "engine": engine_id, "boxes": boxes}
        elif request["op"] == "replay-text":
            import cv2
            image = cv2.imread(request["file"])
            if engine_name != "rapidocr" or image is None or image.shape[:2] != (720, 1280):
                response = {"text": []}
            else:
                regions = [image[y:y+height, x:x+width] for x, y, width, height in request["areas"]]
                raw, _ = ocr.text_recognizer(regions)
                response = {"text": [norm(value) if score >= 0.55 else "" for value, score in raw]}
        elif request["op"] == "replay-colors":
            import cv2
            image = cv2.imread(request["file"])
            if image is None or image.shape[:2] != (720, 1280):
                response = {"colors": []}
            else:
                hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
                colors = []
                for x, y in request["points"]:
                    h, s, v = hsv[y, x]
                    colors.append(None if s < 100 or v < 100 else
                                  1 if h < 28 else 3 if 32 <= h <= 90 else 2 if 95 <= h <= 135 else None)
                response = {"colors": colors}
        elif request["op"] == "replay-digits":
            digits = []
            for width, height, x, y in request["crops"]:
                crop = f"crop={width}:{height}:{x}:{y},scale=iw*3:ih*3,format=gray"
                png = subprocess.run([os.environ.get("TALLY_FFMPEG", "ffmpeg"), "-v", "error", "-i", request["file"],
                                      "-vf", crop, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
                                     capture_output=True, check=True, timeout=5).stdout
                text = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "7",
                                       "-c", "tessedit_char_whitelist=0123456789"], input=png,
                                      capture_output=True, check=True, timeout=5).stdout
                digits.append(text.decode().strip())
            response = {"digits": digits}
        elif request["op"] == "norm":
            response = {"norm": [norm(t) for t in request["texts"]]}
        else:
            response = {"engine": engine_id, "models": models}
    except Exception as error:  # report and keep serving
        response = {"error": f"{type(error).__name__}: {error}", "request": line[:300]}
    sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
    sys.stdout.flush()
