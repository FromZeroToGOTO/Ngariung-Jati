"""Bangun (atau perbarui) index knowledge base di ChromaDB. Idempoten.

Contoh:
    python scripts/build_kb.py                 # bangun / perbarui
    python scripts/build_kb.py --force         # embed ulang semua chunk
    python scripts/build_kb.py --probe "ada mushola?"   # lihat skor mentah untuk kalibrasi ambang
"""

import argparse
import json

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.kb import KnowledgeIndex, Retriever, build_chunks
from sumping_ai.llm import get_llm_client


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="embed ulang semua chunk")
    parser.add_argument("--probe", metavar="PERTANYAAN", help="tampilkan skor vektor mentah dan hasil retrieval")
    args = parser.parse_args()

    settings = get_settings()
    llm = get_llm_client(settings)
    index = KnowledgeIndex(settings, llm)
    chunks = build_chunks(settings)
    stats = index.build(chunks, force=args.force)
    print(json.dumps({"embed_provider": settings.embed_provider, "embed_model": llm.embed_model_name, **stats},
                     ensure_ascii=False, indent=2))

    if args.probe:
        retriever = Retriever(settings, llm, index=index, auto_build=False)
        print(f"\nAmbang skor aktif: {settings.effective_min_score}")
        print("Skor vektor mentah:")
        for chunk_id, score in retriever.probe(args.probe):
            print(f"  {score:.3f}  {chunk_id}")
        print("Hasil retrieval (setelah ambang + leksikal):")
        for hit in retriever.search(args.probe):
            print(f"  {hit.score:.3f}  {hit.ref}  via={hit.via}")


if __name__ == "__main__":
    main()
