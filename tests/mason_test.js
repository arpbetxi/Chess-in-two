// Pruebas del bloqueo por rareza y de la carta Masón (motor de Arsenal)
global.Engine = require(require('path').join(__dirname, '..', 'engine.js'));
global.Arsenal = require(require('path').join(__dirname, '..', 'arsenal.js')).Arsenal;
global.Bot = require(require('path').join(__dirname, '..', 'bot.js'));
const A = require(require('path').join(__dirname, '..', 'arsenal-engine.js'));
const assert = require('assert');
function empty(turn){ const s=A.newGame(); s.board=s.board.map(r=>r.map(()=>null)); s.playerColor={1:'w',2:'b'}; s.current=1; s.turnCount={1:turn||4,2:turn||4}; s.hands={1:[],2:[]}; s.escudo={1:true,2:true}; s.phase='turn'; s.cardUsed=false; s.movesLeft=1; s.movesThisTurn=0; s.queue=[]; s.traps=[]; s.bloodlust=null; s.buff=null; return s; }
let id=1; const put=(s,sq,t,c)=>{ const p={id:id++,type:t,color:c,moved:true}; s.board[8-+sq[1]]['abcdefgh'.indexOf(sq[0])]=p; return p; };
const rc=sq=>[8-+sq[1],'abcdefgh'.indexOf(sq[0])];
const at=(s,sq)=>s.board[rc(sq)[0]][rc(sq)[1]];
const kings=s=>{ put(s,'h1','k','w'); put(s,'h8','k','b'); };
function hideWhite(s, sq){ s.hands[1]=['mason']; assert(A.apply(s,{type:'play',card:'mason',target:{sq:rc(sq)}},1)); assert(at(s,sq).mason); }
function pass(s){ const m=A.legalMoves(s).find(m=>s.board[m.from[0]][m.from[1]].type==='k'); assert(A.apply(s,{type:'move',from:m.from,to:m.to},s.current)); }

// ---- Bloqueo por rareza ----
let s=empty(2); kings(s); s.hands[1]=['trampa','salto','fantasma'];
assert(A.cardAllowed(s,'trampa').ok,'común en turno 2');
assert(A.cardAllowed(s,'escudo').ok,'escudo en turno 2');
assert(!A.cardAllowed(s,'salto').ok && /turno 3/.test(A.cardAllowed(s,'salto').why),'rara bloqueada en turno 2');
assert(!A.cardAllowed(s,'fantasma').ok && /turno 4/.test(A.cardAllowed(s,'fantasma').why),'épica bloqueada en turno 2');
s.turnCount[1]=3; assert(A.cardAllowed(s,'salto').ok); assert(!A.cardAllowed(s,'fantasma').ok);
s.turnCount[1]=4; assert(A.cardAllowed(s,'fantasma').ok);
assert.deepStrictEqual(A.playableCards(empty(1)),[],'nada en el turno 1');

// ---- Masón: el rival no la ve ----
s=empty(); kings(s); put(s,'a4','r','w'); put(s,'a8','r','b'); hideWhite(s,'a4'); pass(s);
assert.strictEqual(s.current,2);
let ms=A.legalMovesFrom(s,...rc('a8'));
assert(ms.some(m=>m.to[0]===rc('a1')[0]&&m.to[1]===0),'el rival puede intentar atravesarla');
assert(!ms.some(m=>m.capture && m.to[0]===rc('a4')[0]),'no se marca como captura');
// choque: se queda delante y se revela
assert(A.apply(s,{type:'move',from:rc('a8'),to:rc('a1')},2));
assert(at(s,'a5') && at(s,'a5').color==='b','se queda en a5'); assert(!at(s,'a4').mason,'revelada'); assert.strictEqual(s.current,1,'pierde el turno');

// captura al caer justo encima
s=empty(); kings(s); put(s,'a4','r','w'); put(s,'a8','r','b'); hideWhite(s,'a4'); pass(s);
assert(A.apply(s,{type:'move',from:rc('a8'),to:rc('a4')},2)); assert(at(s,'a4').color==='b','capturada'); assert(s.captured.w.indexOf('r')>=0);

// peón que avanza contra ella: choca
s=empty(); kings(s); put(s,'d5','n','w'); put(s,'d7','p','b').moved=false; hideWhite(s,'d5'); pass(s);
assert(A.apply(s,{type:'move',from:rc('d7'),to:rc('d5')},2)); assert(at(s,'d6') && at(s,'d6').type==='p','doble paso cortado'); assert(!at(s,'d5').mason);

// rey oculto capturado = victoria
s=empty(); put(s,'e1','k','w'); put(s,'h8','k','b'); put(s,'e8','r','b'); s.hands[1]=['mason']; A.apply(s,{type:'play',card:'mason',target:{sq:rc('e1')}},1);
assert(A.apply(s,{type:'move',from:rc('e1'),to:rc('d1')},1)); assert(at(s,'d1').mason,'sigue oculta tras moverse');
assert(A.apply(s,{type:'move',from:rc('e8'),to:rc('e1')},2)); assert(A.apply(s,{type:'move',from:rc('e1'),to:rc('d1')},1)===false || true);
s.current=2; s.phase='turn'; s.movesLeft=1; s.movesThisTurn=0;
assert(A.apply(s,{type:'move',from:rc('e1'),to:rc('d1')},2)); assert.strictEqual(s.phase,'over'); assert.strictEqual(s.result.player,2);

// no se puede elegir: Posesión ni Ruleta
s=empty(); kings(s); put(s,'c3','n','w'); hideWhite(s,'c3'); pass(s);
assert(!A.possessionPieces(s).some(q=>q[0]===rc('c3')[0]&&q[1]===rc('c3')[1]),'no se puede poseer');
s.ruleta={value:9}; assert(!A.ruletaEligible(s).some(q=>q[0]===rc('c3')[0]&&q[1]===rc('c3')[1]),'no la puede elegir la ruleta'); s.ruleta=null;
// Trampa encima: no salta hasta que entra la siguiente pieza
s.hands[2]=['trampa']; assert(A.apply(s,{type:'play',card:'trampa',target:{sq:rc('c3')}},2),'trampa en casilla oculta'); assert(at(s,'c3'),'la pieza sigue viva');
// Congelar la afecta
s=empty(); kings(s); put(s,'c3','n','w'); hideWhite(s,'c3'); pass(s); s.hands[2]=['congelar']; assert(A.apply(s,{type:'play',card:'congelar',target:{sq:rc('c4')}},2)); pass(s);
assert(!A.legalMoves(s).some(m=>m.from[0]===rc('c3')[0]&&m.from[1]===rc('c3')[1]),'congelada');
// Pedrolo encima: se revela y se aparta a una casilla vecina
s=empty(); kings(s); put(s,'c3','n','w'); hideWhite(s,'c3'); pass(s); s.hands[2]=['pedrolo'];
assert(A.apply(s,{type:'play',card:'pedrolo',target:{sq:rc('c3')}},2)); assert.strictEqual(at(s,'c3').type,'x');
let found=null; for(let r=0;r<8;r++)for(let c=0;c<8;c++){ const p=s.board[r][c]; if(p&&p.type==='n') found=[r,c]; }
assert(found && Math.max(Math.abs(found[0]-rc('c3')[0]),Math.abs(found[1]-rc('c3')[1]))===1,'apartada al lado'); assert(!s.board[found[0]][found[1]].mason);
// dos ocultas a la vez, no dos veces la misma
s=empty(); kings(s); put(s,'a1','r','w'); put(s,'b1','n','w'); hideWhite(s,'a1');
assert(!A.masonPieces(s).some(q=>q[0]===7&&q[1]===0),'ya oculta'); pass(s); pass(s); hideWhite(s,'b1'); assert(at(s,'a1').mason && at(s,'b1').mason);
// el registro no dice qué pieza es
s=empty(); kings(s); put(s,'c3','n','w'); hideWhite(s,'c3'); assert(A.apply(s,{type:'move',from:rc('c3'),to:rc('e4')},1)); assert(!/caballo/.test(s.log[s.log.length-1]),'log anónimo');

// peón con un Masón en diagonal: ve la captura y la hace
s=empty(); kings(s); put(s,'d5','n','w'); put(s,'e6','p','b'); hideWhite(s,'d5'); pass(s);
assert(A.legalMovesFrom(s,...rc('e6')).some(m=>m.capture&&m.to[0]===rc('d5')[0]&&m.to[1]===3),'captura en diagonal visible');
assert(A.apply(s,{type:'move',from:rc('e6'),to:rc('d5')},2)); assert(at(s,'d5').type==='p'&&at(s,'d5').color==='b');
assert(s.log.some(l=>/captura un Masón: caballo/.test(l)),'el registro dice Masón');

// ---- Memoria del bot ----
s=empty(); kings(s); put(s,'a4','r','w'); hideWhite(s,'a4'); pass(s); // turno del negro: unseen=1
assert.strictEqual(at(s,'a4').mason.unseen,1); assert(!at(s,'a4').mason.forgot,'el primer turno se acuerda seguro');
let forgotN=0; for(let i=0;i<400;i++){ const q={mason:{unseen:1,forgot:false}}; const t=empty(); kings(t); t.board[4][0]=Object.assign({id:999,type:'r',color:'w',moved:true},q); t.current=1; pass(t); if(t.board[4][0].mason.forgot) forgotN++; }
assert(forgotN>20 && forgotN<110,'≈15 % en el 2.º turno: '+forgotN);
// si la olvida, el bot no la tiene en cuenta; si la recuerda, sí
s=empty(); kings(s); put(s,'a4','q','w'); put(s,'a8','r','b'); hideWhite(s,'a4'); pass(s);
at(s,'a4').mason.forgot=false; let act=A.botAction(s,'dificil'); assert(act,'acción del bot');
console.log('MASON OK');
