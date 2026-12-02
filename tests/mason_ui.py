# Masón en la interfaz: el dueño ve su pieza transparente; el rival no la ve; candado en cartas bloqueadas
import asyncio, os, pathlib
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
FILE_URL = ROOT.as_uri() + '/index.html?sincuentas'
CHROME = {'executable_path': '/usr/bin/google-chrome'} if os.path.exists('/usr/bin/google-chrome') else {}
SHOTS = os.environ.get('SHOTS', '/tmp')
SQ = lambda r, c: f'.sq[data-r="{r}"][data-c="{c}"]'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**CHROME); errs = []
        pg = await b.new_page(viewport={'width': 1250, 'height': 900})
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(FILE_URL)
        await pg.click('#playArsenal'); await pg.fill('#playerName', 'Alfred'); await pg.evaluate("document.getElementById('localBtn').click()"); await asyncio.sleep(0.4)
        # turno 2: una épica en la mano sale con candado
        await pg.evaluate("(()=>{const s=ajedrez.state; s.turnCount[s.current]=2; s.hands[s.current]=['mason','trampa']; ajedrez.render();})()")
        locks = await pg.evaluate("[...document.querySelectorAll('#aHand .acard')].map(e=>e.querySelector('.a-lock')?e.querySelector('.a-lock').textContent:'')")
        print('candados', locks); assert '🔒 T4' in locks[0] and locks[1] == ''
        await pg.screenshot(path=SHOTS + '/m1_candado.png')
        # turno 4: oculta el caballo de g1/g8 del jugador actual
        await pg.evaluate("(()=>{const s=ajedrez.state; s.turnCount[s.current]=4; ajedrez.render();})()")
        r = await pg.evaluate("ajedrez.state.playerColor[ajedrez.state.current]==='w'?7:0")
        await pg.click('#aHand .acard >> nth=0'); await pg.click('#aSelected button:has-text("Usar")'); await pg.click(SQ(r, 6)); await asyncio.sleep(0.5)
        await pg.evaluate("document.getElementById('cardReveal').click()"); await asyncio.sleep(0.4)
        assert await pg.evaluate(f"!!ajedrez.state.board[{r}][6].mason")
        assert await pg.evaluate(f"!!document.querySelector('{SQ(r,6)} .piece.mason')"), 'el dueño la ve transparente'
        await pg.screenshot(path=SHOTS + '/m2_dueno.png')
        # mueve el caballo oculto; le toca al rival: no la ve
        r2 = r - 2 if r == 7 else r + 2
        await pg.click(SQ(r, 6)); await pg.click(SQ(r2, 5)); await asyncio.sleep(0.4)
        assert await pg.evaluate(f"!!ajedrez.state.board[{r2}][5]")
        assert await pg.evaluate(f"!document.querySelector('{SQ(r2,5)} .piece')"), 'el rival no la ve'
        assert await pg.evaluate(f"document.querySelector('{SQ(r2,5)}').classList.contains('last')"), 'casilla marcada'
        await pg.screenshot(path=SHOTS + '/m3_rival.png')
        print('errors', errs); assert not errs
        print('MASON UI OK')
        await b.close()
asyncio.run(main())
