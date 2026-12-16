"""Build the offline English dictation resources inside the clean application stage.

Only fetch the two pinned public inputs while packaging. The shipped application
uses local WebAssembly and local model data, without a package manager, model
server or speech account.
"""

import base64
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import struct
import ssl
import sys
import tarfile
import tempfile
import urllib.request
import urllib.error
import time
import zipfile

LIB = (
    "https://registry.npmjs.org/vosk-browser/-/vosk-browser-0.0.8.tgz",
    "fd16fc7e64c935d7a79cf07c8f67d84232b6485376a59144af8a234979a9a4b4",
)
MODEL = (
    "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",
    "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498",
)


def get_input(spec):
    url, pin = spec
    cache = os.environ.get("LBRIDGE_SPEECH_ASSETS")
    if cache:
        path = Path(cache) / url.rsplit("/", 1)[-1]
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 48 << 20:
            raise ValueError("Choose a regular pinned speech file")
        raw = path.read_bytes()
    else:
        trust = ssl.create_default_context()
        # Some python.org Mac installers start with an empty OpenSSL store.
        # Use the system CA bundle if no explicit trust store was configured.
        if (
            sys.platform == "darwin"
            and not trust.cert_store_stats()["x509_ca"]
            and not os.environ.get("SSL_CERT_FILE")
            and not os.environ.get("SSL_CERT_DIR")
            and Path("/etc/ssl/cert.pem").is_file()
        ):
            trust.load_verify_locations(cafile="/etc/ssl/cert.pem")
        for attempt in range(3):
            try:
                with urllib.request.urlopen(url, timeout=75, context=trust) as response:
                    if not response.geturl().startswith("https://"):
                        raise ValueError("Expected HTTPS for speech assets")
                    raw = response.read((48 << 20) + 1)
                break
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == 2:
                    raise
                time.sleep(2**attempt)
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("Speech asset checksum mismatch: " + url)
    return raw


def between(source, start, end, replacement):
    if source.count(start) != 1:
        raise ValueError("Unexpected speech library layout")
    a = source.index(start)
    return source[:a] + replacement + source[source.index(end, a + len(start)) :]


def worker_source(raw, script, files, root):
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tgz:
        js = tgz.extractfile("package/dist/vosk.js").read().decode("utf-8")
    worker = re.search(r"createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'", js)[1]
    lib = base64.b64decode(worker, validate=True).decode("utf-8").replace("\r\n", "\n")
    # Use just the upstream WASM module. Retain its notices. Avoid its browser
    # cache, arbitrary model URLs, blob wrapper and Emscripten string compilation.
    lib = lib[: lib.index("    var ClientMessage;")]
    # Serve the embedded WASM as a same-origin binary. No eval, data URLs or
    # blob workers are needed, including in the macOS WebKit view.
    wasm = re.search(r'wasmBinaryFile="data:application/octet-stream;base64,([A-Za-z0-9+/=]+)"', lib)
    if not wasm:
        raise ValueError("Expected the pinned WASM module")
    (root / "engine.wasm").write_bytes(base64.b64decode(wasm[1], validate=True))
    lib = lib[: wasm.start()] + 'wasmBinaryFile="engine.wasm"' + lib[wasm.end() :]
    lib = between(
        lib,
        "function createNamedFunction(",
        "var emval_free_list",
        "function createNamedFunction(n,f){return function(){return f.apply(this,arguments)}}",
    )
    lib = between(
        lib,
        "function craftInvokerFunction(",
        "function heap32VectorToArray",
        """
function craftInvokerFunction(name,types,klass,invoke,fn){
  const method=types[1]!==null && klass!==null;
  return function(...args){
    if(args.length!==types.length-2) throwBindingError("Wrong argument count");
    const dtors=[], values=method?[this,...args]:args;
    const wire=values.map((v,i)=>types[i+(method?1:2)].toWireType(dtors,v));
    const result=invoke(fn,...wire);
    runDestructors(dtors);
    if(types[0].name!=="void")return types[0].fromWireType(result);
  };
}
""",
    )
    lib = between(
        lib,
        "function __emval_get_method_caller(",
        "function __emval_incref",
        """
function __emval_get_method_caller(count,ptr){
  const [ret,...types]=__emval_lookupTypes(count,ptr);
  return __emval_addMethodCaller((handle,key,dtors,p)=>{
    const args=types.map(t=>{const v=t.readValueFromPointer(p);p+=t.argPackAdvance;return v});
    const result=handle[key](...args);
    types.forEach((t,i)=>{if(t.deleteObject)t.deleteObject(args[i])});
    if(!ret.isVoid)return ret.toWireType(dtors,result);
  });
}
""",
    )
    if re.search(r"\beval\(|new Function\(|new_\(Function,", lib):
        raise ValueError("Unexpected dynamic code")
    return (
        "/* Vosk Browser 0.0.8. Local model loading and static bindings by L-Bridge. */\n"
        + lib
        + "\nconst modelFiles = "
        + json.dumps(files)
        + ";\n"
        + script
        + "\n})({});\n"
    )


def prepare_voice(stage):
    stage = Path(stage)
    voice = stage / "web" / "voice"
    if any(
        p.is_symlink()
        for p in (stage, stage / "web", stage / "scripts", stage / "scripts" / "voice-worker.js")
    ):
        raise ValueError("Unexpected symlink in speech stage")
    if voice.exists() or voice.is_symlink():
        raise ValueError("Speech stage must be empty")
    raw = get_input(MODEL)
    files = []
    with tempfile.TemporaryDirectory(dir=stage) as tmp:
        root = Path(tmp) / "voice"
        with zipfile.ZipFile(io.BytesIO(raw)) as model:
            for info in model.infolist():
                if info.is_dir():
                    continue
                name = info.filename.removeprefix("vosk-model-small-en-us-0.15/")
                if (
                    name == info.filename
                    or not re.fullmatch(r"[a-zA-Z0-9._/-]+", name)
                    or ".." in name
                    or name.startswith("/")
                    or name in files
                    or info.compress_type != zipfile.ZIP_DEFLATED
                ):
                    raise ValueError("Unexpected speech model member")
                # Retain original DEFLATE bytes. Deterministic across zlib and OS versions.
                offset = info.header_offset
                pos = offset + 30 + sum(struct.unpack_from("<HH", raw, offset + 26))
                data = (
                    bytes.fromhex("1f8b08000000000000ff")
                    + raw[pos : pos + info.compress_size]
                    + struct.pack("<II", info.CRC, info.file_size)
                )
                if gzip.decompress(data) != model.read(info):
                    raise ValueError("Damaged speech model member")
                dest = root / (name + ".gz")
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
                files.append(name)
        script = (stage / "scripts" / "voice-worker.js").read_text(encoding="utf-8")
        worker = worker_source(get_input(LIB), script, files, root)
        (root / "recognizer.js").write_bytes(worker.encode("utf-8"))
        root.rename(voice)
    return voice


if __name__ == "__main__":
    print(prepare_voice(Path(__file__).resolve().parents[1]))
