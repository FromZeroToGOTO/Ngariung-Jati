"""Bandingkan jalur intent asisten: router aturan saja vs dengan classifier Daffa (/ai/intent).

Classifier dipanggil sekali per pertanyaan evaluasi dan jawabannya disimpan (cache), sehingga perbandingan bisa diulang
tanpa memakai kuota LLM lagi. Pertanyaan yang ditolak guardrail input atau berupa sapaan murni tidak dikirim ke
classifier, sama seperti di layanan.

Dua set pertanyaan:
- `asisten` (bawaan): data/eval/assistant_eval.jsonl, 80 butir. Router aturan disetel sambil melihat set ini.
- `daffa`: ml/service/data/intent/intent_uji.csv, 113 kalimat uji intent Daffa (label 10 intent, dipetakan ke jalur
  asisten; `ambigu` = klarifikasi). Router aturan tidak pernah disetel pada set ini.

Contoh (layanan AI dengan LLM sungguhan menyala di http://localhost:8001):
    python scripts/eval_intent_routing.py --sleep 16
    python scripts/eval_intent_routing.py --set daffa --offline     # router aturan saja, tanpa kuota LLM

Hasil: reports/intent_routing_<set>.md dan reports/intent_routing_labels_<set>.jsonl (cache jawaban classifier).
"""

import argparse
import csv
import json
import re
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import httpx

import _bootstrap  # noqa: F401

from sumping_ai.assistant import guardrails as gr
from sumping_ai.assistant.intent import REMOTE_INTENTS, IntentRouter, RemoteIntent, RuleIntentRouter
from sumping_ai.assistant.service import QUICK_REFUSE_CONFIDENCE
from sumping_ai.config import get_settings
from sumping_ai.evaluation import load_eval, percentile
from sumping_ai.kb.menu import MenuCatalog


class CachedRemote:
    """Pengganti RemoteIntentClient yang membaca jawaban classifier dari cache."""

    def __init__(self, answer: dict | None):
        self.answer = answer

    def classify(self, text: str):
        body = self.answer
        if not body or "intents" not in body:
            return None
        items = [(i["intent"], float(i["confidence"])) for i in body["intents"]]
        if not 1 <= len(items) <= 2 or any(i not in REMOTE_INTENTS for i, _ in items):
            return None
        return RemoteIntent(items, bool(body.get("ambigu", False)))


def effect(result) -> str:
    """Apa yang dilakukan service dengan hasil intent (pertanyaan pertama, tanpa riwayat)."""
    if result.greeting:
        return "sapaan"
    if result.ambiguous:
        return "klarifikasi"
    if result.intent == "di_luar_topik" and not result.topical and result.confidence >= QUICK_REFUSE_CONFIDENCE:
        return "tolak_cepat"
    extra = " +cek_menu" if result.wants_availability else ""
    return result.intent + extra


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--set", choices=["asisten", "tambahan", "daffa"], default="asisten")
    parser.add_argument("--intent-url", default="http://localhost:8001/ai/intent")
    parser.add_argument("--key", help="bawaan: AI_SERVICE_API_KEY dari .env")
    parser.add_argument("--sleep", type=float, default=0.0, help="jeda detik antarpanggilan (batas token per menit)")
    parser.add_argument("--offline", action="store_true", help="jangan memanggil classifier; pakai cache saja")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--server-log", help="log layanan AI (baris `intent provider=... latency_ms=.. tokens=a+b`, urut "
                                             "panggilan): latensi dan token sisi server ditempel ke cache sesuai urutan")
    args = parser.parse_args()

    settings = get_settings()
    eval_files = {"asisten": "assistant_eval.jsonl", "tambahan": "assistant_eval_tambahan.jsonl"}
    items = (load_eval(settings.data_dir / "eval" / eval_files[args.set]) if args.set in eval_files
             else load_daffa_test(DAFFA_TEST))[:args.limit]
    cache_path = settings.reports_dir / f"intent_routing_labels_{args.set}.jsonl"
    cache = {}
    if cache_path.exists():
        for line in cache_path.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            cache[(row["id"], row["question"])] = row

    if args.server_log:
        attach_server_log(cache_path, Path(args.server_log))
        cache = {(r["id"], r["question"]): r for r in map(json.loads, cache_path.read_text(encoding="utf-8").splitlines())}

    rules = RuleIntentRouter(MenuCatalog.load(settings.menu_path, settings.menu_descriptions_path))
    key = args.key or settings.ai_api_key
    client = httpx.Client(timeout=30)
    rows = []
    for n, item in enumerate(items, 1):
        q = item["question"]
        verdict = gr.check_input(q, settings.max_input_chars)
        local = rules.classify(q)
        row = {"id": item["id"], "category": item["category"], "question": q,
               "expected": item.get("expected_intent"), "rules": effect(local)}
        if not verdict.ok:
            row.update(skip=f"guardrail:{verdict.reason}", final=row["rules"])
        elif local.greeting:
            row.update(skip="sapaan_lokal", final=row["rules"])
        else:
            cached = cache.get((item["id"], q))
            retry = cached is not None and "intents" not in cached["answer"]  # gagal (kuota/jaringan): coba lagi
            if (cached is None or retry) and not args.offline:
                started = time.perf_counter()
                try:
                    resp = client.post(args.intent_url, json={"text": q}, headers={"X-API-Key": key})
                    answer = resp.json() if resp.status_code == 200 else {"status": resp.status_code}
                except httpx.HTTPError as exc:
                    answer = {"status": type(exc).__name__}
                if answer.get("model_versi") == "dummy":
                    # Layanan AI tanpa klien LLM (paket asisten tidak terbaca, atau LLM_PROVIDER=mock) diam-diam memakai
                    # kata kunci. Jawaban itu bukan classifier Daffa dan tidak boleh masuk cache (terjadi 10 Des).
                    raise SystemExit(f"{item['id']}: classifier menjawab model_versi=dummy. Nyalakan layanan AI dengan "
                                     "LLM sungguhan (paket sumping_ai terpasang, LLM_PROVIDER bukan mock) lalu ulangi.")
                cached = {"id": item["id"], "question": q, "answer": answer,
                          "latency_ms": round((time.perf_counter() - started) * 1000)}
                cache[(item["id"], q)] = cached
                cache_path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in cache.values()),
                                      encoding="utf-8")
                if args.sleep:
                    time.sleep(args.sleep)
            answer = cached["answer"] if cached else None
            combined = IntentRouter(rules, CachedRemote(answer), settings.intent_min_confidence).classify(q)
            row.update(answer=answer, latency_ms=cached["latency_ms"] if cached else None,
                       server_ms=(cached or {}).get("server_ms"), tokens=(cached or {}).get("tokens"),
                       label=combined.label, final=effect(combined), source=combined.source)
        rows.append(row)
        print(f"[{n:>2}/{len(items)}] {row['id']} {row['rules']:<26} -> {row['final']:<26} {row.get('skip') or row.get('label')}")

    md = render(rows, args.intent_url, args.set, called=not args.offline or bool(cache))
    out = settings.reports_dir / f"intent_routing_{args.set}.md"
    out.write_text(md, encoding="utf-8")
    print(f"\nLaporan: {out}")
    return 0


DAFFA_TEST = Path(__file__).resolve().parents[2] / "service" / "data" / "intent" / "intent_uji.csv"
SET_NOTES = {
    "asisten": "`data/eval/assistant_eval.jsonl` (ditulis tim; router aturan disetel sambil melihat set ini, jadi angka "
               "aturan di sini optimis)",
    "tambahan": "`data/eval/assistant_eval_tambahan.jsonl` (16 butir: 12 topik KB baru 2 Des dan keluhan, 4 alur "
                "aplikasi yang berubah 7–10 Des)",
    "daffa": "`ml/service/data/intent/intent_uji.csv` (113 kalimat uji intent Daffa; router aturan tidak pernah disetel "
             "pada set ini). Label pertama dipetakan ke jalur asisten (`REMOTE_INTENTS`); `ambigu=true` diharapkan "
             "menjadi klarifikasi, `sapaan` menjadi sapaan",
}


def load_daffa_test(path: Path) -> list[dict]:
    items = []
    with path.open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            ambiguous = row["ambigu"].strip().lower() == "true"
            expected = "klarifikasi" if ambiguous else REMOTE_INTENTS[row["intent_1"]]
            items.append({"id": row["id"], "category": row["ragam"], "question": row["teks"],
                          "expected_intent": expected, "label_daffa": row["intent_1"]})
    return items


_LOG_RE = re.compile(r"intent provider=\S+ model=\S+ cached=\S+ latency_ms=(\d+) tokens=(\d+)\+(\d+)")


def attach_server_log(cache_path: Path, log_path: Path) -> None:
    """Tempel latensi/token sisi server ke baris cache yang berhasil, berurutan. Latensi klien bisa memuat overhead
    jaringan lokal (mis. localhost -> IPv6 dulu di Windows), jadi angka server yang dilaporkan."""
    entries = [m.groups() for m in _LOG_RE.finditer(log_path.read_text(encoding="utf-8", errors="replace"))]
    rows = [json.loads(line) for line in cache_path.read_text(encoding="utf-8").splitlines()]
    ok = [r for r in rows if "intents" in r["answer"]]
    if len(entries) != len(ok):
        raise SystemExit(f"log server memuat {len(entries)} panggilan, cache {len(ok)} jawaban berhasil: tidak cocok")
    for row, (ms, tin, tout) in zip(ok, entries):
        row["server_ms"], row["tokens"] = int(ms), int(tin) + int(tout)
    cache_path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")


def _route(effect_name: str) -> str:
    return effect_name.split(" ")[0]


def _route_ok(row: dict, which: str) -> bool | None:
    expected = row["expected"]
    if expected is None:
        return None
    got = _route(row[which])
    if expected == "di_luar_topik":
        return got in ("di_luar_topik", "tolak_cepat")
    return got == expected


def _pct(flags) -> str:
    flags = [f for f in flags if f is not None]
    return f"{sum(flags)}/{len(flags)} ({sum(flags) / len(flags):.0%})" if flags else "-"


def render(rows: list[dict], url: str, which: str, called: bool) -> str:
    sent = [r for r in rows if "answer" in r and r["answer"] is not None]
    failed = [r for r in sent if "intents" not in r["answer"]]
    used = [r for r in sent if r.get("source") == "remote"]
    changed = [r for r in rows if r["final"] != r["rules"]]
    ok_rows = [r for r in sent if "intents" in r["answer"]]
    server = [r["server_ms"] for r in ok_rows if r.get("server_ms") is not None]
    latencies = server or [r["latency_ms"] for r in ok_rows if r.get("latency_ms") is not None]
    tokens = [r["tokens"] for r in ok_rows if r.get("tokens") is not None]
    labels = Counter(r["answer"]["intents"][0]["intent"] for r in sent if "intents" in r["answer"])
    lines = [
        "# Jalur intent asisten: router aturan vs classifier Daffa",
        "",
        f"Dibuat {datetime.now(timezone.utc).astimezone().isoformat(timespec='seconds')} dengan "
        f"`scripts/eval_intent_routing.py --set {which}`" + (f" (classifier: `{url}`)" if called else
                                                               " **tanpa classifier** (router aturan saja)")
        + f". Pertanyaan: {SET_NOTES[which]}; {len(rows)} butir, bukan pertanyaan pelanggan sungguhan.",
        "",
        "Yang diukur hanya **jalur** yang dipilih (intent, klarifikasi, tolak cepat, cek menu), bukan isi jawaban. "
        "`expected_intent` set uji memakai 5 jalur asisten, jadi label Daffa dibandingkan setelah dipetakan "
        "(`REMOTE_INTENTS`).",
        "",
        "| Ukuran | Nilai |",
        "| --- | --- |",
        f"| Dikirim ke classifier | {len(sent)} (sisanya ditolak guardrail input atau sapaan murni) |",
        f"| Classifier gagal (error/timeout/format) | {len(failed)} |",
        f"| Hasil classifier dipakai | {len(used)} (sisanya kalah dari aturan atau gagal) |",
        f"| Latensi classifier p50 / p95 / maks ({'server' if server else 'klien'}) | {percentile(latencies, 50) or '-'} / "
        f"{percentile(latencies, 95) or '-'} / {max(latencies) if latencies else '-'} ms |",
        f"| Token per panggilan (rata-rata) / total | "
        f"{round(sum(tokens) / len(tokens)) if tokens else '-'} / {sum(tokens) if tokens else '-'} |",
        f"| Jalur benar: aturan saja | {_pct(_route_ok(r, 'rules') for r in rows)} |",
        f"| Jalur benar: dengan classifier | {_pct(_route_ok(r, 'final') for r in rows)} |",
        f"| Jalur berubah karena classifier | {len(changed)} |",
        "",
        "Label pertama classifier: " + ", ".join(f"`{k}` {v}" for k, v in labels.most_common()) + ".",
        "",
        "## Butir yang jalurnya berubah",
        "",
    ]
    if changed:
        lines += ["| Id | Kategori | Pertanyaan | Diharapkan | Aturan | Dengan classifier | Label Daffa |",
                  "| --- | --- | --- | --- | --- | --- | --- |"]
        for r in changed:
            answer = r.get("answer") or {}
            daffa = ", ".join(f"{i['intent']} {i['confidence']}" for i in answer.get("intents", []))
            if answer.get("ambigu"):
                daffa += " (ambigu)"
            ok_rules, ok_final = _route_ok(r, "rules"), _route_ok(r, "final")
            mark = {(True, False): " **(memburuk)**", (False, True): " (membaik)"}.get((ok_rules, ok_final), "")
            question = r["question"].replace("|", "/")
            lines.append(f"| {r['id']} | {r['category']} | {question} | {r['expected'] or '-'} | {r['rules']} | "
                         f"{r['final']}{mark} | {daffa or '-'} |")
    else:
        lines.append("Tidak ada.")
    wrong = [r for r in rows if _route_ok(r, "final") is False and r not in changed]
    lines += ["", "## Jalur salah yang sama pada kedua cara", ""]
    lines += [f"- {r['id']} ({r['category']}): diharapkan `{r['expected']}`, didapat `{r['final']}`" for r in wrong] or ["Tidak ada."]
    if failed:
        lines += ["", "## Panggilan classifier yang gagal", ""]
        lines += [f"- {r['id']}: `{r['answer']}`" for r in failed]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    sys.exit(main())
