import json, glob, os, hashlib, collections, datetime, re

S = '/Users/viktor/.freehand/sessions/20261220-232741-26bd1a'
J = S + '/log/journal.jsonl'

# ---- журнал
events = []
for l in open(J):
    try: events.append(json.loads(l))
    except: pass

def ts2s(ts):
    return datetime.datetime.fromtimestamp(ts).strftime('%d.%m %H:%M') if ts else '?'

comps = [e for e in events if e.get('kind') == 'compaction' and 'tokens_before' in e]
print('Компакций:', len(comps))
print('turn  когда        до→после (ток.)  items     причина')
prev_tb = None
for i, c in enumerate(comps):
    tb, ta = c.get('tokens_before'), c.get('estimated_tokens_after')
    why = 'порог 60k' if tb and tb < 63000 else ('overflow' if tb and tb > 64000 else '')
    print(f"{str(c.get('turn')).rjust(5)} {ts2s(c.get('ts')):11s} {tb:6d} → {ta:6d}  {c.get('old_items'):3d} → {c.get('new_items'):3d}  {why}")
tot_before = sum(c.get('tokens_before', 0) for c in comps)
tot_after = sum(c.get('estimated_tokens_after', 0) for c in comps)
print(f"\nСуммарно через компакцию прошло {tot_before:,} ток.; осталось в сжатом виде {tot_after:,}; «испарилось» {tot_before - tot_after:,} ток. (~{round((tot_before - tot_after) / tot_before * 100)}%)")

# ---- архивы
arch = []
for c in comps:
    a = c.get('archive')
    if a and os.path.isfile(a): arch.append((c, json.load(open(a))['items']))
print('\nАрхивов найдено:', len(arch), '| первый:', os.path.basename(arch[0][0]['archive']), '| последний:', os.path.basename(arch[-1][0]['archive']))

def content(it):
    c = it.get('content')
    return c if isinstance(c, str) else json.dumps(c, ensure_ascii=False)

def fp(it):
    h = hashlib.sha1()
    h.update(str(it.get('role')).encode())
    h.update(content(it).encode())
    for tc in it.get('tool_calls') or []:
        h.update(str(tc.get('id')).encode()); h.update(json.dumps(tc.get('function'), ensure_ascii=False).encode())
    if it.get('tool_call_id'): h.update(str(it.get('tool_call_id')).encode())
    return h.hexdigest()

def roles_chars(items):
    d = collections.Counter(); n = collections.Counter()
    for it in items:
        d[it.get('role')] += len(content(it)); n[it.get('role')] += 1
    return d, n

print('\n=== Что выпадало при каждой компакции (сравнение архив «до» и «после») ===')
print('turn  выпало items  выпало символов  |  из них bash-выводов  summary, симв.  доля сжатия')
rows = []
for i in range(1, len(arch)):
    (cp, cur) = arch[i]
    (pp, prev) = arch[i - 1]
    curset = set(fp(it) for it in cur)
    dropped = [it for it in prev[1:] if fp(it) not in curset]  # [0] — summary, его не считаем
    dc, dn = roles_chars(dropped)
    total_chars = sum(dc.values())
    tool_chars = dc.get('tool', 0)
    summary_chars = len(content(cur[0]))
    rows.append((cp.get('turn'), len(dropped), total_chars, tool_chars, summary_chars, dict(dc), dict(dn)))
    print(f"{str(cp.get('turn')).rjust(5)} {len(dropped):6d} {total_chars:10,d}  {tool_chars:10,d}  {summary_chars:10,d}  {total_chars and summary_chars / total_chars * 100:5.1f}%")
if rows:
    print('\nИтого по 23 сравнениям: выпало', sum(r[1] for r in rows), 'предметов,', f"{sum(r[2] for r in rows):,}", 'символов;')
    agg = collections.Counter()
    for r in rows: agg.update(r[5])
    print('по ролям (символов):', dict(agg))
    nn = collections.Counter()
    for r in rows: nn.update(r[6])
    print('по ролям (штук):', dict(nn))
    print('summary в среднем:', f"{sum(r[4] for r in rows) // len(rows):,}", 'символов на компакцию')

# ---- что именно было потеряно: примеры выпавших реальных реплик пользователя и команд
print('\n=== Что за текст выпадал (последняя компакция, turn', arch[-1][0].get('turn'), ') ===')
(pp, prev) = arch[-2]
(cp, cur) = arch[-1]
curset = set(fp(it) for it in cur)
dropped = [it for it in prev[1:] if fp(it) not in curset]
by_role = collections.defaultdict(list)
for it in dropped: by_role[it.get('role')].append(it)
for role, its in by_role.items():
    ch = sum(len(content(it)) for it in its)
    print(f'  {role}: {len(its)} шт., {ch:,} симв.')
print('  — примеры выпавших user-сообщений (не служебные):')
shown = 0
for it in by_role.get('user', []):
    t = content(it)
    if t.startswith('[harness]') or t.startswith('The conversation history'): continue
    print('    •', t[:200].replace('\n', ' '))
    shown += 1
    if shown >= 6: break
if not shown: print('    (реальных реплик пользователя не было — только заметки [harness])')
print('  — примеры выпавших выводов инструментов (первые строки):')
for it in by_role.get('tool', [])[:4]:
    print('    •', content(it)[:160].replace('\n', ' '))
print('  — примеры выпавших reasoning (assistant с reasoning_content):')
r = [it for it in by_role.get('assistant', []) if it.get('reasoning_content')]
print('    шт:', len(r), '| симв.:', sum(len(it.get('reasoning_content') or '') for it in r))
for it in r[:2]: print('    •', (it.get('reasoning_content') or '')[:200].replace('\n', ' '))

# ---- что выжило в summary: покрытие файлов/путей
print('\n=== Что от выпавшего попало в summary (по путям к файлам) ===')
prev_all = ' '.join(content(it) for it in prev[1:])
sm = content(cur[0])
paths = set(re.findall(r'[\w./-]+\.(?:js|mjs|md|json|html|ts)', prev_all))
in_sm = {p for p in paths if p in sm}
print(f'в выпавшем тексте упомянуто файлов: {len(paths)}, из них есть в summary: {len(in_sm)} ({len(in_sm) / max(1, len(paths)) * 100:.0f}%)')
lost = sorted(paths - in_sm)
print('не упомянуты в summary:', ', '.join(lost[:25]), ('…' if len(lost) > 25 else ''))

# ---- восстановимость: есть ли выпавшие выводы в журнале
print('\n=== Восстановимость из журнала ===')
tr = [e for e in events if e.get('kind') == 'tool_result']
files = [e.get('output') for e in tr if e.get('output')]
sz = sum(os.path.getsize(f) for f in files if os.path.isfile(f))
print('tool_result в журнале:', len(tr), '| из них с файлом вывода:', sum(1 for f in files if f and os.path.isfile(f)), '| суммарный размер log/outputs:', f'{sz:,} байт')
rs = [e for e in events if e.get('kind') == 'reasoning']
print('reasoning в журнале:', len(rs), '| суммарно символов:', f'{sum(len(e.get("text") or "") for e in rs):,}')
us = [e for e in events if e.get('kind') == 'user']
print('user-сообщений в журнале:', len(us))
print('Итог: текст выпавших выводов лежит в log/outputs/*.txt (путь — в journal), reasoning и реплики — в journal.jsonl,')
print('снимки транскрипта после каждой компакции — в log/outputs/compaction-*.json. Для модели потеряно, на диске — нет.')
