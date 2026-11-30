import json
import logging
from types import SimpleNamespace

import pytest

from sumping_ai.config import ConfigError
from sumping_ai.llm.client import (BaseProvider, DiskCache, EmbedderTidakTersedia, GeminiProvider, GroqProvider,
                                   LLMClient, LLMError, LLMResponse, MockLLM, RateLimiter, ToolCall, get_llm_client,
                                   hash_embedding, parse_json_text, periksa_konfigurasi_llm, tool_result_message)
from tests.conftest import make_settings


class HttpError(Exception):
    def __init__(self, status_code):
        super().__init__(f"http {status_code}")
        self.status_code = status_code


class FlakyProvider(BaseProvider):
    """Gagal sesuai daftar `errors`, lalu berhasil."""
    name = "flaky"

    def __init__(self, errors, **kwargs):
        self.sleeps = []
        super().__init__("flaky-1", sleep=self.sleeps.append, **kwargs)
        self.errors = list(errors)
        self.attempts = 0

    def _generate(self, prompt, system, json_schema, temperature, max_output_tokens):
        self.attempts += 1
        if self.errors:
            raise self.errors.pop(0)
        return LLMResponse(text="berhasil", input_tokens=10, output_tokens=2)


# --------------------------------------------------------------------------- MockLLM
def test_mock_is_deterministic():
    prompt = "<data>\n[sumber: menu.csv#M01]\nMenu: Nasi\nHarga: Rp7.000\n</data>\n<pertanyaan>harga nasi?</pertanyaan>"
    first, second = MockLLM().generate(prompt), MockLLM().generate(prompt)
    assert first.text == second.text == "Menu: Nasi Harga: Rp7.000"
    assert first.provider == "mock" and first.input_tokens > 0 and first.latency_ms >= 0


def test_mock_fills_json_schema_from_prompt():
    schema = {"type": "object", "properties": {"answer": {"type": "string"}, "refused": {"type": "boolean"},
                                               "used_sources": {"type": "array", "items": {"type": "string"}}},
              "required": ["answer", "refused", "used_sources"]}
    resp = MockLLM().generate("<data>\n[sumber: menu.csv#M01]\nNasi Rp7.000\n</data>", json_schema=schema)
    assert resp.data == {"answer": "Nasi Rp7.000", "refused": False, "used_sources": ["menu.csv#M01"]}


def test_mock_embedding_is_deterministic_and_normalized():
    a, b = hash_embedding("harga cobek belut"), hash_embedding("harga cobek belut")
    assert a == b and len(a) == 256
    assert abs(sum(v * v for v in a) - 1.0) < 1e-9
    assert MockLLM().embed(["satu", "dua"]) == [hash_embedding("satu"), hash_embedding("dua")]


def test_parse_json_text_tolerates_fences_and_preamble():
    assert parse_json_text('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json_text('Berikut hasilnya: {"a": [1, 2]} semoga membantu') == {"a": [1, 2]}
    with pytest.raises(ValueError):
        parse_json_text("bukan json")


# --------------------------------------------------------------------------- retry / backoff
def test_structured_output_retries_once_on_invalid_json():
    schema = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}
    mock = MockLLM(responses=["ini bukan json", {"answer": "ok"}])
    resp = mock.generate("p", json_schema=schema)
    assert resp.data == {"answer": "ok"} and len(mock.calls) == 2


def test_missing_required_field_is_retried():
    schema = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}
    mock = MockLLM(responses=[{"lain": 1}, {"answer": "ok"}])
    assert mock.generate("p", json_schema=schema).data["answer"] == "ok"


def test_retry_with_exponential_backoff_on_429_and_5xx():
    provider = FlakyProvider([HttpError(429), HttpError(503)], max_retries=3, backoff_base=1.0)
    resp = provider.generate("halo")
    assert resp.text == "berhasil" and provider.attempts == 3
    assert len(provider.sleeps) == 2
    assert 0.5 <= provider.sleeps[0] <= 1.0 and 1.0 <= provider.sleeps[1] <= 2.0  # 1s lalu 2s, jitter 50-100%


def test_timeout_is_retried():
    provider = FlakyProvider([TimeoutError("lambat")], max_retries=1)
    assert provider.generate("halo").text == "berhasil"


def test_client_error_is_not_retried():
    provider = FlakyProvider([HttpError(400)], max_retries=3)
    with pytest.raises(LLMError) as err:
        provider.generate("halo")
    assert provider.attempts == 1 and provider.sleeps == [] and err.value.status == 400


def test_retries_exhausted_raises_llm_error():
    provider = FlakyProvider([HttpError(429)] * 5, max_retries=2)
    with pytest.raises(LLMError) as err:
        provider.generate("halo")
    assert provider.attempts == 3 and err.value.status == 429 and err.value.provider == "flaky"


# --------------------------------------------------------------------------- fallback
def test_fallback_when_primary_fails():
    primary = FlakyProvider([HttpError(429)] * 9, max_retries=1)
    backup = MockLLM(responses=["jawaban cadangan"])
    client = LLMClient(primary, backup)
    resp = client.generate("halo")
    assert resp.text == "jawaban cadangan" and resp.provider == "mock"
    assert client.usage.fallbacks == 1 and client.usage.calls == 1


def test_error_when_all_providers_fail():
    client = LLMClient(FlakyProvider([HttpError(500)] * 9, max_retries=0), FlakyProvider([HttpError(500)] * 9, max_retries=0))
    with pytest.raises(LLMError):
        client.generate("halo")


def test_no_fallback_needed_when_primary_ok():
    backup = MockLLM(responses=["cadangan"])
    client = LLMClient(MockLLM(responses=["utama"]), backup)
    assert client.generate("halo").text == "utama" and backup.calls == [] and client.usage.fallbacks == 0


# --------------------------------------------------------------------------- cache & rate limit
def test_disk_cache_hit_skips_provider_and_never_stores_prompt(tmp_path):
    mock = MockLLM(responses=["pertama", "kedua"])
    client = LLMClient(mock, cache=DiskCache(tmp_path))
    prompt = "RAHASIA nomor 081234567890 atas nama Budi"
    first, second = client.generate(prompt), client.generate(prompt)
    assert (first.text, first.cached) == ("pertama", False)
    assert (second.text, second.cached) == ("pertama", True)
    assert len(mock.calls) == 1
    stored = "".join(p.read_text(encoding="utf-8") for p in tmp_path.rglob("*.json"))
    assert "081234567890" not in stored and "Budi" not in stored


def test_cache_key_depends_on_parameters(tmp_path):
    mock = MockLLM(responses=["a", "b", "c"])
    client = LLMClient(mock, cache=DiskCache(tmp_path))
    assert client.generate("p", temperature=0.1).text == "a"
    assert client.generate("p", temperature=0.9).text == "b"
    assert client.generate("p", system="lain", temperature=0.1).text == "c"
    assert client.generate("p", temperature=0.1, use_cache=False).text  # tidak membaca cache
    assert len(mock.calls) == 4


def test_embedding_cache(tmp_path):
    embedder = MockLLM()
    client = LLMClient(MockLLM(), embedder=embedder, cache=DiskCache(tmp_path))
    first = client.embed(["a", "b"])
    second = client.embed(["a", "b", "c"])
    assert second[:2] == first and len(second) == 3


def test_rate_limiter_waits_for_free_slot():
    now = [0.0]
    sleeps = []

    def sleep(seconds):
        sleeps.append(seconds)
        now[0] += seconds

    limiter = RateLimiter(2, clock=lambda: now[0], sleep=sleep)
    assert limiter.acquire() == 0.0 and limiter.acquire() == 0.0
    waited = limiter.acquire()
    assert sleeps and 59.9 <= waited <= 60.1


def test_rate_limiter_disabled_when_zero():
    assert RateLimiter(0, sleep=lambda s: pytest.fail("tidak boleh menunggu")).acquire() == 0.0


# --------------------------------------------------------------------------- logging
def test_logs_are_json_without_prompt_content(caplog):
    client = LLMClient(MockLLM(responses=["Halo Bu Sari"]))
    with caplog.at_level(logging.INFO, logger="sumping_ai.llm"):
        client.generate("Nama saya Budi Santoso, HP 081234567890", system="rahasia sistem")
    assert caplog.records
    for record in caplog.records:
        payload = json.loads(record.getMessage())
        assert payload["event"].startswith("llm_")
        text = record.getMessage()
        assert "Budi" not in text and "081234567890" not in text and "rahasia" not in text and "Sari" not in text
    call = json.loads(caplog.records[-1].getMessage())
    assert call["provider"] == "mock" and "latency_ms" in call and call["input_tokens"] > 0


# --------------------------------------------------------------------------- Gemini (SDK tiruan, tanpa jaringan)
class FakeGeminiModels:
    def __init__(self, response=None, embeddings_per_call=None):
        self.response = response
        self.embeddings_per_call = embeddings_per_call
        self.calls = []

    def generate_content(self, **kwargs):
        self.calls.append(kwargs)
        return self.response

    def embed_content(self, **kwargs):
        self.calls.append(kwargs)
        n = self.embeddings_per_call if self.embeddings_per_call is not None else len(kwargs["contents"])
        return SimpleNamespace(embeddings=[SimpleNamespace(values=[0.1, 0.2]) for _ in range(n)])


def gemini(models, **kwargs):
    return GeminiProvider("", "gemini-uji", client=SimpleNamespace(models=models), **kwargs)


def test_gemini_generate_builds_json_config_and_reads_usage():
    usage = SimpleNamespace(prompt_token_count=120, candidates_token_count=30, thoughts_token_count=10)
    models = FakeGeminiModels(SimpleNamespace(text='{"answer": "ok"}', usage_metadata=usage))
    schema = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}
    resp = gemini(models).generate("pertanyaan", system="aturan", json_schema=schema, temperature=0.1)
    config = models.calls[0]["config"]
    assert models.calls[0]["model"] == "gemini-uji" and models.calls[0]["contents"] == "pertanyaan"
    assert config.system_instruction == "aturan" and config.response_mime_type == "application/json"
    assert (getattr(config, "response_json_schema", None) or config.response_schema) is not None
    assert resp.data == {"answer": "ok"} and (resp.input_tokens, resp.output_tokens) == (120, 40)


def test_gemini_tool_calls_are_parsed():
    call = SimpleNamespace(name="get_menu_availability", args={"item_name": "Cobek Belut"}, id=None)
    models = FakeGeminiModels(SimpleNamespace(text=None, function_calls=[call], candidates=[], usage_metadata=None))
    tools = [{"name": "get_menu_availability", "description": "cek",
              "parameters": {"type": "object", "properties": {"item_name": {"type": "string"}}}}]
    resp = gemini(models).generate_with_tools([{"role": "user", "content": "cobek belut ada?"}], tools)
    assert resp.tool_calls == [ToolCall("get_menu_availability", {"item_name": "Cobek Belut"}, "get_menu_availability")]
    assert models.calls[0]["config"].tools[0].function_declarations[0].name == "get_menu_availability"


def test_gemini_tool_result_messages_are_converted():
    models = FakeGeminiModels(SimpleNamespace(text="3 meja kosong", function_calls=None, candidates=[], usage_metadata=None))
    call = ToolCall("get_live_status", {}, "c1")
    messages = [{"role": "user", "content": "ada meja?"},
                LLMResponse(tool_calls=[call], provider="groq").assistant_message(),
                tool_result_message(call, {"ok": True})]
    assert gemini(models).generate_with_tools(messages, []).text == "3 meja kosong"
    contents = models.calls[0]["contents"]
    assert [c.role for c in contents] == ["user", "model", "user"]
    assert contents[2].parts[0].function_response.name == "get_live_status"


def test_gemini_embedding_2_wraps_each_text_separately():
    models = FakeGeminiModels()
    vectors = gemini(models, embed_model="gemini-embedding-2").embed(["a", "b", "c"], task="query")
    assert len(vectors) == 3
    contents = models.calls[0]["contents"]
    assert len(contents) == 3 and contents[0].parts[0].text == "task: search result | query: a"
    assert models.calls[0]["config"] is None


def test_gemini_embedding_001_uses_task_type():
    models = FakeGeminiModels()
    gemini(models, embed_model="gemini-embedding-001").embed(["a", "b"], task="document")
    assert models.calls[0]["contents"] == ["a", "b"]
    assert models.calls[0]["config"].task_type == "RETRIEVAL_DOCUMENT"


def test_gemini_embedding_count_mismatch_is_an_error():
    models = FakeGeminiModels(embeddings_per_call=1)  # API menggabungkan jadi satu vektor
    with pytest.raises(LLMError, match="diminta 3 vektor"):
        gemini(models, embed_model="gemini-embedding-2", max_retries=0).embed(["a", "b", "c"])


def test_gemini_requires_api_key_and_embed_model():
    with pytest.raises(ConfigError):
        GeminiProvider("", "gemini-uji")
    with pytest.raises(ConfigError):
        gemini(FakeGeminiModels(), max_retries=0).embed(["a"])


# --------------------------------------------------------------------------- Groq (SDK tiruan)
class FakeGroqCompletions:
    def __init__(self, message):
        self.message = message
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(choices=[SimpleNamespace(message=self.message)],
                               usage=SimpleNamespace(prompt_tokens=50, completion_tokens=7))


def groq(completions, **kwargs):
    client = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    return GroqProvider("", "model-uji", client=client, **kwargs)


def test_groq_json_object_mode_puts_schema_in_system_prompt():
    completions = FakeGroqCompletions(SimpleNamespace(content='{"answer": "ok"}', tool_calls=None))
    schema = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}
    resp = groq(completions).generate("tanya", system="aturan", json_schema=schema)
    sent = completions.calls[0]
    assert sent["response_format"] == {"type": "json_object"}
    assert sent["messages"][0]["role"] == "system" and "JSON" in sent["messages"][0]["content"]
    assert '"answer"' in sent["messages"][0]["content"] and sent["messages"][1] == {"role": "user", "content": "tanya"}
    assert resp.data == {"answer": "ok"} and (resp.input_tokens, resp.output_tokens) == (50, 7)


def test_groq_json_schema_mode():
    completions = FakeGroqCompletions(SimpleNamespace(content='{"answer": "ok"}', tool_calls=None))
    schema = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}
    groq(completions, json_mode="json_schema").generate("tanya", json_schema=schema)
    assert completions.calls[0]["response_format"]["type"] == "json_schema"


def test_groq_tool_calls_are_parsed():
    tool_call = SimpleNamespace(id="call_1", function=SimpleNamespace(name="get_live_status", arguments="{}"))
    completions = FakeGroqCompletions(SimpleNamespace(content=None, tool_calls=[tool_call]))
    resp = groq(completions).generate_with_tools([{"role": "user", "content": "ada meja?"}],
                                                 [{"name": "get_live_status", "parameters": {"type": "object", "properties": {}}}])
    assert resp.tool_calls == [ToolCall("get_live_status", {}, "call_1")]
    assert completions.calls[0]["tools"][0]["function"]["name"] == "get_live_status"


def test_groq_has_no_embedding():
    with pytest.raises(LLMError):
        groq(FakeGroqCompletions(None), max_retries=0).embed(["a"])


# --------------------------------------------------------------------------- factory
def test_factory_mock_needs_no_keys(home):
    client = get_llm_client(make_settings(home))
    assert client.provider_name == "mock" and client.fallback is None and client.embed_model_name.startswith("mock-hash")


def test_factory_missing_key_or_model_is_config_error(home):
    with pytest.raises(ConfigError):
        get_llm_client(make_settings(home, LLM_PROVIDER="gemini", GEMINI_MODEL="m", EMBED_PROVIDER="mock"))
    with pytest.raises(ConfigError):
        get_llm_client(make_settings(home, LLM_PROVIDER="groq", GROQ_API_KEY="k", EMBED_PROVIDER="mock"))


def test_factory_skips_unconfigured_fallback(home):
    cfg = make_settings(home, LLM_PROVIDER="mock", LLM_FALLBACK_PROVIDER="groq")
    assert get_llm_client(cfg).fallback is None
    cfg = make_settings(home, LLM_PROVIDER="groq", GROQ_API_KEY="k", GROQ_MODEL="m", LLM_FALLBACK_PROVIDER="mock",
                        EMBED_PROVIDER="mock")
    client = get_llm_client(cfg)
    assert client.provider_name == "groq" and client.fallback.name == "mock"


def test_factory_embedding_misconfig_does_not_break_generation(home):
    """K1: GEMINI_API_KEY terisi tetapi GEMINI_EMBED_MODEL kosong (compose produksi sebelum 30 Nov). Dulu
    get_llm_client() melempar ConfigError sehingga survei, intent, ringkasan, dan asisten semuanya 500."""
    cfg = make_settings(home, LLM_PROVIDER="groq", GROQ_API_KEY="k", GROQ_MODEL="m", GEMINI_API_KEY="g")
    assert cfg.embed_provider == "gemini"
    client = get_llm_client(cfg)
    assert client.provider_name == "groq"
    assert isinstance(client.embedder, EmbedderTidakTersedia) and client.embed_model_name == "tidak-tersedia"
    with pytest.raises(LLMError, match="GEMINI_EMBED_MODEL belum diisi"):
        client.embed(["bakakak"])


def test_periksa_konfigurasi_llm_per_komponen_tanpa_jaringan(home):
    assert periksa_konfigurasi_llm(make_settings(home)) == {}, "mode mock: tidak ada yang perlu diperiksa"
    rusak = make_settings(home, LLM_PROVIDER="groq", GROQ_MODEL="m", LLM_FALLBACK_PROVIDER="gemini", GEMINI_API_KEY="g")
    assert periksa_konfigurasi_llm(rusak) == {
        "llm_utama": "GROQ_API_KEY belum diisi",
        "llm_cadangan": "GEMINI_MODEL belum diisi",
        "embedding": "GEMINI_EMBED_MODEL belum diisi",
    }
    lengkap = make_settings(home, LLM_PROVIDER="groq", GROQ_API_KEY="k", GROQ_MODEL="m", LLM_FALLBACK_PROVIDER="gemini",
                            GEMINI_API_KEY="g", GEMINI_MODEL="gm", GEMINI_EMBED_MODEL="ge")
    assert periksa_konfigurasi_llm(lengkap) == {}
    # Tanpa kunci Gemini, embedding jatuh ke tiruan: pencarian asisten jauh dari yang dievaluasi, jadi dilaporkan
    tanpa_gemini = make_settings(home, LLM_PROVIDER="groq", GROQ_API_KEY="k", GROQ_MODEL="m")
    assert list(periksa_konfigurasi_llm(tanpa_gemini)) == ["embedding"]


# --------------------------------------------------------------------------- saran jeda 429 (retry-after)
class RateLimited(Exception):
    def __init__(self, message, headers=None):
        super().__init__(message)
        self.status_code = 429
        self.response = SimpleNamespace(headers=headers or {})


@pytest.mark.parametrize("message, headers, expected", [
    ("Rate limit reached ... on tokens per minute (TPM). Please try again in 1.1025s.", None, 1.1025),
    ("Please try again in 262.5ms. Need more tokens?", None, 0.2625),
    ("Quota exceeded ... Please retry in 4h42m51.8s.", None, 4 * 3600 + 42 * 60 + 51.8),
    ("try again in 2m30s", None, 150.0),
    ("tanpa petunjuk", {"retry-after": "7"}, 7.0),
    ("tanpa petunjuk", {"retry-after-ms": "1500"}, 1.5),
    ("tanpa petunjuk", None, None),
])
def test_retry_after_hint_is_parsed(message, headers, expected):
    from sumping_ai.llm.client import retry_after_seconds

    value = retry_after_seconds(RateLimited(message, headers))
    assert value == pytest.approx(expected) if expected is not None else value is None


def test_per_minute_rate_limit_waits_for_the_server_hint():
    provider = FlakyProvider([RateLimited("TPM limit. Please try again in 8.5s.")], max_retries=2)
    assert provider.generate("halo").text == "berhasil"
    assert provider.attempts == 2 and provider.sleeps[0] >= 8.5  # bukan jeda backoff 0,5-1 detik


def test_daily_quota_is_not_waited_for_so_fallback_can_answer():
    primary = FlakyProvider([RateLimited("Quota exceeded for generate_content_free_tier_requests. Please retry in 4h42m51s.")] * 4,
                            max_retries=3)
    backup = MockLLM(responses=["jawaban cadangan"])
    resp = LLMClient(primary, backup).generate("halo")
    assert resp.provider == "mock" and primary.attempts == 1 and primary.sleeps == []


def test_retry_after_cap_is_configurable_for_live_api_latency_budget():
    hinted = RateLimited("TPM limit. Please try again in 8.5s.")
    patient = FlakyProvider([hinted], max_retries=2)
    assert patient.generate("halo").text == "berhasil" and patient.sleeps and patient.sleeps[0] >= 8.5
    impatient = FlakyProvider([RateLimited("TPM limit. Please try again in 8.5s.")], max_retries=2, retry_after_max=2.0)
    with pytest.raises(LLMError):
        impatient.generate("halo")  # backend hanya menunggu 10 detik: jangan menunggu 8,5 detik, biarkan fallback
    assert impatient.attempts == 1 and impatient.sleeps == []


def test_retry_after_cap_comes_from_settings(home):
    from sumping_ai.llm.client import build_provider

    cfg = make_settings(home, LLM_RETRY_AFTER_MAX_SECONDS="2.5", GROQ_API_KEY="k", GROQ_MODEL="m")
    assert cfg.llm_retry_after_max_seconds == 2.5 and build_provider("groq", cfg).retry_after_max == 2.5
