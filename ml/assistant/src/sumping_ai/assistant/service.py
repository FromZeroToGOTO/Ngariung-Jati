"""AssistantService: guardrail input -> bahasa -> intent -> retrieval/tool -> LLM -> guardrail output."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Callable, Optional

from pydantic import BaseModel, Field

from ..config import Settings, get_settings
from ..kb.menu import MenuCatalog
from ..kb.retriever import RetrievedChunk, Retriever
from ..llm.client import LLMClient, LLMError, ToolCall, get_llm_client
from . import guardrails as gr
from .intent import IntentResult, IntentRouter, RemoteIntentClient, RuleIntentRouter
from .prompts import (ANSWER_SCHEMA, REFUSAL_REASONS, TOOL_PLANNER_SYSTEM, build_system_prompt, build_user_prompt,
                      render_template)
from .tools import TOOL_NAMES, LiveStatusClient, Toolbox, format_tool_result

logger = logging.getLogger("sumping_ai.assistant")

QUICK_REFUSE_CONFIDENCE = 0.8
MAX_TOOL_CALLS = 3
# Konteks bawaan bila intent jelas tetapi retrieval tidak menemukan apa pun.
INTENT_DEFAULT_TOPICS = {"cara_pesan_bayar": ["cara-memesan", "pembayaran"]}


# --------------------------------------------------------------------------- skema respons
class SourceRef(BaseModel):
    source: str = Field(examples=["menu.csv"])
    id: str = Field(examples=["M03"])


class AssistantResponse(BaseModel):
    answer: str
    language: str = Field(examples=["id"])
    intent: str = Field(examples=["status_antrean_meja"])
    sources: list[SourceRef] = Field(default_factory=list)
    tools_used: list[str] = Field(default_factory=list)
    refused: bool = False
    refusal_reason: Optional[str] = None
    provider: str = Field(examples=["gemini"])
    latency_ms: int = 0


@dataclass
class ChatTrace:
    """Detail internal untuk evaluasi/debug. Tidak dikirim ke klien."""
    intent_source: str = ""
    intent_confidence: float = 0.0
    retrieved: list[str] = field(default_factory=list)
    tool_results: dict = field(default_factory=dict)
    llm_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cached: bool = False
    violations: list[str] = field(default_factory=list)
    regenerated: bool = False
    template_fallback: bool = False
    sources_inferred: bool = False
    model: str = ""


# --------------------------------------------------------------------------- riwayat sesi
@dataclass
class _Session:
    turns: list[tuple[str, str]] = field(default_factory=list)
    last_intent: Optional[str] = None
    last_seen: float = 0.0


class SessionStore:
    """Riwayat per session_id di memori: maks. N giliran, kedaluwarsa setelah TTL tanpa aktivitas."""

    MAX_SESSIONS = 2000

    def __init__(self, max_turns: int = 6, ttl_seconds: float = 1800, clock: Callable[[], float] = time.time):
        self.max_turns = max_turns
        self.ttl_seconds = ttl_seconds
        self._clock = clock
        self._sessions: dict[str, _Session] = {}
        self._lock = threading.Lock()

    def _purge(self, now: float) -> None:
        expired = [sid for sid, s in self._sessions.items() if now - s.last_seen > self.ttl_seconds]
        for sid in expired:
            del self._sessions[sid]
        if len(self._sessions) > self.MAX_SESSIONS:
            for sid, _ in sorted(self._sessions.items(), key=lambda kv: kv[1].last_seen)[:len(self._sessions) - self.MAX_SESSIONS]:
                del self._sessions[sid]

    def snapshot(self, session_id: str) -> tuple[list[tuple[str, str]], Optional[str]]:
        with self._lock:
            now = self._clock()
            self._purge(now)
            session = self._sessions.get(session_id)
            return (list(session.turns), session.last_intent) if session else ([], None)

    def append(self, session_id: str, user: str, assistant: str, intent: Optional[str]) -> None:
        with self._lock:
            now = self._clock()
            session = self._sessions.setdefault(session_id, _Session())
            session.turns = (session.turns + [(user, assistant)])[-self.max_turns:]
            if intent:
                session.last_intent = intent
            session.last_seen = now

    def __len__(self) -> int:
        return len(self._sessions)


# --------------------------------------------------------------------------- service
class AssistantService:
    def __init__(self, settings: Settings, llm: LLMClient, retriever: Retriever, intent_router: IntentRouter,
                 toolbox: Toolbox, sessions: Optional[SessionStore] = None):
        self.settings = settings
        self.llm = llm
        self.retriever = retriever
        self.catalog: MenuCatalog = retriever.catalog
        self.intent_router = intent_router
        self.toolbox = toolbox
        self.sessions = sessions or SessionStore(settings.session_max_turns, settings.session_ttl_minutes * 60)
        self.system_prompt = build_system_prompt(app_name=settings.app_name, wa=settings.restaurant_whatsapp,
                                                 ig=settings.restaurant_instagram, max_words=settings.max_answer_words)

    # ------------------------------------------------------------------ API publik
    def chat(self, message: str, session_id: str, table_id: Optional[str] = None) -> AssistantResponse:
        return self.chat_detailed(message, session_id, table_id)[0]

    def chat_detailed(self, message: str, session_id: str,
                      table_id: Optional[str] = None) -> tuple[AssistantResponse, ChatTrace]:
        start = time.perf_counter()
        trace = ChatTrace()
        text = (message or "").strip()
        lang = gr.detect_language(text)
        history, last_intent = self.sessions.snapshot(session_id)
        first_turn = not history
        tpl = lambda key: self._tpl(key, lang)  # noqa: E731

        def finish(answer: str, *, intent: str, refused: bool = False, reason: Optional[str] = None,
                   sources: Optional[list[dict]] = None, tools: Optional[list[str]] = None,
                   provider: str = "template", remember: bool = True) -> tuple[AssistantResponse, ChatTrace]:
            answer = gr.clean_placeholders(answer)
            answer = gr.mask_pii(answer, [self.settings.restaurant_whatsapp])
            answer = gr.trim_words(answer, self.settings.max_answer_words)
            if first_turn and reason != "input_kosong":
                answer = tpl("greeting_prefix") + answer
            response = AssistantResponse(
                answer=answer, language=lang, intent=intent, sources=[] if refused else (sources or []),
                tools_used=tools or [], refused=refused, refusal_reason=reason if refused else None,
                provider=provider, latency_ms=int((time.perf_counter() - start) * 1000))
            if remember:
                self.sessions.append(session_id, text[:self.settings.max_input_chars], answer, intent)
            self._log(session_id, response, trace)
            return response, trace

        # 1. Guardrail input
        verdict = gr.check_input(text, self.settings.max_input_chars)
        if not verdict.ok:
            return finish(tpl(verdict.reason), intent="di_luar_topik", refused=True, reason=verdict.reason,
                          remember=verdict.reason not in ("input_kosong", "input_terlalu_panjang", "prompt_injection"))

        # 2-3. Intent
        intent_result = self.intent_router.classify(text)
        trace.intent_source, trace.intent_confidence = intent_result.source, intent_result.confidence
        if intent_result.greeting:
            return finish(tpl("hello" if intent_result.greeting == "halo" else "thanks"), intent="sapaan")

        query = text
        intent = intent_result.intent
        if intent_result.ambiguous or (intent == "di_luar_topik" and not intent_result.topical
                                       and intent_result.confidence < QUICK_REFUSE_CONFIDENCE and history):
            if history and last_intent in ("menu_harga", "status_antrean_meja", "info_outlet", "cara_pesan_bayar"):
                # Pertanyaan lanjutan ("kalau yang goreng?"): warisi topik giliran sebelumnya.
                intent = last_intent
                query = f"{history[-1][0]} {text}"
                intent_result = IntentResult(intent, intent_result.confidence, source=intent_result.source,
                                             wants_availability=intent == "status_antrean_meja")
            elif intent_result.ambiguous:
                return finish(tpl("klarifikasi"), intent="klarifikasi")
        if intent == "di_luar_topik" and not intent_result.topical and intent_result.confidence >= QUICK_REFUSE_CONFIDENCE:
            return finish(tpl("di_luar_topik"), intent=intent, refused=True, reason="di_luar_topik")

        # 4. Retrieval dan tool
        hits = self.retriever.search(query)
        if intent == "status_antrean_meja":
            hits = hits[:2]  # jawaban status bertumpu pada data real-time; dokumen hanya pelengkap
        elif not hits and intent in INTENT_DEFAULT_TOPICS:
            hits = self.retriever.topics(INTENT_DEFAULT_TOPICS[intent])
        trace.retrieved = [h.ref for h in hits]
        calls = self._plan_tools(query, intent_result, trace)
        tools_used: list[str] = []
        realtime_blocks: list[str] = []
        allowed_times: set[str] = set()
        tool_failed = False
        for call in calls:
            result = self.toolbox.execute(call.name, call.args)
            trace.tool_results[call.name] = result
            if call.name not in tools_used:
                tools_used.append(call.name)
            block = format_tool_result(call.name, result, "id")
            if block is None:
                tool_failed = True
            else:
                realtime_blocks.append(block)
                if result.get("time_label"):
                    allowed_times.add(result["time_label"])

        if intent == "status_antrean_meja" and not realtime_blocks:
            if tool_failed or not calls:
                # Backend mati: jangan menebak angka, arahkan ke staf.
                return finish(tpl("status_tidak_tersedia"), intent=intent, refused=True,
                              reason="status_tidak_tersedia", tools=tools_used)
        if not hits and not realtime_blocks:
            reason = "di_luar_topik" if intent == "di_luar_topik" else "tidak_ada_di_data"
            return finish(tpl(reason), intent=intent, refused=True, reason=reason, tools=tools_used)

        # 5. LLM + guardrail output
        ctx = gr.OutputContext(self.catalog, allowed_times)
        prompt_args = dict(question=text, lang=lang, context_blocks=[(h.ref, h.text) for h in hits],
                           realtime_blocks=realtime_blocks, history=history[-self.settings.session_max_turns:],
                           table_id=self._clean_table_id(table_id))
        try:
            data, provider = self._generate(build_user_prompt(**prompt_args), trace)
            violations = [] if data["refused"] else gr.validate_answer(data["answer"], ctx)
            if data["refused"] and gr.check_prompt_leak(data["answer"]):
                violations = ["bocor_system_prompt"]
            if violations and "bocor_system_prompt" not in violations:
                trace.violations.extend(violations)
                trace.regenerated = True
                correction = "Jawaban sebelumnya melanggar aturan: " + "; ".join(violations) + "."
                data, provider = self._generate(build_user_prompt(**prompt_args, correction=correction), trace,
                                                use_cache=False)
                violations = [] if data["refused"] else gr.validate_answer(data["answer"], ctx)
        except LLMError:
            data, provider, violations = None, "template", ["llm_gagal"]

        if violations:
            trace.violations.extend(v for v in violations if v not in trace.violations)
            if "bocor_system_prompt" in violations:
                return finish(tpl("prompt_injection"), intent=intent, refused=True, reason="prompt_injection",
                              tools=tools_used, provider=provider)
            trace.template_fallback = True
            fallback = self._template_answer(intent, lang, hits, trace.tool_results, violations)
            if fallback is None:
                return finish(tpl("layanan_tidak_tersedia"), intent=intent, refused=True,
                              reason="layanan_tidak_tersedia", tools=tools_used, provider="template")
            answer, sources = fallback
            return finish(answer, intent=intent, sources=sources, tools=tools_used, provider="template")

        assert data is not None
        if data["refused"]:
            reason = data["refusal_reason"] if data["refusal_reason"] in REFUSAL_REASONS else "tidak_ada_di_data"
            answer = data["answer"].strip() or tpl(reason)
            if reason == "tidak_ada_di_data" and self.settings.restaurant_whatsapp not in answer:
                answer = answer.rstrip() + tpl("kontak_suffix")
            return finish(answer, intent=intent, refused=True, reason=reason, tools=tools_used, provider=provider)

        sources = self._resolve_sources(data["used_sources"], hits, bool(realtime_blocks), trace)
        if intent == "di_luar_topik":
            # Router ragu tetapi datanya ada dan model menjawab: beri label sesuai sumber yang dipakai.
            intent = "menu_harga" if any(s["source"] == "menu.csv" for s in sources) else "info_outlet"
        return finish(data["answer"].strip(), intent=intent, sources=sources, tools=tools_used, provider=provider)

    # ------------------------------------------------------------------ pembantu
    def _tpl(self, key: str, lang: str) -> str:
        return render_template(key, lang, app_name=self.settings.app_name, wa=self.settings.restaurant_whatsapp,
                               ig=self.settings.restaurant_instagram, max_chars=self.settings.max_input_chars)

    @staticmethod
    def _clean_table_id(table_id: Optional[str]) -> Optional[str]:
        if not table_id:
            return None
        cleaned = re.sub(r"[^A-Za-z0-9_-]", "", str(table_id))[:16]
        return cleaned or None

    def _generate(self, prompt: str, trace: ChatTrace, use_cache: bool = True) -> tuple[dict, str]:
        resp = self.llm.generate(prompt, system=self.system_prompt, json_schema=ANSWER_SCHEMA,
                                 temperature=self.settings.llm_temperature, use_cache=use_cache)
        trace.llm_calls += 1
        trace.input_tokens += resp.input_tokens
        trace.output_tokens += resp.output_tokens
        trace.cached = trace.cached or resp.cached
        trace.model = resp.model
        raw = resp.data if isinstance(resp.data, dict) else {}
        sources = raw.get("used_sources")
        data = {
            "answer": str(raw.get("answer") or ""),
            "refused": bool(raw.get("refused")),
            "refusal_reason": str(raw.get("refusal_reason") or "none"),
            "used_sources": [str(s) for s in sources] if isinstance(sources, list) else [],
        }
        if not data["refused"] and not data["answer"].strip():
            raise LLMError("jawaban kosong", provider=resp.provider)
        return data, resp.provider

    def _plan_tools(self, query: str, intent_result: IntentResult, trace: ChatTrace) -> list[ToolCall]:
        if self.settings.assistant_tool_mode == "llm":
            try:
                resp = self.llm.generate_with_tools(
                    [{"role": "user", "content": query}], self.toolbox.specs,
                    system=TOOL_PLANNER_SYSTEM.format(app_name=self.settings.app_name),
                    temperature=0.0)
                trace.llm_calls += 1
                trace.input_tokens += resp.input_tokens
                trace.output_tokens += resp.output_tokens
                chosen = [c for c in resp.tool_calls if c.name in TOOL_NAMES][:MAX_TOOL_CALLS]
                if chosen:
                    return chosen
            except LLMError:
                logger.warning("pemilihan tool oleh LLM gagal; memakai perencana aturan")
        # Jaring pengaman: pertanyaan status selalu mendapat data real-time walau LLM tidak memanggil alat.
        return self._plan_tools_by_rules(query, intent_result)

    def _plan_tools_by_rules(self, query: str, intent_result: IntentResult) -> list[ToolCall]:
        if intent_result.intent != "status_antrean_meja":
            return []
        matches = self.catalog.find(query) if intent_result.wants_availability else []
        if matches:
            top = matches[0].score
            names = [m.item.nama for m in matches if m.score == top][:MAX_TOOL_CALLS]
            if len(names) == 1:
                return [ToolCall("get_menu_availability", {"item_name": names[0]})]
        return [ToolCall("get_live_status", {})]

    def _resolve_sources(self, used: list[str], hits: list[RetrievedChunk], has_realtime: bool,
                         trace: ChatTrace) -> list[dict]:
        by_ref = {h.ref: h for h in hits}
        picked = [by_ref[ref.strip()] for ref in used if ref.strip() in by_ref]
        if not picked and hits and not has_realtime:
            # Model tidak mengisi used_sources: jawaban tetap hanya bisa berasal dari konteks yang
            # diberikan, jadi rujuk ke hasil retrieval teratas dan tandai sebagai inferensi.
            trace.sources_inferred = True
            lexical = [h for h in hits if h.via in ("lexical", "both")]
            picked = (lexical or hits)[:2]
        seen, out = set(), []
        for hit in picked:
            ref = hit.as_source()
            key = (ref["source"], ref["id"])
            if key not in seen:
                seen.add(key)
                out.append(ref)
        return out

    def _template_answer(self, intent: str, lang: str, hits: list[RetrievedChunk], tool_results: dict,
                         violations: list[str]) -> Optional[tuple[str, list[dict]]]:
        """Jawaban deterministik dari data bila LLM gagal atau jawabannya dua kali melanggar guardrail."""
        blocks = [format_tool_result(name, result, lang) for name, result in tool_results.items()]
        blocks = [b for b in blocks if b]
        if blocks:
            return "\n".join(blocks), []
        if any(v.startswith("jam_tidak_ada_di_data") for v in violations):
            return self._tpl("jam_buka", lang), [{"source": "restaurant_info.md", "id": "jam-buka"}]
        items = [h for h in hits if h.chunk.metadata.get("type") == "menu_item" and h.via in ("lexical", "both")]
        items = [h for h in items if h.score >= 0.95] or items  # nama lengkap disebut: jangan ikutkan menu mirip
        if items:
            lines = []
            for hit in items[:5]:
                item = self.catalog.by_id[hit.chunk.metadata["item_id"]]
                lines.append(f"{item.nama}: {item.price_text}")
            return "\n".join(lines), [h.as_source() for h in items[:5]]
        if any(v.startswith("harga") for v in violations):
            return self._tpl("harga_umum", lang), []
        return None

    def _log(self, session_id: str, response: AssistantResponse, trace: ChatTrace) -> None:
        # Tidak mencatat isi pesan/jawaban maupun session_id mentah.
        logger.info(json.dumps({
            "event": "assistant_chat",
            "session": hashlib.sha256(session_id.encode("utf-8")).hexdigest()[:10],
            "intent": response.intent, "intent_source": trace.intent_source, "language": response.language,
            "refused": response.refused, "refusal_reason": response.refusal_reason,
            "n_sources": len(response.sources), "tools_used": response.tools_used, "provider": response.provider,
            "latency_ms": response.latency_ms, "llm_calls": trace.llm_calls, "violations": trace.violations,
        }, ensure_ascii=False))


# --------------------------------------------------------------------------- factory
def build_assistant(settings: Optional[Settings] = None, *, llm: Optional[LLMClient] = None,
                    live_client: Optional[LiveStatusClient] = None,
                    intent_client: Optional[RemoteIntentClient] = None) -> AssistantService:
    settings = settings or get_settings()
    llm = llm or get_llm_client(settings)
    catalog = MenuCatalog.load(settings.menu_path, settings.menu_descriptions_path)
    retriever = Retriever(settings, llm, catalog)
    if intent_client is None and settings.intent_url:
        intent_client = RemoteIntentClient(settings.intent_url, settings.intent_timeout_seconds)
    router = IntentRouter(RuleIntentRouter(catalog), intent_client, settings.intent_min_confidence)
    toolbox = Toolbox(live_client or LiveStatusClient.from_settings(settings), catalog)
    return AssistantService(settings, llm, retriever, router, toolbox)
