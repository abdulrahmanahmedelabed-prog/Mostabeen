#!/usr/bin/env python3
"""Converts Hugging Face models that have no ONNX export into the layout transformers.js reads:
   <out>/<owner>/<model>/{config.json, tokenizer.json, tokenizer_config.json, special_tokens_map.json, onnx/model_quantized.onnx}
Usage: python3 tools/convert-models.py <out_dir> <task> <repo_id> [<task> <repo_id> ...]
   task: seq-cls | token-cls        (needs: pip install torch "optimum[onnxruntime]" transformers onnx)"""
import sys, os, shutil
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
from pathlib import Path
from transformers import AutoTokenizer
from optimum.onnxruntime import ORTModelForSequenceClassification, ORTModelForTokenClassification, ORTQuantizer
from optimum.onnxruntime.configuration import AutoQuantizationConfig

out = Path(sys.argv[1]); args = sys.argv[2:]
for task, rid in zip(args[0::2], args[1::2]):
    dst = out / rid; tmp = out / ('_tmp_' + rid.replace('/', '_'))
    cls = ORTModelForSequenceClassification if task == 'seq-cls' else ORTModelForTokenClassification
    m = cls.from_pretrained(rid, export=True); m.save_pretrained(tmp)
    tok = AutoTokenizer.from_pretrained(rid, use_fast=True); tok.save_pretrained(tmp)
    q = ORTQuantizer.from_pretrained(tmp, file_name='model.onnx')
    q.quantize(save_dir=tmp / 'q', quantization_config=AutoQuantizationConfig.avx2(is_static=False, per_channel=False))
    (dst / 'onnx').mkdir(parents=True, exist_ok=True)
    shutil.copy(tmp / 'q' / 'model_quantized.onnx', dst / 'onnx' / 'model_quantized.onnx')
    for f in ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json']:
        if (tmp / f).exists(): shutil.copy(tmp / f, dst / f)
    shutil.rmtree(tmp)
    print('converted', rid, os.path.getsize(dst / 'onnx' / 'model_quantized.onnx'))
