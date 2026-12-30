# Arena de Anúbis: Fúria dos Deuses

Jogo 3D no navegador, com salas para jogar com amigos.

- `public/`: site e jogo (`index.html` é a página inicial, `jogo.html` é o jogo)
- `src/index.js`: servidor das salas (Cloudflare Workers + Durable Objects)
- `wrangler.jsonc`: configuração do Cloudflare

## Publicar
O Cloudflare publica sozinho a cada envio para a branch `main`, com o comando `npx wrangler deploy`.

## Créditos
Trilha: Dizzy Crow, Bobjt e PolygonDan (CC0). Areia: GroundsJS, Max Liebscher (Apache 2.0). Movimentos: Microsoft Rocketbox (MIT). Motor: three.js (MIT).
