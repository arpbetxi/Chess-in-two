/*
 * In 2 Chess — modo Arsenal (en desarrollo)
 * ------------------------------------------
 * Definición de las cartas y de las reglas del modo Arsenal.
 * Por ahora se usa para mostrar el reglamento; la lógica del juego se añadirá más adelante.
 */
(function (root) {
  'use strict';

  const RARITIES = {
    inicial: { name: 'Inicial', points: 0 },
    comun: { name: 'Común', points: 1 },
    rara: { name: 'Rara', points: 2 },
    epica: { name: 'Épica', points: 3 },
  };

  // type: 'potenciadora' (se juega antes de mover y no te quita el movimiento)
  //       'accion'       (se juega antes de mover; después mueves igual, salvo Apuesta)
  const CARDS = [
    {
      id: 'escudo', name: 'Escudo', rarity: 'inicial', type: 'accion', copies: 0,
      text: 'Una pieza tuya no puede ser capturada ni congelada durante el próximo turno rival. Cada jugador empieza con una; no está en el mazo.',
    },
    {
      id: 'enroque', name: 'Enroque', rarity: 'comun', type: 'accion', copies: 5,
      text: 'Dos piezas tuyas intercambian sus casillas. Ninguna de las dos puede moverse durante este turno.',
    },
    {
      id: 'apuesta', name: 'Apuesta', rarity: 'comun', type: 'accion', copies: 4,
      text: 'Robas 2 cartas, pero pierdes tu movimiento.',
    },
    {
      id: 'ruleta', name: 'Ruleta', rarity: 'comun', type: 'accion', copies: 5,
      text: 'Eliges entre dos ruedas y la giras tocándola: la equilibrada (−5, −3, −3, −1, +1, +3, +5, +7) o la arriesgada (−3, −3, −1 y +9, repetidos dos veces). Las dos valen +0,5 de media. Si sale positivo, eliminas piezas rivales cuyo valor sume como máximo ese número; si sale negativo, piezas tuyas. Eliges tú cuáles y el rey nunca cuenta.',
    },
    {
      id: 'trampa', name: 'Trampa', rarity: 'comun', type: 'accion', copies: 5,
      text: 'Colocas una trampa en una casilla vacía. Nadie la ve, ni siquiera tú: la primera pieza que la pise, sea de quien sea, queda eliminada. El rey es inmune.',
    },
    {
      id: 'pedrolo', name: 'Pedrolo', rarity: 'comun', type: 'accion', copies: 5,
      text: 'Colocas una piedra en una casilla vacía. Durante el resto de la partida nadie puede atravesarla ni pisarla (los caballos sí la saltan). Solo se rompe si una pieza (ni peón ni rey) se inmola contra ella: desaparecen las dos y su dueño no roba carta por esa pérdida.',
    },
    {
      id: 'salto', name: 'Salto de caballo', rarity: 'rara', type: 'potenciadora', copies: 5,
      text: 'Este turno, una de tus piezas (no el rey) puede moverse además como un caballo.',
    },
    {
      id: 'robo', name: 'Robo', rarity: 'rara', type: 'accion', copies: 4,
      text: 'Eliges una de las cartas del rival, boca abajo, y te la quedas. Él ve sobre cuál pasa tu cursor.',
    },
    {
      id: 'sed', name: 'Sed de sangre', rarity: 'rara', type: 'potenciadora', copies: 4,
      text: 'Durante el próximo turno del rival, si alguna de sus piezas puede capturar, está obligado a capturar (elige con cuál). Tampoco puede usar una carta de acción para evitarlo.',
    },
    {
      id: 'doblepaso', name: 'Doble paso', rarity: 'rara', type: 'potenciadora', copies: 2,
      text: 'Haces dos movimientos este turno. El segundo también puede capturar, pero nunca al rey.',
    },
    {
      id: 'posesion', name: 'Posesión demoníaca', rarity: 'rara', type: 'accion', copies: 1,
      text: 'Eliges una pieza rival (no el rey) y durante este turno la controlas tú: en tu movimiento puedes moverla como si fuera tuya, incluso capturando piezas de su propio bando (nunca al rey). Sigue siendo del rival.',
    },
    {
      id: 'fantasma', name: 'Fantasma', rarity: 'epica', type: 'potenciadora', copies: 4,
      text: 'Este turno, tus piezas pueden atravesar peones de cualquier color (pero no terminar encima de uno salvo para capturarlo).',
    },
    {
      id: 'congelar', name: 'Congelar', rarity: 'epica', type: 'accion', copies: 1,
      text: 'Eliges una zona de 3×3: ninguna pieza de esa zona puede moverse durante el próximo turno. El rey es inmune.',
    },
    {
      id: 'resurreccion', name: 'Resurrección', rarity: 'epica', type: 'accion', copies: 1,
      text: 'Eliges una de tus piezas capturadas (caballo, alfil o torre) y reaparece en una casilla libre de tu primera fila.',
    },
    {
      id: 'mason', name: 'Masón', rarity: 'epica', type: 'accion', copies: 2,
      text: 'Una pieza tuya (el rey también) se vuelve invisible para el rival hasta que algo choque con ella. Cuando se mueve, el rival solo ve las casillas marcadas. Si cae justo encima, la captura; si intenta atravesarla, choca, se queda delante y la pieza se revela.',
    },
  ];

  const RULES = {
    handLimit: 3,
    drawEveryTurns: 3,
    startingHand: 2,
    ascensionPoints: 5,
    ruleta: [-5, -3, -3, -1, 1, 3, 5, 7],
    ruletaArriesgada: [-3, 9, -3, -1, -3, 9, -3, -1],
    ascensionPath: 'Peón → caballo o alfil → torre → dama',
    // A partir de qué turno tuyo se puede usar cada rareza
    unlockTurn: { inicial: 2, comun: 2, rara: 3, epica: 4 },
  };

  root.Arsenal = { RARITIES: RARITIES, CARDS: CARDS, RULES: RULES };
})(this);
