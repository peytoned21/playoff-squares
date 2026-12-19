#!/usr/bin/env python3
"""Tests for tools/last-digit/chat.py (the optional FROM THE CHAT section). Synthetic chat only: real chat never
goes in this public repo.   python3 tests/test-chat.py --feed feed"""
import json, os, subprocess, sys, tempfile, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'last-digit'))
import chat
feed = sys.argv[sys.argv.index('--feed') + 1] if '--feed' in sys.argv else os.path.join(ROOT, 'feed')
ok = bad = 0
def check(name, cond):
    global ok, bad
    ok, bad = ok + bool(cond), bad + (not cond)
    if not cond: print('FAIL', name)

for t, usable in [('Up forty bucks on the night', False), ('Venmo me tonight pls', False), ('oh boy', False), ('see espn.com for the line', False),
                  ('call 404-555-0199 now ok', False), ('@Kevin nice one there', False), ('Just need 12 seconds of defense', True),
                  ('Pay attention to this drive', False)]:
    check(f'problems {t!r}', (not chat.problems(t)) == usable)

tmp = tempfile.mkdtemp()
try:
    msgs = [{'time_et': '2026-12-18 10:30', 'name': 'Kevin', 'text': 'Here we go again folks', 'likes': 0},
            {'time_et': '2026-12-18 16:20', 'name': 'Casey', 'text': 'Halftime and I am nervous', 'likes': 2},
            {'time_et': '2026-12-18 17:10', 'name': 'Jessica', 'text': 'Third quarter is my quarter', 'likes': 1},
            {'time_et': '2026-12-18 18:30', 'name': 'Mike', 'text': 'That one was mine all along', 'likes': 0},
            {'time_et': '2026-12-17 21:00', 'name': 'Peyton', 'text': 'Old news from the day before', 'likes': 0},
            {'time_et': '2026-12-18 17:11', 'name': 'Brett', 'text': 'I owe Peyton for two', 'likes': 0}]
    json.dump({'messages': msgs}, open(os.path.join(tmp, 'latest.json'), 'w'))
    open(os.path.join(tmp, 'join_url.txt'), 'w').write('https://groupme.com/join_group/1/fakeToken\n')
    out = os.path.join(tmp, 'out')
    if os.path.exists(os.path.join(feed, 'raw', '401874406.json.gz')):
        chat.tag(['--chat', os.path.join(tmp, 'latest.json'), '--feed', feed, '--day', '2026-12-18', '--out', out])
        C = {c['text']: c for c in json.load(open(os.path.join(out, 'chat_candidates.json')))['candidates']}
        b05 = lambda t: C[t].get('slot') == 'B05' or 'Cincinnati-Alabama' in (C[t].get('when') or '')
        check('pregame', 'before UConn-Florida Atlantic' in C['Here we go again folks']['when'])
        check('halftime', C['Halftime and I am nervous'].get('phase') == 'halftime' and C['Halftime and I am nervous']['score'] == '3-13')
        check('Q3', C['Third quarter is my quarter'].get('phase') == 'Q3' and b05('Third quarter is my quarter'))
        check('postgame', 'after Cincinnati-Alabama' in C['That one was mine all along']['when'])
        check('old day unusable', not C['Old news from the day before']['usable'])
        check('money unusable', not C['I owe Peyton for two']['usable'])
        base = {'headline': 'x', 'chat': {'sub': 's', 'lines': [{'name': 'Jessica', 'text': 'Third quarter is my quarter', 'when': 'in the third quarter'}]}}
        for label, lines, keep in [('pass', base['chat']['lines'], True),
                                   ('edited', [{'name': 'Jessica', 'text': 'Third quarter is MY quarter', 'when': 'x'}], False),
                                   ('wrong name', [{'name': 'Casey', 'text': 'Third quarter is my quarter', 'when': 'x'}], False),
                                   ('unusable', [{'name': 'Brett', 'text': 'I owe Peyton for two', 'when': 'x'}], False),
                                   ('four lines', base['chat']['lines'] * 4, False),
                                   ('last name', [{'name': 'Jessica', 'text': 'Third quarter is my quarter', 'when': 'said Jessica Strang'}], False)]:
            cp = dict(base, chat=dict(base['chat'], lines=lines))
            json.dump(cp, open(os.path.join(out, 'copy.json'), 'w'))
            chat.verify(out)
            after = json.load(open(os.path.join(out, 'copy.json')))
            check(f'verify {label}', ('chat' in after) == keep and after['headline'] == 'x')
            if keep: check('join link added on pass', after['chat'].get('join') == 'https://groupme.com/join_group/1/fakeToken')
        cp = dict(base, chat=dict(base['chat'], join='https://evil.example/x'))
        json.dump(cp, open(os.path.join(out, 'copy.json'), 'w')); chat.verify(out)
        check('writer-supplied join replaced', json.load(open(os.path.join(out, 'copy.json')))['chat']['join'].startswith('https://groupme.com/'))
        open(os.path.join(tmp, 'join_url.txt'), 'w').write('https://evil.example/join\n')
        chat.tag(['--chat', os.path.join(tmp, 'latest.json'), '--feed', feed, '--day', '2026-12-18', '--out', out])
        check('non-GroupMe link ignored', 'join_url' not in json.load(open(os.path.join(out, 'chat_candidates.json'))))
    else:
        print('skip tag tests: no feed raw for B05')
    os.makedirs(os.path.join(tmp, 'o2'))
    chat.tag(['--chat', os.path.join(tmp, 'missing.json'), '--feed', feed, '--day', '2026-12-18', '--out', os.path.join(tmp, 'o2')])
    check('missing chat -> empty candidates', json.load(open(os.path.join(tmp, 'o2', 'chat_candidates.json')))['candidates'] == [])
finally:
    shutil.rmtree(tmp)

# ---- Dec 19 additions: seconds, ids, overlap, exchanges, callbacks, public archive, scrub ----
tmp = tempfile.mkdtemp()
try:
    priv = os.path.join(tmp, 'squares-chat'); os.makedirs(os.path.join(priv, 'chat')); os.makedirs(os.path.join(priv, 'used'))
    msgs = [{'id': '1', 'time_et': '2026-12-18 14:33:10', 'name': 'Keith', 'player': 'keith', 'text': 'Both games at once is chaos', 'likes': 3},
            {'id': '2', 'time_et': '2026-12-18 17:10:05', 'name': 'Jessica', 'player': 'jessica', 'text': 'Third quarter is my quarter', 'likes': 0},
            {'id': '3', 'time_et': '2026-12-18 17:10:40', 'name': 'Mike', 'player': 'mike', 'text': 'No chance', 'likes': 1, 'reply_to': '2'},
            {'id': '4', 'time_et': '2026-12-18 17:30:00', 'name': 'Mike', 'player': 'mike', 'text': 'No chance', 'likes': 0},
            {'id': '5', 'time_et': '2026-12-18 17:45', 'name': 'Gray', 'player': None, 'text': 'Old style minute stamp works', 'likes': 0}]
    json.dump({'messages': msgs}, open(os.path.join(priv, 'chat', 'latest.json'), 'w'))
    json.dump({'sent': True, 'chat': {'lines': [{'name': 'Casey', 'text': 'Called it last week, remember'}]}}, open(os.path.join(priv, 'used', '2026-12-16.json'), 'w'))
    out = os.path.join(tmp, 'out')
    have = os.path.exists(os.path.join(feed, 'raw', '401874406.json.gz')) and os.path.exists(os.path.join(feed, 'raw', '401874405.json.gz'))
    if have:
        chat.tag(['--chat', os.path.join(priv, 'chat', 'latest.json'), '--feed', feed, '--day', '2026-12-18', '--out', out])
        CC = json.load(open(os.path.join(out, 'chat_candidates.json')))
        C = {c['id']: c for c in CC['candidates']}
        check('overlap flagged (B04 and B05 both live)', len(C['1'].get('overlap', [])) == 2 and 'game' not in C['1'])
        check('seconds parsed, Q3 placed', C['2'].get('phase') == 'Q3' and 'prev_play' in C['2'] and 'next_play' in C['2'])
        check('minute stamps still parse', C['5'].get('game') == 'Cincinnati-Alabama')
        check('reply linked', C['3'].get('reply_to_i') == 1)
        check('short line is exchange-only', C['3']['exchange_only'] and not C['3']['usable'])
        check('summary counts people', CC['summary']['distinct_speakers'] == 4 and CC['summary']['most_liked'][0]['id'] == '1')
        check('board name from player', C['2']['board_name'] == 'Jessica' and C['5']['board_name'] is None)
        def run(lines, extra=None):
            cp = {'headline': 'x', 'chat': dict({'sub': 's', 'lines': lines}, **(extra or {}))}
            json.dump(cp, open(os.path.join(out, 'copy.json'), 'w')); chat.verify(out)
            return json.load(open(os.path.join(out, 'copy.json')))
        J = {'name': 'Jessica', 'text': 'Third quarter is my quarter', 'when': 'in the third quarter'}
        M = {'name': 'Mike', 'text': 'No chance', 'when': 'right after'}
        check('exchange with a short reply passes', 'chat' in run([J, dict(M, id='3')]))
        check('short line alone fails', 'chat' not in run([dict(M, id='3')]))
        check('identical words need an id', 'chat' not in run([J, M]))
        check('wrong id fails', 'chat' not in run([dict(J, id='4')]))
        a = run([J])
        check('verify pins the id', a.get('chat', {}).get('lines', [{}])[0].get('id') == '2')
        check('callback found in private archive', 'chat' in run([J, {'name': 'Casey', 'text': 'Called it last week, remember', 'when': 'Dec 16', 'from_day': '2026-12-16'}]))
        check('callback not in archive fails', 'chat' not in run([J, {'name': 'Casey', 'text': 'I never said this', 'when': 'x', 'from_day': '2026-12-16'}]))
        # public archive: no chat text at all
        run([J], {'intro': 'Jessica had a feeling about the third quarter'})
        pub = os.path.join(tmp, 'pub.json'); chat.public(os.path.join(out, 'copy.json'), pub)
        P = open(pub).read()
        check('public copy has no chat text', 'Third quarter is my quarter' not in P and 'had a feeling' not in P and '"chat"' not in P
              and json.loads(P).get('chat_included') is True and json.loads(P)['chat_line_count'] == 1)
        sm = os.path.join(tmp, 'stories.md'); open(sm, 'w').write('chat: Jessica said "Third quarter is my quarter" before Q3\n')
        hj = os.path.join(tmp, 'hold.json'); json.dump({'reasons': ['checker: quote "Both games at once is chaos" is unclear']}, open(hj, 'w'))
        chat.scrub(out, [sm, hj])
        check('scrub stories.md', 'Third quarter is my quarter' not in open(sm).read())
        check('scrub hold.json', 'Both games at once is chaos' not in open(hj).read() and json.load(open(hj))['reasons'])
    else:
        print('skip Dec 19 tag tests: no feed raw for B04/B05')
finally:
    shutil.rmtree(tmp)
print(f'test-chat: {ok} passed, {bad} failed')
sys.exit(1 if bad else 0)
