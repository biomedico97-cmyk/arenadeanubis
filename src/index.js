// Servidor da Arena de Anúbis: entrega o site e liga os jogadores de cada sala.
import { DurableObject } from 'cloudflare:workers';

const MAX_JOGADORES = 10, TAMANHO_MAX = 24000;
const limpaNome = s => (String(s || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 14)) || 'Guerreiro';

export class Sala extends DurableObject {
  // cada mensagem recebida é repassada: "*texto" vai para todos, "@id|texto" só para um jogador
  async fetch(pedido) {
    if (pedido.headers.get('Upgrade') !== 'websocket') return new Response('Esperado WebSocket', { status: 426 });
    const url = new URL(pedido.url), [cliente, servidor] = Object.values(new WebSocketPair()), abertos = this.ctx.getWebSockets();
    this.ctx.acceptWebSocket(servidor);
    const recusa = motivo => { servidor.send(JSON.stringify({ s: 'recusado', motivo })); servidor.close(4000, motivo); return new Response(null, { status: 101, webSocket: cliente }); };
    const gente = abertos.map(w => w.deserializeAttachment()).filter(Boolean), cria = url.searchParams.get('cria') === '1';
    if (cria && gente.length) return recusa('Esse código já está em uso. Tente criar de novo.');
    if (!cria && !gente.length) return recusa('Sala não encontrada. Confira o código.');
    if (gente.length >= MAX_JOGADORES) return recusa('A sala está cheia.');
    if (await this.ctx.storage.get('jogando') && !cria) return recusa('A partida já começou. Espere ela acabar.');
    const id = 'j' + (Math.max(0, ...gente.map(g => +g.id.slice(1))) + 1), eu = { id, nome: limpaNome(url.searchParams.get('nome')), dono: cria };
    servidor.serializeAttachment(eu); if (cria) await this.ctx.storage.delete('jogando');
    servidor.send(JSON.stringify({ s: 'entrou', id, dono: cria, gente: [...gente, eu] }));
    this.todos(JSON.stringify({ s: 'chegou', quem: eu }), servidor);
    return new Response(null, { status: 101, webSocket: cliente });
  }
  todos(texto, menos) { for (const w of this.ctx.getWebSockets()) if (w !== menos && w.deserializeAttachment()) try { w.send(texto); } catch {} }
  async webSocketMessage(ws, m) {
    const eu = ws.deserializeAttachment(); if (!eu || typeof m !== 'string' || m.length > TAMANHO_MAX) return;
    if (m === '!jogando' || m === '!livre') { if (eu.dono) m === '!jogando' ? await this.ctx.storage.put('jogando', 1) : await this.ctx.storage.delete('jogando'); return; }
    if (m[0] === '*') return this.todos(eu.id + '|' + m.slice(1), ws);
    if (m[0] === '@') { const k = m.indexOf('|'), alvo = m.slice(1, k); for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.id === alvo) try { w.send(eu.id + '|' + m.slice(k + 1)); } catch {} }
  }
  async webSocketClose(ws) { await this.saiu(ws); }
  async webSocketError(ws) { await this.saiu(ws); }
  async saiu(ws) {
    const eu = ws.deserializeAttachment(); if (!eu) return; ws.serializeAttachment(null); try { ws.close(); } catch {}
    this.todos(JSON.stringify({ s: 'saiu', id: eu.id, nome: eu.nome, dono: eu.dono }), ws);
    if (eu.dono) { await this.ctx.storage.deleteAll(); for (const w of this.ctx.getWebSockets()) if (w !== ws) { w.serializeAttachment(null); try { w.close(4001, 'dono saiu'); } catch {} } }
  }
}

export default {
  async fetch(pedido, env) {
    const url = new URL(pedido.url), m = url.pathname.match(/^\/sala\/([A-Z0-9]{4,6})$/);
    if (m) return env.SALAS.get(env.SALAS.idFromName(m[1])).fetch(pedido);
    return env.ASSETS.fetch(pedido);
  },
};
