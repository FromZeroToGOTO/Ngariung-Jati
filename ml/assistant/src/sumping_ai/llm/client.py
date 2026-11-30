"""Modul client LLM bersama (dipakai asisten Roy dan klasifikasi few-shot Daffa).

Pemakaian singkat::

    from sumping_ai.llm import get_llm_client
    llm = get_llm_client()                      # provider dari env LLM_PROVIDER
    r = llm.generate("Klasifikasikan: ...", json_schema={...})
    r.data, r.provider, r.input_tokens, r.latency_ms

Fitur: retry + exponential backoff (429/5xx/timeout), fallback otomatis ke provider cadangan,
cache disk, rate limiter per menit, output JSON terstruktur, pencatatan token dan latensi,
dan logging JSON yang tidak pernah memuat isi prompt (jadi tidak ada nama/nomor HP pelanggan).
"""

from __future__ import annotations

import hashlib
import json
import logging
import random
import re
import threading
import time
from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional, Sequence

from ..config import ConfigError, Settings, get_settings

logger = logging.getLogger("sumping_ai.llm")

RETRYABLE_STATUS = {408, 429, 500, 502, 503, 504}
# 429 dengan saran jeda lebih lama dari ini (mis. kuota harian "retry in 4h42m") tidak ditunggu.
RETRY_AFTER_MAX_SECONDS = 60.0
_RETRY_HINT_RE = re.compile(r"(?:try again|retry)\s+in\s+((?:\d+(?:\.\d+)?\s*(?:h|ms|m|s)\s*)+)", re.IGNORECASE)
_DURATION_PART_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(h|ms|m|s)", re.IGNORECASE)


def retry_after_seconds(exc: Exception) -> Optional[float]:
    """Saran jeda dari error 429: header `retry-after(-ms)` atau teks seperti "try again in 1.1025s",
    "Please retry in 4h42m51s", "try again in 262.5ms". None bila tidak ada petunjuk."""
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None) or {}
    try:
        if headers.get("retry-after-ms"):
            return float(headers["retry-after-ms"]) / 1000
        if headers.get("retry-after"):
            return float(headers["retry-after"])
    except (TypeError, ValueError, AttributeError):
        pass
    match = _RETRY_HINT_RE.search(str(exc))
    if not match:
        return None
    units = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}
    return sum(float(value) * units[unit.lower()] for value, unit in _DURATION_PART_RE.findall(match.group(1)))


# --------------------------------------------------------------------------- tipe dasar
class LLMError(Exception):
    """Kegagalan panggilan LLM setelah retry habis, atau kesalahan yang tidak bisa di-retry."""

    def __init__(self, message: str, *, provider: str = "", status: Optional[int] = None, retryable: bool = False):
        super().__init__(message)
        self.provider = provider
        self.status = status
        self.retryable = retryable


@dataclass
class ToolCall:
    name: str
    args: dict
    id: str = ""


@dataclass
class LLMResponse:
    text: str = ""
    data: Any = None  # hasil parse JSON bila json_schema diberikan
    tool_calls: list[ToolCall] = field(default_factory=list)
    provider: str = ""
    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: int = 0
    cached: bool = False
    raw_message: Any = None  # pesan asisten khas provider, untuk melanjutkan giliran tool

    def assistant_message(self) -> dict:
        """Pesan asisten netral untuk ditambahkan ke `messages` pada putaran tool berikutnya."""
        return {
            "role": "assistant",
            "content": self.text,
            "tool_calls": [{"id": c.id, "name": c.name, "args": c.args} for c in self.tool_calls],
            "_raw": self.raw_message,
            "_raw_provider": self.provider,
        }


def tool_result_message(call: ToolCall, result: Any) -> dict:
    return {"role": "tool", "name": call.name, "tool_call_id": call.id, "content": json.dumps(result, ensure_ascii=False)}


def parse_json_text(text: str) -> Any:
    """Ambil objek/array JSON dari teks model (menoleransi pagar ``` dan teks pembuka)."""
    cleaned = (text or "").strip()
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass
    match = re.search(r"(\{.*\}|\[.*\])", cleaned, flags=re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            pass
    raise ValueError("keluaran model bukan JSON valid")


def check_required(data: Any, schema: Optional[dict]) -> None:
    """Validasi ringan: tipe akar dan field `required`. Validasi isi dilakukan pemanggil."""
    if not schema:
        return
    if schema.get("type") == "object":
        if not isinstance(data, dict):
            raise ValueError("JSON bukan objek")
        missing = [k for k in schema.get("required", []) if k not in data]
        if missing:
            raise ValueError(f"field wajib hilang: {missing}")
    elif schema.get("type") == "array" and not isinstance(data, list):
        raise ValueError("JSON bukan array")


def estimate_tokens(text: str) -> int:
    return max(1, len(text or "") // 4)


# --------------------------------------------------------------------------- cache & limiter
class DiskCache:
    """Cache respons di disk. Kunci = hash; isi prompt tidak pernah disimpan, hanya respons."""

    def __init__(self, directory: Path):
        self.directory = Path(directory)

    @staticmethod
    def make_key(*parts: Any) -> str:
        payload = json.dumps(parts, sort_keys=True, ensure_ascii=False, default=str)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()

    def _path(self, key: str) -> Path:
        return self.directory / key[:2] / f"{key}.json"

    def get(self, key: str) -> Optional[dict]:
        path = self._path(key)
        if not path.exists():
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None

    def set(self, key: str, value: dict) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)


class RateLimiter:
    """Jendela geser: paling banyak `rpm` panggilan per 60 detik. rpm<=0 berarti tanpa batas."""

    def __init__(self, rpm: int, *, clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep):
        self.rpm = rpm
        self._clock = clock
        self._sleep = sleep
        self._calls: deque[float] = deque()
        self._lock = threading.Lock()

    def acquire(self) -> float:
        """Blokir sampai ada slot. Mengembalikan total detik menunggu."""
        if self.rpm <= 0:
            return 0.0
        waited = 0.0
        while True:
            with self._lock:
                now = self._clock()
                while self._calls and now - self._calls[0] >= 60.0:
                    self._calls.popleft()
                if len(self._calls) < self.rpm:
                    self._calls.append(now)
                    return waited
                delay = 60.0 - (now - self._calls[0])
            self._sleep(max(delay, 0.01))
            waited += max(delay, 0.01)


@dataclass
class UsageTotals:
    calls: int = 0
    cached_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    fallbacks: int = 0

    def add(self, resp: LLMResponse) -> None:
        self.calls += 1
        self.cached_calls += int(resp.cached)
        self.input_tokens += resp.input_tokens
        self.output_tokens += resp.output_tokens


# --------------------------------------------------------------------------- provider dasar
class BaseProvider(ABC):
    name = "base"

    def __init__(
        self,
        model: str,
        *,
        timeout: float = 20.0,
        max_retries: int = 3,
        backoff_base: float = 1.0,
        backoff_max: float = 20.0,
        retry_after_max: float = RETRY_AFTER_MAX_SECONDS,
        sleep: Callable[[float], None] = time.sleep,
        rng: Optional[random.Random] = None,
    ):
        self.model = model
        self.timeout = timeout
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self.backoff_max = backoff_max
        self.retry_after_max = retry_after_max
        self._sleep = sleep
        self._rng = rng or random.Random()

    # -- yang diimplementasikan provider
    @abstractmethod
    def _generate(self, prompt: str, system: Optional[str], json_schema: Optional[dict], temperature: float, max_output_tokens: Optional[int]) -> LLMResponse: ...

    def _generate_with_tools(self, messages: list[dict], tools: list[dict], system: Optional[str], temperature: float) -> LLMResponse:
        raise LLMError(f"{self.name} tidak mendukung function calling", provider=self.name)

    def _embed(self, texts: list[str], task: str) -> list[list[float]]:
        raise LLMError(f"{self.name} tidak menyediakan embedding", provider=self.name)

    # -- klasifikasi error (duck typing: SDK Gemini memakai .code, SDK Groq .status_code)
    def _classify_error(self, exc: Exception) -> tuple[bool, Optional[int]]:
        status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
        if not isinstance(status, int):
            status = None
        name = type(exc).__name__.lower()
        if status is not None:
            return status in RETRYABLE_STATUS, status
        if "timeout" in name or "connection" in name or isinstance(exc, (TimeoutError, ConnectionError)):
            return True, None
        return False, None

    def _run(self, op: str, fn: Callable[[], Any]) -> Any:
        attempts = self.max_retries + 1
        last: Optional[Exception] = None
        last_status: Optional[int] = None
        for attempt in range(attempts):
            hint: Optional[float] = None
            try:
                return fn()
            except (LLMError, ConfigError):  # salah konfigurasi tidak akan sembuh dengan mengulang
                raise
            except ValueError as exc:  # JSON tidak valid: coba lagi, model bisa saja meleset sekali
                last, last_status, retryable = exc, None, True
            except Exception as exc:  # noqa: BLE001 - error SDK beragam
                retryable, last_status = self._classify_error(exc)
                last = exc
                if last_status == 429:
                    hint = retry_after_seconds(exc)
                    if hint is not None and hint > self.retry_after_max:
                        retryable = False  # kuota harian/panjang: jangan menunggu, biarkan fallback mengambil alih
            _log("llm_error", provider=self.name, model=self.model, op=op, attempt=attempt + 1,
                 status=last_status, error_type=type(last).__name__, retryable=retryable, retry_after=hint)
            if not retryable:
                break
            if attempt < attempts - 1:
                delay = min(self.backoff_max, self.backoff_base * (2**attempt))
                delay *= 0.5 + self._rng.random() / 2  # jitter 50-100%
                if hint is not None:  # batas per menit: tunggu sesuai saran server (+ sedikit cadangan)
                    delay = max(delay, hint + 0.25)
                self._sleep(delay)
        raise LLMError(
            f"{self.name}/{self.model} gagal pada {op}: {type(last).__name__}",
            provider=self.name, status=last_status, retryable=True,
        ) from last

    # -- API publik provider
    def generate(self, prompt: str, system: Optional[str] = None, json_schema: Optional[dict] = None,
                 temperature: float = 0.2, max_output_tokens: Optional[int] = None) -> LLMResponse:
        def call() -> LLMResponse:
            start = time.perf_counter()
            resp = self._generate(prompt, system, json_schema, temperature, max_output_tokens)
            if json_schema is not None:
                resp.data = parse_json_text(resp.text)
                check_required(resp.data, json_schema)
            elif not resp.text.strip():
                raise LLMError(f"{self.name} mengembalikan respons kosong", provider=self.name, retryable=True)
            resp.latency_ms = int((time.perf_counter() - start) * 1000)
            resp.provider, resp.model = self.name, resp.model or self.model
            return resp

        return self._run("generate", call)

    def generate_with_tools(self, messages: list[dict], tools: list[dict], system: Optional[str] = None,
                            temperature: float = 0.2) -> LLMResponse:
        def call() -> LLMResponse:
            start = time.perf_counter()
            resp = self._generate_with_tools(messages, tools, system, temperature)
            resp.latency_ms = int((time.perf_counter() - start) * 1000)
            resp.provider, resp.model = self.name, resp.model or self.model
            return resp

        return self._run("generate_with_tools", call)

    def embed(self, texts: Sequence[str], task: str = "document") -> list[list[float]]:
        return self._run("embed", lambda: self._embed(list(texts), task))

    @property
    def embed_model_name(self) -> str:
        return ""


# --------------------------------------------------------------------------- Gemini
class GeminiProvider(BaseProvider):
    """Gemini API lewat SDK `google-genai`."""

    name = "gemini"
    EMBED_BATCH = 50

    def __init__(self, api_key: str, model: str, *, embed_model: str = "", thinking_budget: Optional[int] = None,
                 client: Any = None, **kwargs):
        super().__init__(model, **kwargs)
        if client is None and not api_key:
            raise ConfigError("GEMINI_API_KEY belum diisi")
        self._api_key = api_key
        self.embed_model = embed_model
        self.thinking_budget = thinking_budget
        self._client = client

    @property
    def embed_model_name(self) -> str:
        return self.embed_model

    def _types(self):
        from google.genai import types

        return types

    def _get_client(self):
        if self._client is None:
            from google import genai

            types = self._types()
            self._client = genai.Client(
                api_key=self._api_key,
                http_options=types.HttpOptions(timeout=int(self.timeout * 1000)),  # milidetik
            )
        return self._client

    def _config(self, *, system, temperature, max_output_tokens=None, json_schema=None, tools=None):
        types = self._types()
        cfg: dict[str, Any] = {"temperature": temperature}
        if system:
            cfg["system_instruction"] = system
        if max_output_tokens:
            cfg["max_output_tokens"] = max_output_tokens
        if json_schema is not None:
            cfg["response_mime_type"] = "application/json"
            fields = getattr(types.GenerateContentConfig, "model_fields", {})
            cfg["response_json_schema" if "response_json_schema" in fields else "response_schema"] = json_schema
        if tools:
            decl_fields = getattr(types.FunctionDeclaration, "model_fields", {})
            key = "parameters_json_schema" if "parameters_json_schema" in decl_fields else "parameters"
            cfg["tools"] = [types.Tool(function_declarations=[
                types.FunctionDeclaration(name=t["name"], description=t.get("description", ""), **{key: t["parameters"]})
                for t in tools
            ])]
        if self.thinking_budget is not None:
            cfg["thinking_config"] = types.ThinkingConfig(thinking_budget=self.thinking_budget)
        return types.GenerateContentConfig(**cfg)

    @staticmethod
    def _usage(resp) -> tuple[int, int]:
        usage = getattr(resp, "usage_metadata", None)
        if usage is None:
            return 0, 0
        inp = getattr(usage, "prompt_token_count", 0) or 0
        out = (getattr(usage, "candidates_token_count", 0) or 0) + (getattr(usage, "thoughts_token_count", 0) or 0)
        return int(inp), int(out)

    def _generate(self, prompt, system, json_schema, temperature, max_output_tokens) -> LLMResponse:
        resp = self._get_client().models.generate_content(
            model=self.model,
            contents=prompt,
            config=self._config(system=system, temperature=temperature, max_output_tokens=max_output_tokens,
                                json_schema=json_schema),
        )
        inp, out = self._usage(resp)
        return LLMResponse(text=getattr(resp, "text", None) or "", input_tokens=inp, output_tokens=out)

    def _to_contents(self, messages: list[dict]) -> list:
        types = self._types()
        contents = []
        for msg in messages:
            role = msg["role"]
            if role == "assistant":
                if msg.get("_raw") is not None and msg.get("_raw_provider") == self.name:
                    contents.append(msg["_raw"])  # menjaga thought signature bila ada
                    continue
                parts = [types.Part(text=msg["content"])] if msg.get("content") else []
                for call in msg.get("tool_calls", []):
                    parts.append(types.Part(function_call=types.FunctionCall(name=call["name"], args=call["args"])))
                contents.append(types.Content(role="model", parts=parts))
            elif role == "tool":
                payload = parse_json_text(msg["content"])
                payload = payload if isinstance(payload, dict) else {"result": payload}
                contents.append(types.Content(role="user", parts=[
                    types.Part(function_response=types.FunctionResponse(name=msg["name"], response=payload))
                ]))
            else:
                contents.append(types.Content(role="user", parts=[types.Part(text=msg["content"])]))
        return contents

    def _generate_with_tools(self, messages, tools, system, temperature) -> LLMResponse:
        resp = self._get_client().models.generate_content(
            model=self.model,
            contents=self._to_contents(messages),
            config=self._config(system=system, temperature=temperature, tools=tools),
        )
        inp, out = self._usage(resp)
        calls = [ToolCall(name=fc.name, args=dict(fc.args or {}), id=getattr(fc, "id", None) or fc.name)
                 for fc in (getattr(resp, "function_calls", None) or [])]
        text = "" if calls else (getattr(resp, "text", None) or "")
        candidates = getattr(resp, "candidates", None) or []
        raw = candidates[0].content if candidates else None
        return LLMResponse(text=text, tool_calls=calls, input_tokens=inp, output_tokens=out, raw_message=raw)

    def _embed(self, texts, task) -> list[list[float]]:
        if not self.embed_model:
            raise ConfigError("GEMINI_EMBED_MODEL belum diisi")
        types = self._types()
        legacy = "embedding-001" in self.embed_model
        vectors: list[list[float]] = []
        for i in range(0, len(texts), self.EMBED_BATCH):
            batch = texts[i:i + self.EMBED_BATCH]
            if legacy:
                # gemini-embedding-001: task_type didukung, list string -> satu vektor per teks.
                contents: Any = batch
                config = types.EmbedContentConfig(
                    task_type="RETRIEVAL_QUERY" if task == "query" else "RETRIEVAL_DOCUMENT")
            else:
                # gemini-embedding-2 dst.: tanpa task_type (pakai prefiks teks), dan list string
                # digabung jadi SATU vektor, jadi tiap teks dibungkus Content tersendiri.
                prefix = "task: search result | query: " if task == "query" else "title: none | text: "
                contents = [types.Content(parts=[types.Part(text=prefix + t)]) for t in batch]
                config = None
            resp = self._get_client().models.embed_content(model=self.embed_model, contents=contents, config=config)
            got = [list(e.values) for e in (resp.embeddings or [])]
            if len(got) != len(batch):
                raise LLMError(
                    f"embedding {self.embed_model}: diminta {len(batch)} vektor, diterima {len(got)}",
                    provider=self.name)
            vectors.extend(got)
        return vectors


# --------------------------------------------------------------------------- Groq
class GroqProvider(BaseProvider):
    """Groq API lewat SDK `groq` (format OpenAI chat completions). Tidak punya embedding."""

    name = "groq"

    def __init__(self, api_key: str, model: str, *, json_mode: str = "json_object", client: Any = None, **kwargs):
        super().__init__(model, **kwargs)
        if client is None and not api_key:
            raise ConfigError("GROQ_API_KEY belum diisi")
        self._api_key = api_key
        self.json_mode = json_mode
        self._client = client

    def _get_client(self):
        if self._client is None:
            from groq import Groq

            self._client = Groq(api_key=self._api_key, timeout=self.timeout, max_retries=0)  # retry diatur di sini
        return self._client

    @staticmethod
    def _usage(resp) -> tuple[int, int]:
        usage = getattr(resp, "usage", None)
        if usage is None:
            return 0, 0
        return int(getattr(usage, "prompt_tokens", 0) or 0), int(getattr(usage, "completion_tokens", 0) or 0)

    def _generate(self, prompt, system, json_schema, temperature, max_output_tokens) -> LLMResponse:
        kwargs: dict[str, Any] = {"model": self.model, "temperature": temperature}
        sys_text = system or ""
        if json_schema is not None:
            if self.json_mode == "json_schema":
                kwargs["response_format"] = {"type": "json_schema",
                                             "json_schema": {"name": "output", "schema": json_schema}}
            else:
                kwargs["response_format"] = {"type": "json_object"}
                sys_text += ("\n\nBalas HANYA dengan satu objek JSON valid, tanpa teks lain, sesuai skema JSON berikut:\n"
                             + json.dumps(json_schema, ensure_ascii=False))
        if max_output_tokens:
            kwargs["max_tokens"] = max_output_tokens
        messages = ([{"role": "system", "content": sys_text}] if sys_text else []) + [{"role": "user", "content": prompt}]
        resp = self._get_client().chat.completions.create(messages=messages, **kwargs)
        inp, out = self._usage(resp)
        return LLMResponse(text=resp.choices[0].message.content or "", input_tokens=inp, output_tokens=out)

    @staticmethod
    def _to_messages(messages: list[dict], system: Optional[str]) -> list[dict]:
        out: list[dict] = [{"role": "system", "content": system}] if system else []
        for msg in messages:
            if msg["role"] == "assistant":
                item: dict[str, Any] = {"role": "assistant", "content": msg.get("content") or None}
                if msg.get("tool_calls"):
                    item["tool_calls"] = [{
                        "id": c["id"], "type": "function",
                        "function": {"name": c["name"], "arguments": json.dumps(c["args"], ensure_ascii=False)},
                    } for c in msg["tool_calls"]]
                out.append(item)
            elif msg["role"] == "tool":
                out.append({"role": "tool", "tool_call_id": msg["tool_call_id"], "content": msg["content"]})
            else:
                out.append({"role": "user", "content": msg["content"]})
        return out

    def _generate_with_tools(self, messages, tools, system, temperature) -> LLMResponse:
        resp = self._get_client().chat.completions.create(
            model=self.model,
            temperature=temperature,
            messages=self._to_messages(messages, system),
            tools=[{"type": "function", "function": {"name": t["name"], "description": t.get("description", ""),
                                                     "parameters": t["parameters"]}} for t in tools],
            tool_choice="auto",
        )
        inp, out = self._usage(resp)
        message = resp.choices[0].message
        calls = []
        for tc in (getattr(message, "tool_calls", None) or []):
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            calls.append(ToolCall(name=tc.function.name, args=args if isinstance(args, dict) else {}, id=tc.id))
        return LLMResponse(text=message.content or "", tool_calls=calls, input_tokens=inp, output_tokens=out)


# --------------------------------------------------------------------------- Mock
_WORD_RE = re.compile(r"[a-z0-9]+")
_MOCK_STOPWORDS = frozenset(
    "yang dan di ke dari itu ini ada apa apakah berapa untuk dengan atau saya kami bisa mau ingin tolong ya dong sih "
    "the a an is are do does you your i we to of in on for what how can".split()
)


def hash_embedding(text: str, dim: int = 256) -> list[float]:
    """Embedding deterministik berbasis hashing kata + trigram karakter (tanpa jaringan, tanpa model)."""
    vec = [0.0] * dim
    words = [w for w in _WORD_RE.findall(text.lower()) if w not in _MOCK_STOPWORDS]
    feats: list[tuple[str, float]] = [(w, 1.0) for w in words]
    for word in words:
        padded = f"^{word}$"
        feats.extend((padded[i:i + 3], 0.35) for i in range(len(padded) - 2))
    for feat, weight in feats:
        digest = hashlib.sha1(feat.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        vec[idx] += weight if digest[4] % 2 == 0 else -weight
    norm = sum(v * v for v in vec) ** 0.5
    return [v / norm for v in vec] if norm else vec


class MockLLM(BaseProvider):
    """LLM tiruan deterministik untuk test dan mode offline.

    - `responses`: antrean keluaran `generate` (str, dict/list -> JSON, atau Exception untuk dilempar).
    - `tool_responses`: antrean keluaran `generate_with_tools` (list[ToolCall], str, atau Exception).
    - `handler(prompt, system, json_schema)`: fungsi pengganti bila antrean kosong.
    - Tanpa keduanya: jawaban "ekstraktif" dari blok <data>...</data> di prompt, sehingga alur
      RAG tetap bisa dijalankan ujung ke ujung tanpa model sungguhan.
    """

    name = "mock"

    def __init__(self, responses: Optional[list] = None, tool_responses: Optional[list] = None,
                 handler: Optional[Callable[[str, Optional[str], Optional[dict]], Any]] = None,
                 model: str = "mock-1", embed_dim: int = 256, **kwargs):
        kwargs.setdefault("backoff_base", 0.0)
        super().__init__(model, **kwargs)
        self.responses = list(responses or [])
        self.tool_responses = list(tool_responses or [])
        self.handler = handler
        self.embed_dim = embed_dim
        self.calls: list[dict] = []

    @property
    def embed_model_name(self) -> str:
        return f"mock-hash-{self.embed_dim}"

    # -- jawaban bawaan
    @staticmethod
    def _extract_data(prompt: str) -> str:
        blocks = re.findall(r"<data>(.*?)</data>", prompt, flags=re.DOTALL)
        text = " ".join(" ".join(b.split()) for b in blocks)
        return re.sub(r"\[sumber:[^\]]*\]\s*", "", text).strip()

    def _default(self, prompt: str, json_schema: Optional[dict]) -> Any:
        data_text = self._extract_data(prompt)
        words = data_text.split()
        answer = " ".join(words[:110]) if words else "Mock: tidak ada data pada prompt."
        if json_schema is None:
            return answer
        source_ids = list(dict.fromkeys(re.findall(r"\[sumber:\s*([^\]\s]+)\]", prompt)))
        return self._fill_schema(json_schema, answer, source_ids)

    def _fill_schema(self, schema: dict, answer: str, source_ids: list[str], key: str = "") -> Any:
        kind = schema.get("type")
        if kind == "object":
            return {k: self._fill_schema(v, answer, source_ids, k) for k, v in schema.get("properties", {}).items()}
        if kind == "array":
            if key in ("used_sources", "sources"):
                return source_ids[:3]
            n = schema.get("minItems", 0)
            return [self._fill_schema(schema.get("items", {"type": "string"}), answer, source_ids, key) for _ in range(n)]
        if kind == "boolean":
            return False
        if kind in ("integer", "number"):
            return 0
        if "enum" in schema:
            return schema["enum"][0]
        return answer if key in ("answer", "summary_text", "text") else ""

    def _next(self, queue: list, prompt: str, system: Optional[str], json_schema: Optional[dict]) -> Any:
        if queue:
            item = queue.pop(0)
            if isinstance(item, Exception):
                raise item
            return item
        if self.handler is not None:
            return self.handler(prompt, system, json_schema)
        return self._default(prompt, json_schema)

    def _generate(self, prompt, system, json_schema, temperature, max_output_tokens) -> LLMResponse:
        self.calls.append({"op": "generate", "prompt": prompt, "system": system, "json_schema": json_schema})
        out = self._next(self.responses, prompt, system, json_schema)
        text = out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)
        return LLMResponse(text=text, input_tokens=estimate_tokens(prompt + (system or "")),
                           output_tokens=estimate_tokens(text))

    def _generate_with_tools(self, messages, tools, system, temperature) -> LLMResponse:
        self.calls.append({"op": "generate_with_tools", "messages": messages, "tools": tools, "system": system})
        out: Any = ""
        if self.tool_responses:
            out = self.tool_responses.pop(0)
            if isinstance(out, Exception):
                raise out
        joined = " ".join(str(m.get("content", "")) for m in messages)
        if isinstance(out, list):
            return LLMResponse(tool_calls=out, input_tokens=estimate_tokens(joined), output_tokens=5)
        return LLMResponse(text=str(out), input_tokens=estimate_tokens(joined), output_tokens=estimate_tokens(str(out)))

    def _embed(self, texts, task) -> list[list[float]]:
        return [hash_embedding(t, self.embed_dim) for t in texts]


# --------------------------------------------------------------------------- client gabungan
def _log(event: str, **fields: Any) -> None:
    """Log JSON satu baris. Hanya metadata; isi prompt/jawaban tidak pernah dicatat."""
    logger.info(json.dumps({"event": event, **fields}, ensure_ascii=False, default=str))


class LLMClient:
    """Pintu tunggal ke LLM: cache -> rate limit -> provider utama -> (gagal) provider cadangan."""

    def __init__(self, primary: BaseProvider, fallback: Optional[BaseProvider] = None, *,
                 embedder: Optional[BaseProvider] = None, cache: Optional[DiskCache] = None,
                 rpm: int = 0, clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], None] = time.sleep):
        self.primary = primary
        self.fallback = fallback
        self.embedder = embedder or primary
        self.cache = cache
        self.usage = UsageTotals()
        self._limiters = {p.name: RateLimiter(rpm, clock=clock, sleep=sleep)
                          for p in (primary, fallback, self.embedder) if p is not None}

    @property
    def provider_name(self) -> str:
        return self.primary.name

    @property
    def model_name(self) -> str:
        return self.primary.model

    @property
    def embed_model_name(self) -> str:
        return self.embedder.embed_model_name

    def _providers(self) -> list[BaseProvider]:
        return [self.primary] + ([self.fallback] if self.fallback is not None else [])

    def _with_fallback(self, op: str, call: Callable[[BaseProvider], LLMResponse]) -> LLMResponse:
        error: Optional[LLMError] = None
        for index, provider in enumerate(self._providers()):
            try:
                self._limiters[provider.name].acquire()
                resp = call(provider)
            except LLMError as exc:
                error = exc
                if index == 0 and self.fallback is not None:
                    self.usage.fallbacks += 1
                    _log("llm_fallback", op=op, from_provider=provider.name, to_provider=self.fallback.name,
                         status=exc.status)
                continue
            self.usage.add(resp)
            _log("llm_call", op=op, provider=resp.provider, model=resp.model, ok=True, cached=False,
                 latency_ms=resp.latency_ms, input_tokens=resp.input_tokens, output_tokens=resp.output_tokens)
            return resp
        assert error is not None
        raise error

    def generate(self, prompt: str, system: Optional[str] = None, json_schema: Optional[dict] = None,
                 temperature: float = 0.2, max_output_tokens: Optional[int] = None,
                 use_cache: bool = True) -> LLMResponse:
        caching = self.cache is not None and use_cache
        keys = {}
        if caching:
            for provider in self._providers():
                key = DiskCache.make_key("generate", provider.name, provider.model, prompt, system, json_schema,
                                         temperature, max_output_tokens)
                keys[provider.name] = key
                hit = self.cache.get(key)
                if hit is not None:
                    resp = LLMResponse(text=hit["text"], data=hit.get("data"), provider=provider.name,
                                       model=hit.get("model", provider.model), input_tokens=hit.get("input_tokens", 0),
                                       output_tokens=hit.get("output_tokens", 0), latency_ms=0, cached=True)
                    self.usage.add(resp)
                    _log("llm_call", op="generate", provider=resp.provider, model=resp.model, ok=True, cached=True,
                         latency_ms=0, input_tokens=resp.input_tokens, output_tokens=resp.output_tokens)
                    return resp
                break  # hanya cek cache provider utama; cadangan dicek setelah utama gagal
        resp = self._with_fallback("generate", lambda p: p.generate(prompt, system, json_schema, temperature,
                                                                    max_output_tokens))
        if caching:
            key = keys.get(resp.provider) or DiskCache.make_key(
                "generate", resp.provider, resp.model, prompt, system, json_schema, temperature, max_output_tokens)
            self.cache.set(key, {"text": resp.text, "data": resp.data, "model": resp.model,
                                 "input_tokens": resp.input_tokens, "output_tokens": resp.output_tokens})
        return resp

    def generate_with_tools(self, messages: list[dict], tools: list[dict], system: Optional[str] = None,
                            temperature: float = 0.2) -> LLMResponse:
        return self._with_fallback("generate_with_tools",
                                   lambda p: p.generate_with_tools(messages, tools, system, temperature))

    def embed(self, texts: Sequence[str], task: str = "document") -> list[list[float]]:
        """Embedding memakai satu model tetap (tanpa fallback, karena dimensi antarmodel berbeda)."""
        texts = list(texts)
        model = self.embedder.embed_model_name
        results: list[Optional[list[float]]] = [None] * len(texts)
        keys = [DiskCache.make_key("embed", self.embedder.name, model, task, t) for t in texts]
        if self.cache is not None:
            for i, key in enumerate(keys):
                hit = self.cache.get(key)
                if hit is not None:
                    results[i] = hit["vector"]
        missing = [i for i, r in enumerate(results) if r is None]
        if missing:
            self._limiters[self.embedder.name].acquire()
            start = time.perf_counter()
            vectors = self.embedder.embed([texts[i] for i in missing], task)
            _log("llm_call", op="embed", provider=self.embedder.name, model=model, ok=True, n_texts=len(missing),
                 latency_ms=int((time.perf_counter() - start) * 1000))
            for i, vector in zip(missing, vectors):
                results[i] = vector
                if self.cache is not None:
                    self.cache.set(keys[i], {"vector": vector})
        return results  # type: ignore[return-value]


class EmbedderTidakTersedia(BaseProvider):
    """Pengganti embedder yang gagal dikonfigurasi (mis. GEMINI_EMBED_MODEL kosong; temuan K1, 30 Nov 2026).

    Generasi teks (survei, intent, ringkasan, jawaban asisten) tetap jalan; hanya embed() yang gagal dengan LLMError,
    sehingga pencarian asisten memakai pencocokan leksikal saja dan /health melaporkan penyebabnya. Dulu salah
    konfigurasi embedding membuat get_llm_client() gagal total dan SEMUA fitur LLM menjawab 500.
    """

    name = "embedding-tidak-tersedia"

    def __init__(self, alasan: str):
        super().__init__("-", max_retries=0)
        self.alasan = alasan

    @property
    def embed_model_name(self) -> str:
        return "tidak-tersedia"

    def _generate(self, prompt: str, system: Optional[str], json_schema: Optional[dict], temperature: float,
                  max_output_tokens: Optional[int]) -> LLMResponse:
        raise LLMError(f"embedder tidak dipakai untuk generasi teks: {self.alasan}", provider=self.name)

    def _embed(self, texts: list[str], task: str) -> list[list[float]]:
        raise LLMError(f"embedding tidak tersedia: {self.alasan}", provider=self.name)


# --------------------------------------------------------------------------- factory
def build_provider(name: str, settings: Settings, model: Optional[str] = None) -> BaseProvider:
    common = {"timeout": settings.llm_timeout_seconds, "max_retries": settings.llm_max_retries,
              "retry_after_max": settings.llm_retry_after_max_seconds}
    if name == "mock":
        return MockLLM()
    if name == "gemini":
        chosen = model or settings.gemini_model
        if not chosen:
            raise ConfigError("GEMINI_MODEL belum diisi")
        return GeminiProvider(settings.gemini_api_key, chosen, embed_model=settings.gemini_embed_model,
                              thinking_budget=settings.gemini_thinking_budget, **common)
    if name == "groq":
        chosen = model or settings.groq_model
        if not chosen:
            raise ConfigError("GROQ_MODEL belum diisi")
        return GroqProvider(settings.groq_api_key, chosen, json_mode=settings.groq_json_mode, **common)
    raise ConfigError(f"Provider LLM tidak dikenal: {name!r}")


def build_embedder(settings: Settings) -> BaseProvider:
    if settings.embed_provider == "mock":
        return MockLLM()
    if not settings.gemini_embed_model:
        raise ConfigError("GEMINI_EMBED_MODEL belum diisi")
    return GeminiProvider(settings.gemini_api_key, settings.gemini_model or "-",
                          embed_model=settings.gemini_embed_model, timeout=settings.llm_timeout_seconds,
                          max_retries=settings.llm_max_retries, retry_after_max=settings.llm_retry_after_max_seconds)


def get_llm_client(settings: Optional[Settings] = None, *, provider: Optional[str] = None,
                   model: Optional[str] = None, fallback: Optional[str] = None,
                   use_cache: Optional[bool] = None) -> LLMClient:
    """Bangun LLMClient dari Settings. `provider`/`model` menimpa env (dipakai compare_llm.py)."""
    settings = settings or get_settings()
    primary_name = provider or settings.llm_provider
    primary = build_provider(primary_name, settings, model)

    fallback_name = settings.llm_fallback_provider if fallback is None else fallback
    fallback_provider: Optional[BaseProvider] = None
    if fallback_name and fallback_name != primary_name:
        try:
            fallback_provider = build_provider(fallback_name, settings)
        except ConfigError as exc:  # cadangan belum dikonfigurasi: lanjut tanpa cadangan
            _log("llm_fallback_unavailable", provider=fallback_name, reason=str(exc))

    caching = settings.llm_cache_enabled if use_cache is None else use_cache
    cache = DiskCache(settings.cache_dir / "llm") if caching else None
    try:
        embedder = build_embedder(settings)
    except ConfigError as exc:  # embedding salah konfigurasi tidak boleh mematikan generasi teks (temuan K1)
        logger.warning(json.dumps({"event": "llm_embedder_unavailable", "reason": str(exc)}, ensure_ascii=False))
        embedder = EmbedderTidakTersedia(str(exc))
    return LLMClient(primary, fallback_provider, embedder=embedder, cache=cache, rpm=settings.llm_rpm)


def periksa_konfigurasi_llm(settings: Optional[Settings] = None) -> dict[str, str]:
    """Masalah konfigurasi yang membuat fitur LLM diam-diam memakai cadangan (temuan K1), per komponen:
    `llm_utama`, `llm_cadangan`, `embedding`. Dict kosong = lengkap (atau mode mock). Hanya membangun provider,
    tidak memanggil jaringan, jadi aman dipakai health check."""
    settings = settings or get_settings()
    masalah: dict[str, str] = {}
    try:
        build_provider(settings.llm_provider, settings)
    except ConfigError as exc:
        masalah["llm_utama"] = str(exc)
    cadangan = settings.llm_fallback_provider
    if cadangan and cadangan != settings.llm_provider:
        try:
            build_provider(cadangan, settings)
        except ConfigError as exc:
            masalah["llm_cadangan"] = str(exc)
    try:
        build_embedder(settings)
    except ConfigError as exc:
        masalah["embedding"] = str(exc)
    else:
        if settings.embed_provider == "mock" and settings.llm_provider != "mock":
            masalah["embedding"] = ("embedding tiruan (mock) dipakai bersama LLM sungguhan; isi GEMINI_API_KEY dan "
                                    "GEMINI_EMBED_MODEL agar pencarian asisten memakai embedding yang dikalibrasi")
    return masalah
