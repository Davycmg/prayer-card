#!/usr/bin/env python3
"""把讀經進度表（plan-2026.txt）＋和合本上帝版全文切成每天一個 JSON（days/MM-DD.json），給 all.html「📖 經文」用。

經文來源：eBible.org「新標點和合本 Chinese Union Version (traditional)」上帝版，public domain
  https://ebible.org/find/details.php?id=cmn-cu89t  （下載 cmn-cu89t_vpl.zip，解壓出 cmn-cu89t_vpl.txt）
用法：python3 build_days.py <cmn-cu89t_vpl.txt 路徑>
會順便檢查：除了詩篇／箴言，整本聖經每一章都剛好出現一次（抓轉錄錯字）。
"""
import json, os, re, sys
from collections import defaultdict

# 簡稱 → (VPL 書卷代碼, 全名)
BOOKS = {
    '創': ('GEN', '創世記'), '出': ('EXO', '出埃及記'), '利': ('LEV', '利未記'), '民': ('NUM', '民數記'),
    '申': ('DEU', '申命記'), '書': ('JOS', '約書亞記'), '士': ('JDG', '士師記'), '得': ('RUT', '路得記'),
    '撒上': ('1SA', '撒母耳記上'), '撒下': ('2SA', '撒母耳記下'), '王上': ('1KI', '列王紀上'), '王下': ('2KI', '列王紀下'),
    '代上': ('1CH', '歷代志上'), '代下': ('2CH', '歷代志下'), '拉': ('EZR', '以斯拉記'), '尼': ('NEH', '尼希米記'),
    '斯': ('EST', '以斯帖記'), '伯': ('JOB', '約伯記'), '詩': ('PSA', '詩篇'), '箴': ('PRO', '箴言'),
    '傳': ('ECC', '傳道書'), '歌': ('SOL', '雅歌'), '賽': ('ISA', '以賽亞書'), '耶': ('JER', '耶利米書'),
    '哀': ('LAM', '耶利米哀歌'), '結': ('EZE', '以西結書'), '但': ('DAN', '但以理書'), '何': ('HOS', '何西阿書'),
    '珥': ('JOE', '約珥書'), '摩': ('AMO', '阿摩司書'), '俄': ('OBA', '俄巴底亞書'), '拿': ('JON', '約拿書'),
    '彌': ('MIC', '彌迦書'), '鴻': ('NAH', '那鴻書'), '哈': ('HAB', '哈巴谷書'), '番': ('ZEP', '西番雅書'),
    '該': ('HAG', '哈該書'), '亞': ('ZEC', '撒迦利亞書'), '瑪': ('MAL', '瑪拉基書'),
    '太': ('MAT', '馬太福音'), '可': ('MAR', '馬可福音'), '路': ('LUK', '路加福音'), '約': ('JOH', '約翰福音'),
    '徒': ('ACT', '使徒行傳'), '羅': ('ROM', '羅馬書'), '林前': ('1CO', '哥林多前書'), '林後': ('2CO', '哥林多後書'),
    '加': ('GAL', '加拉太書'), '弗': ('EPH', '以弗所書'), '腓': ('PHI', '腓立比書'), '西': ('COL', '歌羅西書'),
    '帖前': ('1TH', '帖撒羅尼迦前書'), '帖後': ('2TH', '帖撒羅尼迦後書'), '提前': ('1TI', '提摩太前書'),
    '提後': ('2TI', '提摩太後書'), '多': ('TIT', '提多書'), '門': ('PHM', '腓利門書'), '來': ('HEB', '希伯來書'),
    '雅': ('JAM', '雅各書'), '彼前': ('1PE', '彼得前書'), '彼後': ('2PE', '彼得後書'), '約壹': ('1JO', '約翰一書'),
    '約貳': ('2JO', '約翰二書'), '約參': ('3JO', '約翰三書'), '猶': ('JUD', '猶大書'), '啟': ('REV', '啟示錄'),
}
ABBRS = sorted(BOOKS, key=len, reverse=True)  # 先比長的（約壹 要先於 約）

def clean(text):
    text = text.replace('[', '').replace(']', '')  # 和合本的補充字（原本印成虛線）
    return re.sub(r'\s+', '', text)                 # 詩體換行／人名標記的空白

def load_vpl(path):
    verses = defaultdict(dict)  # (book, ch) -> {v: text}
    with open(path, encoding='utf-8') as f:
        for line in f:
            m = re.match(r'^(\S+) (\d+):(\d+) (.*)$', line.rstrip('\n'))
            if m:
                verses[(m.group(1), int(m.group(2)))][int(m.group(3))] = clean(m.group(4))
    return verses

def load_bridges():
    """verse-bridges.txt：和合本合併的節（例如詩135:1-2 印成一節），回傳 {(book, ch, a): b}"""
    bridges = {}
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'verse-bridges.txt')
    for line in open(path, encoding='utf-8'):
        if line.startswith('#') or not line.strip():
            continue
        code, ch, rng = line.split()
        a, b = rng.split('-')
        bridges[(code, int(ch), int(a))] = int(b)
    return bridges

def parse_seg(seg):
    """'撒上1-3' / '俄1' / '詩119:1-16' -> (abbr, [(ch, vFrom|None, vTo|None)])"""
    abbr = next(a for a in ABBRS if seg.startswith(a))
    rest = seg[len(abbr):]
    m = re.fullmatch(r'(\d+):(\d+)-(\d+)', rest)
    if m:
        return abbr, [(int(m.group(1)), int(m.group(2)), int(m.group(3)))]
    m = re.fullmatch(r'(\d+)(?:-(\d+))?', rest)
    if not m:
        raise ValueError('看不懂：' + seg)
    a, b = int(m.group(1)), int(m.group(2) or m.group(1))
    return abbr, [(c, None, None) for c in range(a, b + 1)]

def main(vpl_path):
    verses = load_vpl(vpl_path)
    bridges = load_bridges()
    for (code, ch, a), b in bridges.items():
        assert a in verses[(code, ch)] and not any(v in verses[(code, ch)] for v in range(a + 1, b + 1)), (code, ch, a, b)
    chapters_in_book = defaultdict(set)
    for (book, ch) in verses:
        chapters_in_book[book].add(ch)
    seen = defaultdict(list)
    out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'days')
    os.makedirs(out_dir, exist_ok=True)
    plan_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'plan-2026.txt')
    count_days = 0
    for line in open(plan_path, encoding='utf-8'):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        date, *parts = line.split()
        segs = [s for p in parts for s in p.split('、')]
        items = []
        for seg in segs:
            abbr, chs = parse_seg(seg)
            code, name = BOOKS[abbr]
            for ch, vf, vt in chs:
                if code not in ('PSA', 'PRO') and vf is None:
                    seen[(code, ch)].append(date)
                vs = verses.get((code, ch))
                if not vs:
                    raise ValueError(f'{date} {seg}：找不到 {code} {ch}')
                for v in sorted(vs):
                    if vf is not None and not (vf <= v <= vt):
                        continue
                    vto = bridges.get((code, ch, v))
                    vlabel = f'{v}-{vto}' if vto else str(v)
                    items.append({'ref': f'{abbr}{ch}:{vlabel}', 'book': name, 'ch': ch, 'v': v, 'vl': vlabel, 'text': vs[v]})
        data = {'date': date, 'label': '；'.join(' '.join(parts).split()), 'items': items}
        with open(os.path.join(out_dir, date + '.json'), 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        count_days += 1
    # 檢查：詩篇／箴言以外，每一章都剛好讀一次
    problems = []
    for abbr, (code, name) in BOOKS.items():
        if code in ('PSA', 'PRO'):
            continue
        for ch in sorted(chapters_in_book[code]):
            n = len(seen.get((code, ch), []))
            if n != 1:
                problems.append(f'{name} {ch} 章出現 {n} 次 {seen.get((code, ch))}')
    for key in seen:
        if key[1] not in chapters_in_book[key[0]]:
            problems.append(f'{key} 不存在')
    print(f'產生 {count_days} 天')
    if problems:
        print('\n'.join(problems))
        sys.exit(1)
    print('檢查通過：詩篇／箴言以外每一章剛好讀一次')

if __name__ == '__main__':
    main(sys.argv[1])
