"""Baseline TF-IDF (kata + karakter) + regresi logistik untuk intent. Butuh scikit-learn.

    python eval_tfidf.py

C dipilih dengan CV 5-lipat pada data latih; data uji dipakai sekali di akhir.
"""
import csv, json, sys, numpy as np
from collections import Counter
from scipy.sparse import hstack
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.metrics import f1_score, accuracy_score, classification_report

def muat(f):
    return list(csv.DictReader(open(f, encoding='utf-8')))
from pathlib import Path
DATA = Path(__file__).resolve().parents[2] / 'service' / 'data' / 'intent'
tr, te = muat(DATA / 'intent_latih.csv'), muat(DATA / 'intent_uji.csv')
INT = sorted({r['intent_1'] for r in tr if r['intent_1']})
idx = {k:i for i,k in enumerate(INT)}

def fitur(a, b=None):
    w = TfidfVectorizer(ngram_range=(1,2), lowercase=True, sublinear_tf=True, min_df=1)
    c = TfidfVectorizer(analyzer='char_wb', ngram_range=(2,5), lowercase=True, sublinear_tf=True, min_df=1)
    Xa = hstack([w.fit_transform(a), c.fit_transform(a)]).tocsr()
    Xb = hstack([w.transform(b), c.transform(b)]).tocsr() if b is not None else None
    return Xa, Xb

def latih_prediksi(rt, rp, C):
    # model hanya dilatih pada baris yang punya intent (ambigu tanpa label dibuang)
    rt = [r for r in rt if r['intent_1']]
    # baris ganda: ikut sebagai dua contoh, satu per intent
    X, y = [], []
    for r in rt:
        X.append(r['teks']); y.append(idx[r['intent_1']])
        if r['intent_2']: X.append(r['teks']); y.append(idx[r['intent_2']])
    Xa, Xb = fitur(X, [r['teks'] for r in rp])
    m = LogisticRegression(C=C, max_iter=3000, class_weight='balanced').fit(Xa, y)
    return m.predict_proba(Xb)

def himpunan(r): return {r['intent_1'], r['intent_2']} - {''}

# 1) pilih C dengan CV 5-lipat pada data latih saja (uji tidak disentuh)
lab = [r for r in tr if r['intent_1']]
y1 = [idx[r['intent_1']] for r in lab]
hasil_cv = {}
for C in [1, 3, 10, 30, 100]:
    skf = StratifiedKFold(5, shuffle=True, random_state=42); pred=[]; gold=[]
    for a, b in skf.split(lab, y1):
        P = latih_prediksi([lab[i] for i in a], [lab[i] for i in b], C)
        pred += list(P.argmax(1)); gold += [y1[i] for i in b]
    hasil_cv[C] = f1_score(gold, pred, average='macro')
Cb = max(hasil_cv, key=hasil_cv.get)
print('CV macro-F1 per C:', {k: round(v,3) for k,v in hasil_cv.items()}, '-> C =', Cb)

# 2) uji sekali
P = latih_prediksi(tr, te, Cb)
bukan_amb = [i for i,r in enumerate(te) if r['ambigu']!='true' and r['intent_1']]
gold = [idx[te[i]['intent_1']] for i in bukan_amb]; pred = [int(P[i].argmax()) for i in bukan_amb]
print(f'\nUJI ({len(bukan_amb)} soal jelas): intent utama accuracy={accuracy_score(gold,pred):.3f} macro-F1={f1_score(gold,pred,average="macro"):.3f}')
print(classification_report(gold, pred, target_names=INT, digits=2))

# kecocokan himpunan (soal ganda), ambang intent kedua 0.25 (probabilitas LR lebih rata dari yang dirancang 0.5)
def tebak(p, t2):
    o = p.argsort()[::-1]; s = {INT[o[0]]}
    if p[o[1]] >= t2: s.add(INT[o[1]])
    return s
for t2 in [0.2, 0.25, 0.3, 0.5]:
    em = np.mean([tebak(P[i], t2) == himpunan(te[i]) for i in bukan_amb])
    ganda = [i for i in bukan_amb if te[i]['intent_2']]
    emg = np.mean([tebak(P[i], t2) == himpunan(te[i]) for i in ganda])
    tunggal = [i for i in bukan_amb if not te[i]['intent_2']]
    emt = np.mean([tebak(P[i], t2) == himpunan(te[i]) for i in tunggal])
    print(f'ambang intent2={t2}: set-match semua={em:.3f} ganda={emg:.3f} (n={len(ganda)}) tunggal={emt:.3f}')

# ambigu: top1 < ambang
for t1 in [0.3, 0.4, 0.5, 0.6]:
    tp = fp = fn = 0
    for i,r in enumerate(te):
        pa = P[i].max() < t1; ga = r['ambigu']=='true'
        tp += pa and ga; fp += pa and not ga; fn += (not pa) and ga
    pr = tp/(tp+fp) if tp+fp else 0; rc = tp/(tp+fn) if tp+fn else 0
    print(f'ambigu ambang top1<{t1}: precision={pr:.2f} recall={rc:.2f}')
# ragam
for rg in ['baku','gaul','sunda','inggris','typo']:
    ii = [i for i in bukan_amb if te[i]['ragam']==rg]
    if ii: print(rg, len(ii), round(np.mean([int(P[i].argmax())==idx[te[i]['intent_1']] for i in ii]),3))
