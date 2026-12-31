// Servidor da Arena de Anúbis: entrega o site e põe os jogadores nos mundos abertos (qualquer pessoa entra, sem código).
import { DurableObject } from 'cloudflare:workers';

const MUNDOS = { br: 10, vale: 10, duat: 10, guerra: 10, corrida: 8 }, TAMANHO_MAX = 24000, COPIAS = 30, RITMO = 90;
const FEIO = /(caralh|porra|buce?ta|piroca|viad|fodas?e|foder|cuz[aã]o|puta|pinto|nazi|hitler|estupr|nigg|fuck|bitch|cunt|p[eé]nis|p[i1]roc|arromb|macac)/i;
const limpaNome = s => { const n = String(s || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 14); return !n || FEIO.test(n.replace(/[ ._-]/g, '')) ? 'Guerreiro' : n; };

export class Sala extends DurableObject {
  gente() { return this.ctx.getWebSockets().map(w => [w, w.deserializeAttachment()]).filter(x => x[1]); }
  async estado() { const n = this.gente().length; return { n, fechado: n > 0 && !!(await this.ctx.storage.get('fechado')) }; }
  // cada mensagem recebida é repassada: "*texto" vai para todos, "@id|texto" só para um jogador
  async fetch(pedido) {
    if (pedido.headers.get('Upgrade') !== 'websocket') return new Response('Esperado WebSocket', { status: 426 });
    const url = new URL(pedido.url), gente = this.gente().map(x => x[1]), max = +url.searchParams.get('max') || 10;
    if (gente.length >= max || (gente.length && await this.ctx.storage.get('fechado'))) return new Response('cheio', { status: 409 }); // o porteiro tenta a próxima cópia
    const [cliente, servidor] = Object.values(new WebSocketPair());
    if (!gente.length) await this.ctx.storage.delete('fechado');
    const n = ((await this.ctx.storage.get('n')) || 0) + 1; await this.ctx.storage.put('n', n);
    const eu = { id: 'j' + n, nome: limpaNome(url.searchParams.get('nome')), dono: !gente.some(g => g.dono) };
    this.ctx.acceptWebSocket(servidor); servidor.serializeAttachment(eu);
    servidor.send(JSON.stringify({ s: 'entrou', id: eu.id, dono: eu.dono, gente: [...gente, eu] }));
    this.todos(JSON.stringify({ s: 'chegou', quem: eu }), servidor);
    return new Response(null, { status: 101, webSocket: cliente });
  }
  todos(texto, menos) { for (const [w] of this.gente()) if (w !== menos) try { w.send(texto); } catch {} }
  // quem comanda os inimigos saiu ou travou: o próximo jogador assume e a partida continua
  passa(ws) { const g = this.gente(), prox = g.find(x => x[0] !== ws && !x[1].dono); if (!prox) return false; for (const [w, a] of g) if (a.dono) w.serializeAttachment({ ...a, dono: false }); const a = { ...prox[1], dono: true }; prox[0].serializeAttachment(a); this.visto = { ...this.visto, [a.id]: Date.now() }; this.todos(JSON.stringify({ s: 'dono', id: a.id })); return true; }
  async webSocketMessage(ws, m) {
    const eu = ws.deserializeAttachment(); if (!eu || typeof m !== 'string' || m.length > TAMANHO_MAX) return;
    const agora = Date.now(), r = (this.ritmo ??= new Map()).get(ws) || { t: agora, n: 0 }; if (agora - r.t > 1000) { r.t = agora; r.n = 0; } r.n++; this.ritmo.set(ws, r); if (r.n > RITMO) return;
    (this.visto ??= {})[eu.id] = agora; if (!eu.dono) { const d = this.gente().find(x => x[1].dono); if (!d) this.passa(null); else if (agora - (this.visto[d[1].id] ??= agora) > 12000) this.passa(d[0]); }
    if (m[0] === '!') { if (eu.dono) { if (m === '!fecha') await this.ctx.storage.put('fechado', 1); else if (m === '!abre') await this.ctx.storage.delete('fechado'); else if (m === '!passa') this.passa(ws); } return; }
    if (m[0] === '*') return this.todos(eu.id + '|' + m.slice(1), ws);
    if (m[0] === '@') { const k = m.indexOf('|'), alvo = m.slice(1, k); for (const [w, a] of this.gente()) if (a.id === alvo) try { w.send(eu.id + '|' + m.slice(k + 1)); } catch {} }
  }
  async webSocketClose(ws) { this.saiu(ws); }
  async webSocketError(ws) { this.saiu(ws); }
  saiu(ws) { const eu = ws.deserializeAttachment(); if (!eu) return; if (eu.dono) this.passa(ws); ws.serializeAttachment(null); try { ws.close(); } catch {} this.todos(JSON.stringify({ s: 'saiu', id: eu.id, nome: eu.nome }), ws); }
}

export default {
  async fetch(pedido, env) {
    const url = new URL(pedido.url), copia = (m, i) => env.SALAS.get(env.SALAS.idFromName(`mundo-${m}-${i}`));
    const m = url.pathname.match(/^\/mundo\/([a-z]+)$/)?.[1];
    if (m && Object.hasOwn(MUNDOS, m)) { // a primeira cópia do mundo que tiver gente e lugar; se não houver, abre outra
      if (pedido.headers.get('Upgrade') !== 'websocket') return new Response('Esperado WebSocket', { status: 426 });
      url.searchParams.set('max', MUNDOS[m]); let vazia = 0; const entra = i => copia(m, i).fetch(new Request(url, pedido));
      for (let i = 1; i <= COPIAS; i++) { const e = await copia(m, i).estado(); if (!e.n) { vazia ||= i; if (i > 1) break; continue; } if (!e.fechado && e.n < MUNDOS[m]) { const r = await entra(i); if (r.status !== 409) return r; } }
      for (let i = vazia || 1; i <= COPIAS; i++) { const r = await entra(i); if (r.status !== 409) return r; }
      return new Response('Todos os mundos estão cheios', { status: 503 });
    }
    if (url.pathname === '/mundos') { const r = {}; await Promise.all(Object.keys(MUNDOS).map(async k => { r[k] = 0; for (let i = 1; i <= COPIAS; i++) { const e = await copia(k, i).estado(); r[k] += e.n; if (!e.n && i > 1) break; } })); return Response.json(r, { headers: { 'cache-control': 'no-store' } }); }
    return env.ASSETS.fetch(pedido);
  },
};
