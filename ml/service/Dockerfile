# Layanan AI Sumping.ai. Build dari folder ml/ (karena ikut memasang ml/assistant milik Roy):
#   cd ml
#   docker build -f service/Dockerfile -t sumping-ai .
#   docker run --env-file service/.env -p 8001:8001 sumping-ai
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    SUMPING_AI_HOME=/app/assistant \
    PORT=8001

WORKDIR /app

# Package asisten Roy (sumping_ai) beserta data knowledge base-nya
COPY assistant/pyproject.toml assistant/requirements.txt assistant/README.md ./assistant/
COPY assistant/src ./assistant/src
COPY assistant/data ./assistant/data
COPY assistant/config ./assistant/config
RUN pip install -e ./assistant

# Layanan induk
COPY service/requirements.txt ./service/
RUN pip install -r ./service/requirements.txt
COPY service/app ./service/app
# Contoh few-shot (data/survei, data/intent) dibaca saat runtime oleh survei_llm.py dan intent_llm.py
COPY service/data ./service/data
# Model prediksi kepadatan (Git LFS), dibaca prediktif.py dari /app/models. Bila yang ter-checkout hanya
# pointer LFS, model gagal dimuat dan endpoint memakai cadangan riwayat.
# wait_time.joblib sengaja belum disalin: estimasinya belum masuk akal (tidak naik seiring jumlah grup di
# depan, meja kosong justru memperlama), jadi /ai/wait-time tetap memakai cadangan rumus sampai model diperbaiki.
COPY models/crowd_forecast.joblib ./models/

WORKDIR /app/service
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os,urllib.request;urllib.request.urlopen('http://localhost:'+os.environ.get('PORT','8001')+'/health',timeout=4)"
# Index knowledge base dibangun otomatis pada request asisten pertama
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
