"""Membangun knowledge base: chunk dari menu + info restoran, disimpan di ChromaDB persistent.

- Satu chunk per item menu, satu chunk per topik `##` di restaurant_info.md, ditambah satu chunk
  daftar per kategori menu (untuk pertanyaan "minuman apa saja?").
- `build()` idempoten: id chunk deterministik dan hash isi disimpan di metadata, sehingga
  menjalankan ulang tanpa perubahan data tidak menulis atau meng-embed apa pun.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Optional

from ..config import Settings
from .menu import INTERNAL_TAGS, MenuCatalog, MenuItem

MENU_SOURCE = "menu.csv"
INFO_SOURCE = "restaurant_info.md"


@dataclass(frozen=True)
class Chunk:
    id: str
    text: str
    metadata: dict = field(default_factory=dict)

    @property
    def ref(self) -> str:
        """Rujukan sumber yang ditampilkan ke LLM, mis. `menu.csv#M03`."""
        return f"{self.metadata['source']}#{self.metadata.get('item_id') or self.metadata.get('topic')}"

    @property
    def content_hash(self) -> str:
        return hashlib.sha256(self.text.encode("utf-8")).hexdigest()[:16]


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def menu_item_chunk(item: MenuItem) -> Chunk:
    lines = [f"Menu: {item.nama}", f"Kategori: {item.kategori}", f"Harga: {item.price_text}"]
    if item.varian:
        lines.append(f"Varian: {item.varian}")
    tags = [t for t in item.tags if t not in INTERNAL_TAGS]
    if tags:
        lines.append("Tag: " + ", ".join(tags))
    notes = [label for flag, label in ((item.andalan, "menu andalan"), (item.terlaris, "menu terlaris"),
                                       (item.sering_habis, "sering cepat habis")) if flag]
    if notes:
        lines.append("Keterangan: " + ", ".join(notes))
    if item.deskripsi:
        lines.append(f"Deskripsi: {item.deskripsi}")
    if item.unconfirmed:
        # Keterangan di deskripsi saja sering terlewat oleh LLM; penanda ini ditangani aturan 4 prompt sistem.
        lines.append("Status informasi: rincian menu ini (bahan, cara masak, rasa) BELUM_DIKONFIRMASI restoran; "
                     "pelanggan dapat menanyakannya ke staf.")
    return Chunk(id=f"menu:{item.id}", text="\n".join(lines),
                 metadata={"source": MENU_SOURCE, "item_id": item.id, "kategori": item.kategori, "type": "menu_item"})


def menu_list_chunk(kategori: str, items: list[MenuItem]) -> Chunk:
    rows = "; ".join(f"{i.nama} ({i.price_text})" for i in items)
    topic = f"daftar-menu-{slugify(kategori)}"
    return Chunk(id=f"menulist:{slugify(kategori)}",
                 text=f"Daftar menu kategori {kategori} ({len(items)} pilihan): {rows}.",
                 metadata={"source": MENU_SOURCE, "topic": topic, "kategori": kategori, "type": "menu_list"})


def info_chunks(path: Path) -> list[Chunk]:
    text = Path(path).read_text(encoding="utf-8")
    chunks: list[Chunk] = []
    for block in re.split(r"^##\s+", text, flags=re.MULTILINE)[1:]:
        title, _, body = block.partition("\n")
        body = " ".join(body.split())
        if not body:
            continue
        slug = slugify(title)
        chunks.append(Chunk(id=f"info:{slug}", text=f"Topik: {title.strip()}\n{body}",
                            metadata={"source": INFO_SOURCE, "topic": slug, "kategori": "info", "type": "info"}))
    return chunks


SIZE_PRICE_TOPIC = "harga-per-ukuran"
TAX_TOPIC = "pajak-dan-biaya-tambahan"


def size_price_line(catalog: MenuCatalog) -> str:
    """Harga per ukuran/varian dari katalog terkini, agar topik `Harga per ukuran` tidak menulis harga statis."""
    rows = [f"{item.nama}: {item.price_text}" for item in catalog.items if len(item.variants) > 1]
    return ("Harga terkini per ukuran atau varian: " + "; ".join(rows) + ".") if rows else ""


def tax_text(chunk: Chunk, pajak_persen: Optional[int]) -> str:
    """Tarif pajak dari backend (GET /public/info). Tanpa tarif, teks dokumen dipakai apa adanya (tanpa angka)."""
    if pajak_persen is None:
        return chunk.text
    title = chunk.text.split("\n", 1)[0]
    if pajak_persen == 0:
        return (f"{title}\nSaat ini restoran tidak menambahkan pajak: yang dibayar sama dengan harga di menu. "
                "Tidak ada biaya layanan (service charge).")
    return f"{chunk.text} Tarif pajak saat ini {pajak_persen}% dari total harga menu."


def build_chunks(settings: Settings, catalog: Optional[MenuCatalog] = None,
                 pajak_persen: Optional[int] = None) -> list[Chunk]:
    catalog = catalog or MenuCatalog.load(settings.menu_path, settings.menu_descriptions_path)
    chunks = [menu_item_chunk(item) for item in catalog.items]
    for kategori in catalog.categories:
        chunks.append(menu_list_chunk(kategori, [i for i in catalog.items if i.kategori == kategori]))
    for chunk in info_chunks(settings.restaurant_info_path):
        topic = chunk.metadata["topic"]
        if topic == SIZE_PRICE_TOPIC and (line := size_price_line(catalog)):
            chunk = replace(chunk, text=f"{chunk.text} {line}")
        elif topic == TAX_TOPIC:
            chunk = replace(chunk, text=tax_text(chunk, pajak_persen))
        chunks.append(chunk)
    ids = [c.id for c in chunks]
    if len(ids) != len(set(ids)):
        raise ValueError("id chunk tidak unik; periksa judul ganda di restaurant_info.md atau id menu")
    return chunks


class KnowledgeIndex:
    """Pembungkus tipis ChromaDB. Embedding selalu dipasok dari LLMClient (tidak ada unduhan model)."""

    def __init__(self, settings: Settings, llm):
        import chromadb
        from chromadb.config import Settings as ChromaSettings

        self.settings = settings
        self.llm = llm
        path = settings.storage_dir / "chroma"
        path.mkdir(parents=True, exist_ok=True)
        self._client = chromadb.PersistentClient(path=str(path), settings=ChromaSettings(anonymized_telemetry=False))
        # Satu koleksi per model embedding: ganti model tidak menabrak dimensi vektor lama.
        self.collection_name = "kb_" + (slugify(llm.embed_model_name) or "default")
        self._collection = self._client.get_or_create_collection(
            name=self.collection_name, metadata={"hnsw:space": "cosine"}, embedding_function=None)

    def count(self) -> int:
        return self._collection.count()

    def build(self, chunks: Optional[list[Chunk]] = None, *, force: bool = False) -> dict:
        chunks = chunks if chunks is not None else build_chunks(self.settings)
        existing = self._collection.get(include=["metadatas"])
        old_hash = {cid: (meta or {}).get("content_hash") for cid, meta in zip(existing["ids"], existing["metadatas"])}
        wanted = {c.id for c in chunks}

        stale = [cid for cid in old_hash if cid not in wanted]
        changed = [c for c in chunks if force or old_hash.get(c.id) != c.content_hash]
        added = sum(1 for c in changed if c.id not in old_hash)

        if stale:
            self._collection.delete(ids=stale)
        if changed:
            vectors = self.llm.embed([c.text for c in changed], task="document")
            self._collection.upsert(
                ids=[c.id for c in changed],
                documents=[c.text for c in changed],
                embeddings=vectors,
                metadatas=[{**c.metadata, "content_hash": c.content_hash} for c in changed],
            )
        return {"collection": self.collection_name, "total": len(chunks), "added": added,
                "updated": len(changed) - added, "unchanged": len(chunks) - len(changed), "deleted": len(stale)}

    def query(self, embedding: list[float], k: int) -> list[tuple[str, float]]:
        """(id chunk, skor kemiripan kosinus 0..1), terurut dari yang paling mirip."""
        total = self.count()
        if total == 0:
            return []
        result = self._collection.query(query_embeddings=[embedding], n_results=min(k, total), include=["distances"])
        return [(cid, 1.0 - float(dist)) for cid, dist in zip(result["ids"][0], result["distances"][0])]
