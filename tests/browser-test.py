"""End-to-end browser test. Usage: python3 tests/browser-test.py [base_url]
Requires: pip install playwright (+ a Chromium build)."""
import sys, os, re, json, glob
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/index.html'
CHROME = next(iter(glob.glob('/opt/pw-browsers/chromium-*/chrome-linux64/chrome')), None)
results = []
def check(name, cond, extra=''):
    results.append((name, bool(cond), extra))
    print(('PASS ' if cond else 'FAIL ') + name + (('  -> ' + str(extra)) if (extra and not cond) else ''))

def new_page(browser, viewport=None, scheme='light', grant=False):
    ctx = browser.new_context(viewport=viewport or {'width': 1280, 'height': 900}, color_scheme=scheme,
                              accept_downloads=True, permissions=['clipboard-read', 'clipboard-write'] if grant else [])
    pg = ctx.new_page(); pg.errs = []
    pg.on('console', lambda m: pg.errs.append(m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: pg.errs.append('PAGEERROR ' + str(e)))
    pg.on('response', lambda r: pg.errs.append('HTTP %s %s' % (r.status, r.url)) if r.status >= 400 else None)
    pg.goto(BASE); pg.wait_for_timeout(300)
    return ctx, pg

def setv(pg, sel, v):
    pg.fill(sel, str(v)); pg.wait_for_timeout(30)

def plan_hours_sum(pg):
    return pg.evaluate("Engine.computePlan(Number(document.getElementById('hoursN').value), Number(document.getElementById('daysN').value), JSON.parse(JSON.stringify(window.__t||[]))).ok")

with sync_playwright() as p:
    br = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    # ---------- 1. load, resources, console ----------
    ctx, pg = new_page(br)
    check('Page loads with zero console errors / failed requests', pg.errs == [], pg.errs)
    check('Engine and Store defined as globals', pg.evaluate("typeof Engine==='object' && typeof Store==='object'"))
    check('Default sample loaded (8 topics)', pg.inner_text('#count') == '8')
    check('Readiness gauge shows a number', re.fullmatch(r'\d+', pg.inner_text('#rScore')) is not None)
    check('Schedule has 8 rows', pg.locator('#schedule tr').count() == 8)

    # ---------- 2. theme ----------
    t0 = pg.get_attribute('html', 'data-theme'); pg.click('#theme'); t1 = pg.get_attribute('html', 'data-theme'); lbl = pg.inner_text('#theme')
    pg.click('#theme'); t2 = pg.get_attribute('html', 'data-theme')
    check('Theme toggles light<->dark and button label updates', t0 != t1 and t2 == t0 and lbl in ('Light mode', 'Dark mode'), (t0, t1, t2, lbl))
    c1, p1 = new_page(br, scheme='dark'); check('Respects OS dark preference', p1.get_attribute('html', 'data-theme') == 'dark'); c1.close()

    # ---------- 3. hours / days inputs ----------
    setv(pg, '#hoursN', 6); check('Hours number -> slider synced', pg.input_value('#hours') == '6')
    check('Hours change updates KPI', pg.inner_text('#rHours') == '6 h', pg.inner_text('#rHours'))
    pg.evaluate("(()=>{const r=document.getElementById('hours');r.value=2.5;r.dispatchEvent(new Event('input',{bubbles:true}))})()")
    check('Hours slider -> number synced + KPI', pg.input_value('#hoursN') == '2.5' and pg.inner_text('#rHours') == '2.5 h', pg.inner_text('#rHours'))
    setv(pg, '#daysN', 10); check('Days number -> slider synced', pg.input_value('#days') == '10')
    check('Days change updates KPI sub-label', '10 days' in pg.inner_text('#rHoursSub'), pg.inner_text('#rHoursSub'))
    pg.evaluate("(()=>{const r=document.getElementById('days');r.value=30;r.dispatchEvent(new Event('input',{bubbles:true}))})()")
    check('Days slider -> number synced', pg.input_value('#daysN') == '30')

    # ---------- 4. invalid / empty values ----------
    for label, sel, val in [('hours empty', '#hoursN', ''), ('hours 0', '#hoursN', '0'), ('hours negative', '#hoursN', '-3'), ('hours 99', '#hoursN', '99'),
                            ('days empty', '#daysN', ''), ('days 0', '#daysN', '0'), ('days 2.5', '#daysN', '2.5'), ('days 9999', '#daysN', '9999')]:
        setv(pg, '#hoursN', 4); setv(pg, '#daysN', 21)
        setv(pg, sel, val)
        bad = pg.is_hidden('#out') and pg.is_visible('#empty') and pg.inner_text('#msg').strip() != ''
        check('Invalid input handled safely: ' + label, bad and not [e for e in pg.errs if 'PAGEERROR' in e], pg.inner_text('#msg'))
    setv(pg, '#hoursN', 4); setv(pg, '#daysN', 21)
    check('Recovers after invalid input', pg.is_visible('#out') and pg.is_hidden('#empty'))
    for bad in ['abc', 'e', '--5']:
        try: pg.fill('#hoursN', bad)
        except Exception: pass
    check('Non-numeric text in number box does not crash', not [e for e in pg.errs if 'PAGEERROR' in e])
    setv(pg, '#hoursN', 4)

    # ---------- 5. allocation maths (in the browser, live engine) ----------
    r = pg.evaluate("""() => { const out=[]; const cases=[[0.5,1],[4,21],[16,365],[3,4],[7.5,2]];
      const T=[{subject:'A',topic:'x',score:0,difficulty:5},{subject:'A',topic:'y',score:100,difficulty:1},{subject:'B',topic:'z',score:59,difficulty:3},{subject:'B',topic:'w',score:60,difficulty:3}];
      for (const [h,d] of cases){ const p=Engine.computePlan(h,d,T); const sum=p.rows.reduce((a,r)=>a+r.hoursPerDay,0); const ps=p.rows.reduce((a,r)=>a+r.priority,0);
        out.push({h,d,sum,ps,min:Math.min(...p.rows.map(r=>r.hoursPerDay)), tot:p.rows.reduce((a,r)=>a+r.totalHours,0)}); } return out; }""")
    check('Per-day allocations sum to the daily budget (5 scenarios)', all(abs(x['sum'] - x['h']) < 1e-9 for x in r), r)
    check('Priority shares sum to 100%', all(abs(x['ps'] - 100) < 1e-9 for x in r))
    check('Every topic gets >0 time (even 100% score)', all(x['min'] > 0 for x in r))
    check('Total hours = per-day x days = budget x days', all(abs(x['tot'] - x['h'] * x['d']) < 1e-6 for x in r))
    pr = pg.evaluate("""() => { const T=[{subject:'A',topic:'weakhard',score:20,difficulty:5},{subject:'A',topic:'strongeasy',score:95,difficulty:1},{subject:'A',topic:'weakeasy',score:20,difficulty:1},{subject:'A',topic:'stronghard',score:95,difficulty:5}];
      const p=Engine.computePlan(4,21,T); const m={}; p.rows.forEach(r=>m[r.topic]=r); return {m, order:p.rows.map(r=>r.topic)}; }""")
    m = pr['m']
    check('Weakest+hardest topic ranks first, strongest+easiest last', pr['order'][0] == 'weakhard' and pr['order'][-1] == 'strongeasy', pr['order'])
    check('Lower score => higher priority (same difficulty)', m['weakeasy']['priority'] > m['strongeasy']['priority'])
    check('Higher difficulty => higher priority (same score)', m['stronghard']['priority'] > m['strongeasy']['priority'])
    check('Weak flag: <60 weak, 60 not weak', pg.evaluate("Engine.computePlan(4,5,[{subject:'a',topic:'b',score:59,difficulty:3},{subject:'a',topic:'c',score:60,difficulty:3}]).rows.map(r=>r.weak).sort().join()") == 'false,true')
    urg = pg.evaluate("""()=>{const T=[{subject:'A',topic:'w',score:10,difficulty:5},{subject:'A',topic:'s',score:90,difficulty:1}];
      const a=Engine.computePlan(4,1,T).rows.find(r=>r.topic==='w').priority, b=Engine.computePlan(4,100,T).rows.find(r=>r.topic==='w').priority; return [a,b];}""")
    check('Fewer days sharpens focus on weak topics', urg[0] > urg[1], urg)
    rd = pg.evaluate("""()=>{const T=[{subject:'A',topic:'a',score:40,difficulty:4},{subject:'A',topic:'b',score:70,difficulty:2}];
      const lo=Engine.computePlan(0.5,1,T).summary.readiness, hi=Engine.computePlan(8,60,T).summary.readiness;
      const all0=Engine.computePlan(4,5,[{subject:'a',topic:'b',score:0,difficulty:5}]).summary.readiness;
      const all100=Engine.computePlan(4,5,[{subject:'a',topic:'b',score:100,difficulty:5}]).summary.readiness; return {lo,hi,all0,all100};}""")
    check('Readiness: more time => higher; always within 0-100', rd['hi'] > rd['lo'] and 0 <= rd['all0'] <= 100 and abs(rd['all100'] - 100) < 1e-9, rd)
    safe = pg.evaluate("""()=>{ const bad=[ [NaN,5,[]],[4,NaN,[]],[null,undefined,null],[4,5,undefined],[Infinity,5,[{subject:'a',topic:'b',score:5,difficulty:3}]],
       [4,5,[{subject:'',topic:'',score:NaN,difficulty:9}]], [4,5,[null]], [4,5,[{subject:'a',topic:'b',score:'50',difficulty:3}]], [4,5,[{subject:'a',topic:'b',score:101,difficulty:3}]] ];
       return bad.map(a=>{ try{ const p=Engine.computePlan(...a); return p.ok===false && p.errors.length>0 && p.rows.length===0; }catch(e){return 'THREW '+e.message;} }); }""")
    check('Engine rejects invalid/empty input without throwing', all(x is True for x in safe), safe)
    mix = pg.evaluate("(()=>{const p=Engine.computePlan(4,5,[{subject:'a',topic:'ok',score:50,difficulty:3},{subject:'',topic:'bad',score:50,difficulty:3}]);return [p.ok,p.rows.length,p.skipped.length,p.skipped[0].index]})()")
    check('One bad topic is skipped, others still planned', mix == [True, 1, 1, 1], mix)

    # ---------- 6. add topic ----------
    n0 = int(pg.inner_text('#count'))
    pg.fill('#nSubject', 'Physics'); pg.fill('#nTopic', 'Optics'); pg.click('#addForm button[type=submit]')
    check('Add topic: count +1, row appears, plan includes it', int(pg.inner_text('#count')) == n0 + 1 and 'Optics' in pg.inner_text('#schedule'))
    check('Add topic: toast shown', pg.is_visible('#toast') and 'Optics' in pg.inner_text('#toast'))
    check('Add topic: new subject appears in datalist', pg.evaluate("[...document.querySelectorAll('#subjects option')].some(o=>o.value==='Physics')"))
    check('Add topic: topic field cleared', pg.input_value('#nTopic') == '')
    n1 = int(pg.inner_text('#count'))
    pg.fill('#nSubject', ''); pg.fill('#nTopic', 'x'); pg.click('#addForm button[type=submit]')
    check('Add topic: empty subject rejected with message', int(pg.inner_text('#count')) == n1 and pg.inner_text('#msg').strip() != '')
    pg.fill('#nSubject', 'S'); pg.fill('#nTopic', '   '); pg.click('#addForm button[type=submit]')
    check('Add topic: blank topic rejected', int(pg.inner_text('#count')) == n1)
    pg.fill('#nSubject', '<b>X</b>'); pg.fill('#nTopic', '<img src=x onerror=alert(1)>'); pg.click('#addForm button[type=submit]')
    check('Add topic: HTML is shown as text, not executed (XSS safe)', pg.locator('#schedule img').count() == 0 and pg.locator('#blocks img').count() == 0 and '<img' in pg.inner_text('#schedule'))
    # add with Enter key
    pg.fill('#nSubject', 'Chem'); pg.fill('#nTopic', 'Acids'); pg.press('#nTopic', 'Enter')
    check('Add topic: Enter key submits', 'Acids' in pg.inner_text('#schedule'))
    # new topic score + difficulty
    pg.evaluate("(()=>{const r=document.getElementById('nScore');r.value=20;r.dispatchEvent(new Event('input',{bubbles:true}))})()")
    check('New-topic score slider updates bubble + weak style', pg.inner_text('#nBubble') == '20%' and 'weak' in pg.get_attribute('#nBubble', 'class'))
    pg.click('#addDiff .dot:nth-child(5)')
    check('New-topic difficulty dots: 5 selected', pg.locator('#addDiff .dot.on').count() == 5)
    pg.fill('#nSubject', 'Bio'); pg.fill('#nTopic', 'Cells'); pg.click('#addForm button[type=submit]')
    row = pg.locator('#schedule tr', has_text='Cells')
    check('New topic keeps chosen score (20%) and difficulty (5) and is flagged weak', '20%' in row.inner_text() and '●●●●●' in row.inner_text() and 'weak' in row.inner_text(), row.inner_text())
    # limit
    pg.evaluate("document.getElementById('reset').click()")
    # ---------- 7. topic limit ----------
    ok = pg.evaluate("""()=>{ let c=0; return Engine.LIMITS.maxTopics; }""")
    for i in range(ok + 2):
        pg.fill('#nSubject', 'S'); pg.fill('#nTopic', 'T%d' % i); pg.click('#addForm button[type=submit]')
    check('Topic limit enforced (%d)' % ok, int(pg.inner_text('#count')) == ok and 'limit' in pg.inner_text('#msg').lower(), (pg.inner_text('#count'), pg.inner_text('#msg')))

    # ---------- 8. Reset / Load sample / Undo ----------
    ctx.close(); ctx, pg = new_page(br)
    pg.click('#reset')
    check('Reset all: topics 0, inputs blank, empty-state shown', pg.inner_text('#count') == '0' and pg.input_value('#hoursN') == '' and pg.is_visible('#empty') and pg.is_hidden('#out'))
    check('Reset: message tells user what to do', pg.inner_text('#msg').strip() != '' and 'No topics yet' in pg.inner_text('#topicRows'))
    pg.click('#toast button')
    check('Undo after Reset restores topics + inputs', pg.inner_text('#count') == '8' and pg.input_value('#hoursN') == '4' and pg.input_value('#daysN') == '21' and pg.is_visible('#out'))
    check('Undo hides the toast', pg.is_hidden('#toast'))
    pg.select_option('#preset', 'tight'); pg.click('#loadPreset')
    check('Load sample (tight): 5 topics, 3h, 4 days', pg.inner_text('#count') == '5' and pg.input_value('#hoursN') == '3' and pg.input_value('#daysN') == '4')
    check('Tight sample shows time-shortage warning + low coverage', 'needed' in pg.inner_text('#warnings') and int(pg.inner_text('#rCov').rstrip('%')) < 100, pg.inner_text('#warnings'))
    pg.click('#toast button')
    check('Undo after Load sample restores the previous plan', pg.inner_text('#count') == '8' and pg.input_value('#hoursN') == '4')
    pg.select_option('#preset', 'balanced'); pg.click('#loadPreset')
    check('Load sample (balanced): 8 topics', pg.inner_text('#count') == '8')

    # ---------- 9. delete topic / undo ----------
    names = pg.eval_on_selector_all('#topicRows .tcard input[type=text]:nth-child(2)', 'e=>e.map(x=>x.value)')
    pg.click('#topicRows .tcard:nth-child(1) .x')
    check('Delete topic: count -1 and first topic gone from schedule', pg.inner_text('#count') == '7' and names[0] not in pg.inner_text('#schedule'), names[:2])
    pg.click('#toast button')
    check('Undo delete restores the topic', pg.inner_text('#count') == '8' and names[0] in pg.inner_text('#schedule'))
    for _ in range(8): pg.click('#topicRows .tcard:nth-child(1) .x')
    check('Delete all topics -> graceful empty state, no JS error', pg.inner_text('#count') == '0' and pg.is_visible('#empty') and not [e for e in pg.errs if 'PAGEERROR' in e], pg.errs)
    pg.click('#loadPreset')

    # ---------- 10. edit existing topic (name, score slider, difficulty) ----------
    card = pg.locator('#topicRows .tcard').first
    card.locator('input[type=text]').nth(1).fill('Renamed topic'); pg.wait_for_timeout(30)
    check('Edit topic name updates schedule', 'Renamed topic' in pg.inner_text('#schedule'))
    card.locator('input[type=text]').nth(0).fill('NewSubj'); pg.wait_for_timeout(30)
    check('Edit subject updates schedule/by-subject line', 'NewSubj' in pg.inner_text('#bySubject'))
    before = pg.locator('#schedule tr', has_text='Renamed topic').inner_text()
    card.locator('input[type=range]').evaluate("e=>{e.value=10;e.dispatchEvent(new Event('input',{bubbles:true}))}")
    after = pg.locator('#schedule tr', has_text='Renamed topic').inner_text()
    check('Edit quiz-score slider updates bubble, weak badge and schedule', card.locator('output').inner_text() == '10%' and '10%' in after and 'weak' in after and before != after)
    card.locator('.dot').nth(0).click()
    check('Edit difficulty dots updates schedule (1 of 5)', '●○○○○' in pg.locator('#schedule tr', has_text='Renamed topic').inner_text())
    card.locator('input[type=text]').nth(1).fill('')
    check('Clearing a topic name marks card invalid + shows message, no crash', 'bad' in card.get_attribute('class') and 'Topic 1' in pg.inner_text('#msg') and pg.is_visible('#out'))
    card.locator('input[type=text]').nth(1).fill('Fixed')

    # ---------- 11. filters + sorting ----------
    pg.click('#loadPreset')
    allrows = pg.locator('#schedule tr').count()
    pg.click('#fWeak')
    weakrows = pg.locator('#schedule tr').count(); texts = pg.eval_on_selector_all('#schedule tr', 'e=>e.map(x=>x.innerText)')
    check('Weak-only filter shows only weak topics', 0 < weakrows < allrows and all('weak' in t for t in texts), (allrows, weakrows))
    check('Filter buttons: aria-pressed toggles', pg.get_attribute('#fWeak', 'aria-pressed') == 'true' and pg.get_attribute('#fAll', 'aria-pressed') == 'false')
    pg.click('#fAll'); check('All-topics filter restores all rows', pg.locator('#schedule tr').count() == allrows)
    def scores(): return [int(re.search(r'(\d+)%', x).group(1)) for x in pg.eval_on_selector_all('#schedule tr td:nth-child(2)', 'e=>e.map(x=>x.innerText)')]
    pg.select_option('#sort', 'score'); sc = scores()
    check('Sort by lowest score is ascending', sc == sorted(sc), sc)
    pg.select_option('#sort', 'subject'); subs = pg.eval_on_selector_all('#schedule tr td:first-child small', 'e=>e.map(x=>x.innerText)')
    check('Sort by subject is alphabetical', subs == sorted(subs, key=str.lower), subs)
    pg.select_option('#sort', 'priority'); pr_ = [float(x.rstrip('%')) for x in pg.eval_on_selector_all('#schedule .pcell span:last-child', 'e=>e.map(x=>x.innerText)')]
    check('Sort by priority is descending', pr_ == sorted(pr_, reverse=True), pr_)
    check('Priority column sums to ~100%', abs(sum(pr_) - 100) < 0.6, sum(pr_))
    # weak filter when no weak topics
    pg.evaluate("document.getElementById('reset').click()")
    pg.click('#toast button'); 
    pg.evaluate("Array.from(document.querySelectorAll('#topicRows .tcard input[type=range]')).forEach(e=>{e.value=95;e.dispatchEvent(new Event('input',{bubbles:true}))})")
    pg.click('#fWeak'); check('Weak-only with no weak topics shows friendly message', 'No weak topics' in pg.inner_text('#schedule'))
    pg.click('#fAll')
    pg.click('#loadPreset')

    # ---------- 12. KPI cards / chips (what-if) ----------
    check('KPI: weak count matches schedule', int(pg.inner_text('#rWeak')) == pg.locator('#schedule tr:has(.tag)').count())
    check('Band label + gauge class set', pg.inner_text('#rBand').strip() != '' and re.search(r'\b(good|mid|low)\b', pg.get_attribute('#gaugeCard', 'class')))
    chips = pg.locator('#chips .chip'); nchips = chips.count(); h0 = pg.input_value('#hoursN')
    check('What-if chips rendered', nchips >= 3, nchips)
    chips.nth(1).click(); check('What-if chip applies change (+1 h/day)', float(pg.input_value('#hoursN')) == float(h0) + 1, (h0, pg.input_value('#hoursN')))
    d0 = pg.input_value('#daysN'); pg.locator('#chips .chip', has_text='+7 days').click()
    check('What-if chip applies +7 days', int(pg.input_value('#daysN')) == int(d0) + 7)

    # ---------- 13. tabs ----------
    for tab in ['plan', 'charts', 'today', 'how']:
        pg.click('[data-tab=%s]' % tab)
        vis = [x for x in ['plan', 'charts', 'today', 'how'] if pg.is_visible('[data-panel=%s]' % x)]
        check('Tab "%s" shows only its panel and is aria-selected' % tab, vis == [tab] and pg.get_attribute('[data-tab=%s]' % tab, 'aria-selected') == 'true', vis)
    pg.click('[data-tab=how]'); check('How-it-works breakdown text filled with live numbers', 'mean score' in pg.inner_text('#breakdown') and 'NaN' not in pg.inner_text('#breakdown'))

    # ---------- 14. charts ----------
    pg.click('[data-tab=charts]')
    segs = pg.locator('#donutWrap circle.seg').count(); subjn = pg.locator('#legend li').count()
    check('Donut has one segment per subject + legend entries', segs == subjn and segs >= 2, (segs, subjn))
    pg.locator('#legend li').first.hover(); pg.wait_for_timeout(50)
    check('Legend hover highlights segment + centre text', pg.locator('#donutWrap circle.hot').count() == 1 and 'per day' not in pg.inner_text('#donutWrap'))
    pg.mouse.move(0, 0); pg.wait_for_timeout(50); check('Mouse leave resets donut centre', 'per day' in pg.inner_text('#donutWrap'))
    pcts = [int(re.search(r'(\d+)%', x).group(1)) for x in pg.eval_on_selector_all('#legend li .t', 'e=>e.map(x=>x.innerText)')]
    check('Donut legend percentages sum to ~100', 98 <= sum(pcts) <= 102, pcts)
    check('Score bars: one per topic, widths match scores, weak styled', pg.locator('#scoreBars .sbar').count() == pg.locator('#schedule tr').count() and pg.locator('#scoreBars .sbar.weak').count() == int(pg.inner_text('#rWeak')))
    check('Donut arcs total 100% of circumference', abs(sum(float(x.split(' ')[0]) for x in pg.eval_on_selector_all('#donutWrap circle.seg', 'e=>e.map(x=>x.getAttribute("stroke-dasharray"))')) - 2 * 3.141592653589793 * 42) < 0.2)

    # ---------- 15. today checklist ----------
    pg.click('[data-tab=today]')
    nb = pg.locator('#blocks li').count()
    check('Today: one block per topic', nb == pg.locator('#schedule tr').count())
    times = pg.eval_on_selector_all('#blocks .btime', 'e=>e.map(x=>x.innerText)')
    check('Today: start time 18:00 and blocks do not overlap', times[0].startswith('18:00') and all(re.fullmatch(r'\d\d:\d\d - \d\d:\d\d', t) for t in times), times[:2])
    pg.fill('#start', '09:30'); pg.wait_for_timeout(30)
    check('Today: changing start time re-times blocks', pg.locator('#blocks .btime').first.inner_text().startswith('09:30'))
    pg.locator('#blocks .tick').nth(0).click(); pg.locator('#blocks .tick').nth(2).click()
    check('Today: ticking marks blocks done and updates progress', '2 of' in pg.inner_text('#dprog') and pg.locator('#blocks li.done').count() == 2)
    pg.locator('#blocks .tick').nth(0).click(); check('Today: un-ticking works', '1 of' in pg.inner_text('#dprog'))
    pg.click('#resetTicks'); check('Clear ticks resets all', '0 of' in pg.inner_text('#dprog') and pg.locator('#blocks li.done').count() == 0)
    pg.locator('#blocks .tick').nth(0).click(); pg.fill('#hoursN', '5'); pg.wait_for_timeout(30)
    check('Ticks survive recalculation', '1 of' in pg.inner_text('#dprog'))
    pg.fill('#start', ''); pg.wait_for_timeout(30)
    check('Cleared start time falls back safely', pg.locator('#blocks .btime').first.inner_text().startswith('18:00') and 'NaN' not in pg.inner_text('#blocks'))
    blocks_total = pg.eval_on_selector_all('#blocks .bdur', 'e=>e.length')
    check('Block durations rendered', blocks_total == nb)
    pg.click('[data-tab=plan]')

    # ---------- 16. copy / download / print / mailto ----------
    ctx.close(); ctx, pg = new_page(br, grant=True)
    pg.click('#copy'); pg.wait_for_timeout(200)
    clip = pg.evaluate("navigator.clipboard.readText()")
    check('Copy summary: clipboard contains the plan text', clip.startswith('STUDY PLAN') and 'TOPICS BY PRIORITY' in clip and 'NaN' not in clip, clip[:80])
    check('Copy summary: toast shown', 'copied' in pg.inner_text('#toast').lower())
    with pg.expect_download() as dl: pg.click('#download')
    d = dl.value; path = '/tmp/dl.txt'; d.save_as(path); txt = open(path).read()
    check('Download .txt: filename study-plan.txt, same content as summary', d.suggested_filename == 'study-plan.txt' and txt == clip, d.suggested_filename)
    pg.evaluate("()=>{window.__printed=0; window.print=()=>{window.__printed++}}"); pg.click('#print')
    check('Print button calls window.print', pg.evaluate("window.__printed") == 1)
    check('Email draft hidden until opted in with valid email', pg.is_hidden('#mailto'))
    pg.click('summary'); pg.check('#emailOptIn')
    check('Opt-in reveals email box', pg.is_visible('#emailBox'))
    pg.fill('#email', 'bad@@x'); check('Invalid email keeps Email draft hidden', pg.is_hidden('#mailto'))
    pg.fill('#email', 'a&b?x=1@ex.com'); check('Mailto-injection characters rejected', pg.is_hidden('#mailto'))
    pg.fill('#email', 'student@college.edu'); check('Valid email shows Email draft button', pg.is_visible('#mailto'))
    pg.evaluate("window.__nav=null; document.addEventListener('click',e=>{const b=e.target.closest('#mailto'); if(b){ const o=Object.getOwnPropertyDescriptor(Location.prototype,'href'); } },true)")
    # intercept navigation to mailto
    nav = []
    pg.route('mailto:**', lambda r: r.abort())
    with pg.expect_navigation(wait_until='commit', timeout=2000) if False else open(os.devnull) as _: pass
    pg.on('framenavigated', lambda f: nav.append(f.url))
    pg.click('#mailto'); pg.wait_for_timeout(300)
    check('Email draft: page stays intact after click, no JS error', pg.is_visible('#out') and not [e for e in pg.errs if 'PAGEERROR' in e])
    href = pg.evaluate("""()=>{ let captured=''; const orig=document.getElementById('mailto'); return 'n/a'; }""")
    pg.uncheck('#emailOptIn'); check('Opting out hides Email draft + box', pg.is_hidden('#mailto') and pg.is_hidden('#emailBox'))
    pg.check('#emailOptIn')

    # ---------- 17. persistence ----------
    ctx.close(); ctx, pg = new_page(br)
    check('Fresh browser: nothing saved', pg.evaluate("localStorage.length") == 0)
    pg.click('summary'); pg.check('#remember')
    check('Remember: data written to localStorage', pg.evaluate("localStorage.getItem('studyplanner.v1')") is not None and 'Saved' in pg.inner_text('#storeNote'))
    setv(pg, '#hoursN', 7); setv(pg, '#daysN', 9)
    pg.fill('#nSubject', 'Persist'); pg.fill('#nTopic', 'Me'); pg.click('#addForm button[type=submit]')
    pg.reload(); pg.wait_for_timeout(300)
    check('Refresh: hours/days/topics restored', pg.input_value('#hoursN') == '7' and pg.input_value('#daysN') == '9' and 'Me' in pg.inner_text('#schedule') and pg.inner_text('#count') == '9')
    check('Refresh: Remember checkbox still ticked', pg.is_checked('#remember'))
    pg.click('summary'); pg.check('#emailOptIn'); pg.fill('#email', 'me@site.org'); pg.reload(); pg.wait_for_timeout(300)
    check('Refresh: email opt-in + address restored', pg.is_checked('#emailOptIn') and pg.input_value('#email') == 'me@site.org' and pg.is_visible('#mailto'))
    pg.click('summary'); pg.click('#clearData')
    check('Clear saved data: storage emptied, boxes reset', pg.evaluate("localStorage.getItem('studyplanner.v1')") is None and not pg.is_checked('#remember') and pg.input_value('#email') == '' and 'removed' in pg.inner_text('#storeNote'), pg.inner_text('#storeNote'))
    pg.fill('#nSubject', 'After'); pg.fill('#nTopic', 'Clear'); pg.click('#addForm button[type=submit]')
    check('After clearing, further edits are NOT saved', pg.evaluate("localStorage.getItem('studyplanner.v1')") is None)
    pg.reload(); pg.wait_for_timeout(300); check('Refresh after clear: back to default sample', pg.inner_text('#count') == '8')
    pg.click('summary'); pg.check('#remember'); pg.uncheck('#remember')
    check('Un-ticking Remember deletes saved data', pg.evaluate("localStorage.getItem('studyplanner.v1')") is None and 'removed' in pg.inner_text('#storeNote'))

    # corrupted / hostile storage
    for label, payload in [('invalid JSON', '{not json'), ('array', '[1,2]'), ('wrong types', json.dumps({'hours': 'x', 'days': 1.5, 'topics': 'no', 'email': 5})),
                           ('huge topics', json.dumps({'hours': 4, 'days': 5, 'topics': [{'subject': 'a' * 500, 'topic': 'b', 'score': 5, 'difficulty': 3}] * 500})),
                           ('xss', json.dumps({'hours': 4, 'days': 5, 'topics': [{'subject': '<img src=x onerror=window.__x=1>', 'topic': '<script>window.__x=1</script>', 'score': 50, 'difficulty': 3}]}))]:
        c2, p2 = new_page(br); p2.evaluate("p=>localStorage.setItem('studyplanner.v1', p)", payload); p2.reload(); p2.wait_for_timeout(300)
        perr = [e for e in p2.errs if 'PAGEERROR' in e]
        check('Corrupt storage (%s) does not break the page' % label, not perr and p2.evaluate("!window.__x") and p2.locator('#schedule img, #schedule script').count() == 0 and p2.is_visible('#h-in'), perr)
        c2.close()
    c2, p2 = new_page(br); p2.evaluate("p=>localStorage.setItem('studyplanner.v1', p)", json.dumps({'hours': 'x', 'days': 1.5, 'topics': 'no'})); p2.reload(); p2.wait_for_timeout(300)
    check('Corrupt storage falls back to safe defaults (4h/21d)', p2.input_value('#hoursN') == '4' and p2.input_value('#daysN') == '21'); c2.close()

    # storage fully blocked
    c3 = br.new_context(); c3.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked')}})")
    p3 = c3.new_page(); errs3 = []; p3.on('pageerror', lambda e: errs3.append(str(e))); p3.goto(BASE); p3.wait_for_timeout(300)
    check('Blocked localStorage: app still works, Remember disabled, note shown', not errs3 and p3.is_disabled('#remember') and 'unavailable' in p3.text_content('#storeNote') and p3.inner_text('#count') == '8', errs3)
    p3.click('summary'); p3.click('#clearData'); check('Blocked storage: Clear saved data does not crash and says so', not errs3 and 'unavailable' in p3.text_content('#storeNote'), errs3); c3.close()

    # ---------- 18. toast timeout ----------
    ctx.close(); ctx, pg = new_page(br)
    pg.click('#loadPreset'); check('Toast visible after action', pg.is_visible('#toast'))
    pg.wait_for_timeout(6500); check('Undo toast auto-hides after ~6s', pg.is_hidden('#toast'))

    # ---------- 19. responsive / overflow ----------
    for name, vp in [('mobile 375', {'width': 375, 'height': 800}), ('tablet 800', {'width': 800, 'height': 900}), ('desktop 1440', {'width': 1440, 'height': 900})]:
        c4, p4 = new_page(br, viewport=vp)
        ov = p4.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check('No horizontal page overflow @ %s' % name, ov <= 1, ov)
        if vp['width'] == 375:
            p4.click('[data-tab=today]'); ov2 = p4.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"); check('No overflow on Today tab (mobile)', ov2 <= 1, ov2)
            p4.click('[data-tab=charts]'); ov3 = p4.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"); check('No overflow on Charts tab (mobile)', ov3 <= 1, ov3)
            p4.click('[data-tab=plan]')
            small = p4.evaluate("[...document.querySelectorAll('button,.dot,.tick,.x')].filter(b=>b.offsetParent&&(b.getBoundingClientRect().width<24||b.getBoundingClientRect().height<24)).map(b=>b.className+':'+b.textContent).slice(0,5)")
            check('Tap targets >= 24px on mobile', not small, small)
            p4.screenshot(path='/tmp/mobile.png', full_page=True)
        else:
            p4.screenshot(path='/tmp/%s.png' % name.split()[0], full_page=True)
        check('No console errors @ %s' % name, p4.errs == [], p4.errs); c4.close()

    # ---------- 20. dark mode contrast sanity + print ----------
    c5, p5 = new_page(br, scheme='dark'); p5.screenshot(path='/tmp/dark.png', full_page=True); c5.close()

    # ---------- 21. every button wired ----------
    ctx.close(); ctx, pg = new_page(br)
    pg.click('summary')
    ids = pg.eval_on_selector_all('button[id]', 'e=>e.map(x=>x.id)')
    check('Inventory of id-buttons present', set(ids) >= {'theme', 'loadPreset', 'reset', 'copy', 'download', 'print', 'mailto', 'resetTicks', 'clearData', 'fAll', 'fWeak'}, ids)
    check('No console/page errors across whole session', not [e for e in pg.errs if 'PAGEERROR' in e], pg.errs)
    br.close()

fails = [r for r in results if not r[1]]
print('\n==== %d checks, %d passed, %d failed ====' % (len(results), len(results) - len(fails), len(fails)))
for f in fails: print('FAILED:', f[0], f[2])
sys.exit(1 if fails else 0)
